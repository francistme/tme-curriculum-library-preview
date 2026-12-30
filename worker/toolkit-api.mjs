import {validId,parseHub,parseToolkit,toolkitIds,searchEntries} from './toolkit-model.mjs';

const TTL=300000, DOC_LIMIT=32*1024*1024, IMG_LIMIT=8*1024*1024, CACHE_LIMIT=24*1024*1024;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{
  'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'
}});
class ToolkitError extends Error {
  constructor(status,code){super(code);this.status=status;this.code=code;}
}
export function toolkitSource(env) {
  // Runtime-only source configuration; never commit live document identifiers.
  const value=String(env.TOOLKIT_HUB_SOURCE||'');
  const parts=value.split('/');
  if(parts.length!==2||!validId(parts[0])||!/^t\.[A-Za-z0-9_-]{1,100}$/.test(parts[1]))return null;
  return {id:parts[0],tabId:parts[1]};
}
export function toolkitEnabled(env,mode) {
  // Only the specifically authorized Toolkit QA hostname or authenticated preview.
  // Other public release modes remain excluded.
  return (mode==='preview'||(mode==='toolkit-qa'&&env.TOOLKIT_PUBLIC_QA==='true'))&&env.TOOLKIT_ENABLED==='true'&&Boolean(toolkitSource(env));
}
async function boundedBytes(response,max) {
  const length=Number(response.headers.get('Content-Length')||0);
  if(length>max) {await response.body?.cancel();throw new ToolkitError(413,'TOOLKIT_RESPONSE_TOO_LARGE');}
  const reader=response.body?.getReader();
  if(!reader)throw new ToolkitError(502,'TOOLKIT_EMPTY_RESPONSE');
  const chunks=[];let n=0;
  try {
    while(true){const {done,value}=await reader.read();if(done)break;
      n+=value.byteLength;if(n>max){await reader.cancel();throw new ToolkitError(413,'TOOLKIT_RESPONSE_TOO_LARGE');}chunks.push(value);}
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(n);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}return bytes;
}
async function upstreamJson(response,max=DOC_LIMIT) {
  if(!response.ok) {
    await response.body?.cancel();
    throw new ToolkitError([403,404].includes(response.status)?403:502,'TOOLKIT_SOURCE_UNAVAILABLE');
  }
  try {return JSON.parse(new TextDecoder().decode(await boundedBytes(response,max)));}
  catch(e){if(e instanceof ToolkitError)throw e;throw new ToolkitError(502,'TOOLKIT_INVALID_SOURCE');}
}
function validImageUri(uri) {
  try {
    const u=new URL(uri);
    if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash)return false;
    if(u.hostname==='googleusercontent.com'||u.hostname.endsWith('.googleusercontent.com'))return true;
    // Docs can return its own signed image endpoint. Accept only that exact path
    // and single key query parameter, never arbitrary Google Docs routes.
    return u.hostname==='docs.google.com'&&/^\/docs-images-rt\/[A-Za-z0-9_-]+(?:=s\d+)?$/.test(u.pathname)&&
      [...u.searchParams.keys()].length===1&&Boolean(u.searchParams.get('key'));
  }catch{return false;}
}
function magic(bytes,type) {
  const lead=Array.from(bytes.slice(0,16)), starts=(...a)=>a.every((v,i)=>lead[i]===v);
  if(type==='image/png')return starts(137,80,78,71,13,10,26,10);
  if(type==='image/jpeg')return starts(255,216,255);
  if(type==='image/gif')return starts(71,73,70,56)&&(lead[4]===55||lead[4]===57)&&lead[5]===97;
  if(type==='image/webp')return starts(82,73,70,70)&&lead.slice(8,12).join(',')==='87,69,66,80';
  return false;
}
export function createToolkitService({google,source,fetchImage=fetch,clock=()=>Date.now()}){
  if(!source||!validId(source.id)||!source.tabId)throw new Error('TOOLKIT_SOURCE_NOT_CONFIGURED');
  // Service instances are scoped to the credential identity by the outer Worker.
  let hubCache=null, pendingHub=null, bytes=0;
  const docCache=new Map(), inFlight=new Map(), searchCache=new Map();
  const docsUrl=id=>'https://docs.googleapis.com/v1/documents/'+encodeURIComponent(id)+'?includeTabsContent=true';
  const dataFor=async(id,env)=>upstreamJson(await google(docsUrl(id),env));
  async function hub(env,force=false) {
    if(!force && hubCache?.until>clock())return hubCache.data;
    if(pendingHub)return pendingHub;
    pendingHub=(async()=>{
      const data=parseHub(await dataFor(source.id,env),{tabId:source.tabId,now:clock()});
      hubCache={data,until:clock()+TTL};return data;
    })();
    try{return await pendingHub;} finally{pendingHub=null;}
  }
  async function permitted(id,env) {
    if(!validId(id)||!toolkitIds(await hub(env)).includes(id))throw new ToolkitError(404,'TOOLKIT_NOT_LISTED');
  }
  async function version(id,env) {
    const x=await upstreamJson(await google('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?supportsAllDrives=true&fields=id,mimeType,version,modifiedTime,trashed',env),65536);
    if(x.id!==id||x.trashed||x.mimeType!=='application/vnd.google-apps.document')throw new ToolkitError(403,'TOOLKIT_SOURCE_UNAVAILABLE');
    const v=String(x.version||x.modifiedTime||'');
    if(!v||v.length>100)throw new ToolkitError(502,'TOOLKIT_REVISION_UNAVAILABLE');
    return v;
  }
  function remember(id,record) {
    const old=docCache.get(id);
    if(old){bytes-=old.bytes;docCache.delete(id);}
    if(record.bytes>CACHE_LIMIT)return; // still usable for direct reads
    while(docCache.size>=12||bytes+record.bytes>CACHE_LIMIT){
      const key=docCache.keys().next().value;if(!key)break;
      bytes-=docCache.get(key).bytes;docCache.delete(key);
    }
    docCache.set(id,record);bytes+=record.bytes;
  }
  async function detail(id,env,{imageVersion}={}) {
    await permitted(id,env); // even on cached documents and images
    const cached=docCache.get(id);
    // Image requests avoid 178 repeated Drive checks; a five-minute private cache bound.
    if(imageVersion && cached?.until>clock()&&cached.version===imageVersion)return cached;
    const ver=await version(id,env);
    if(imageVersion && imageVersion!==ver)throw new ToolkitError(409,'TOOLKIT_CHANGED_REOPEN');
    if(cached?.version===ver&&cached.until>clock())return cached;
    const inKey=id+'\n'+ver;
    if(inFlight.has(inKey))return inFlight.get(inKey);
    const task=(async()=>{
      const parsed=parseToolkit(await dataFor(id,env),id);
      // Prevent wrong image/page associations if Google changed the document during retrieval.
      if(await version(id,env)!==ver)throw new ToolkitError(409,'TOOLKIT_CHANGED_REOPEN');
      for(const key of Object.keys(parsed.data.images))
        parsed.data.images[key]+='?v='+encodeURIComponent(ver);
      parsed.data.revision=ver;
      const record={...parsed,version:ver,until:clock()+TTL,
        bytes:new TextEncoder().encode(JSON.stringify(parsed)).length};
      remember(id,record);return record;
    })();
    inFlight.set(inKey,task);
    try{return await task;}finally{inFlight.delete(inKey);}
  }
  async function search(env,u) {
    const ids=toolkitIds(await hub(env)), offset=Number(u.searchParams.get('offset')||0);
    const limit=Number(u.searchParams.get('limit')||3);
    if(!Number.isInteger(offset)||offset<0||offset>ids.length||!Number.isInteger(limit)||limit<1||limit>4)
      throw new ToolkitError(400,'TOOLKIT_BAD_SEARCH_PAGE');
    const batch=ids.slice(offset,offset+limit),items={},failed=[];
    // Each page is small; the frontend can combine the pages progressively.
    await Promise.all(batch.map(async id=>{
      try {
        // Request the live revision even when a prior search index is cached.
        await permitted(id,env);const ver=await version(id,env);
        const saved=searchCache.get(id);
        if(saved?.version===ver){items[id]=saved.entries;return;}
        const rec=await detail(id,env),entries=searchEntries(rec.data);
        const size=new TextEncoder().encode(JSON.stringify(entries)).length;
        if(size<=256*1024) {
          if(searchCache.size>=64&&!searchCache.has(id))searchCache.delete(searchCache.keys().next().value);
          searchCache.set(id,{version:rec.version,entries});
        }
        items[id]=entries;
      }catch{failed.push(id);}
    }));
    return {items,ready:Object.keys(items).length,total:ids.length,offset,nextOffset:offset+batch.length<ids.length?offset+batch.length:null,failed};
  }
  async function image(id,key,env,u) {
    const ver=u.searchParams.get('v');
    if(!ver||ver.length>100)throw new ToolkitError(400,'TOOLKIT_IMAGE_REVISION_REQUIRED');
    const rec=await detail(id,env,{imageVersion:ver});
    const uri=rec.imageSources[key];
    if(!validImageUri(uri))throw new ToolkitError(404,'TOOLKIT_IMAGE_UNAVAILABLE');
    // Content URI originates from Google Docs API, never the request. No auth header.
    const r=await fetchImage(uri,{redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!r.ok){await r.body?.cancel();throw new ToolkitError(502,'TOOLKIT_IMAGE_UNAVAILABLE');}
    const type=(r.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase();
    const body=await boundedBytes(r,IMG_LIMIT);
    if(!magic(body,type))throw new ToolkitError(415,'TOOLKIT_IMAGE_UNSUPPORTED');
    return new Response(body,{headers:{'Content-Type':type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
  }
  async function handle(request,env) {
    try{
      if(request.method!=='GET')return json({error:'TOOLKIT_METHOD_NOT_ALLOWED'},405);
      const u=new URL(request.url), p=u.pathname;
      if(p==='/api/toolkits')return json(await hub(env,u.searchParams.get('refresh')==='1'));
      if(p==='/api/toolkits/search-index')return json(await search(env,u));
      const match=p.match(/^\/api\/toolkits\/([A-Za-z0-9_-]{15,150})(?:\/images\/(img\d+))?$/);
      if(!match)return json({error:'TOOLKIT_NOT_FOUND'},404);
      if(match[2])return await image(match[1],match[2],env,u);
      return json((await detail(match[1],env)).data);
    }catch(e){return json({error:e instanceof ToolkitError?e.code:'TOOLKIT_SERVICE_UNAVAILABLE'},e instanceof ToolkitError?e.status:503);}
  }
  return {handle};
}
