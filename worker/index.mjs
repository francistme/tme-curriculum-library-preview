import {createToolkitService,toolkitEnabled,toolkitSource} from './toolkit-api.mjs';
import {parseCatalog,inventoryDocument,driveId,sourceUrl,presentationReaders} from './catalog.mjs';

const encoder=new TextEncoder(), MAX_PDF=80*1024*1024;
const API_TIMEOUT=20000, PDF_TIMEOUT=90000;
// Abort includes response body consumption; no automatic retries of PDF downloads.
const boundedFetch=(url,options={},timeout=API_TIMEOUT)=>
 fetch(url,{...options,signal:AbortSignal.timeout(timeout)});

const b64url=bytes=>btoa(String.fromCharCode(...bytes))
 .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');

const json=(body,status=200)=>new Response(JSON.stringify(body),{
 status,
 headers:{
  'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff'
 }
});

const scope='https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/documents.readonly';

let tokenCache=null,catalogCache=null,rawCatalogCache=null,reviewCache=null;
let toolkitService=null,toolkitIdentity=null;
const CATALOG_PAGE_SIZE=500, CATALOG_MAX_PAGES=200;
const catalogPages=new Map();

class DiagnosticError extends Error {
 constructor(stage,httpStatus){
  super(stage);
  this.stage=stage;
  this.httpStatus=httpStatus;
 }
}

const digest=async s=>b64url(
 new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s)))
);

async function token(env){
 const secret=env.GOOGLE_SERVICE_ACCOUNT_JSON;
 if(!secret)throw new DiagnosticError('GOOGLE_CREDENTIAL_MISSING');

 const identity=await digest(secret);
 if(tokenCache?.identity===identity&&tokenCache.until>Date.now()){
  return tokenCache.value;
 }

 let credentials;
 try{
  credentials=JSON.parse(secret);
 }catch{
  throw new DiagnosticError('GOOGLE_CREDENTIAL_JSON_INVALID');
 }

 const {client_email,private_key,private_key_id}=credentials||{};

 if(typeof client_email!=='string'||
 typeof private_key!=='string'||
 !client_email||!private_key){
  throw new DiagnosticError('GOOGLE_CREDENTIAL_FIELDS_INVALID');
 }

 let key;

 try{
  const body=private_key.replace(
   /-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,''
  );

  const bytes=Uint8Array.from(atob(body),c=>c.charCodeAt(0));

  key=await crypto.subtle.importKey(
   'pkcs8',bytes,
   {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},
   false,['sign']
  );
 }catch{
  throw new DiagnosticError('GOOGLE_PRIVATE_KEY_INVALID');
 }

 const now=Math.floor(Date.now()/1000);
 const uri='https://oauth2.googleapis.com/token';

 const head=b64url(encoder.encode(JSON.stringify({
  alg:'RS256',
  typ:'JWT',
  ...(private_key_id?{kid:private_key_id}:{})
 })));

 const payload=b64url(encoder.encode(JSON.stringify({
  iss:client_email,
  scope,
  aud:uri,
  iat:now,
  exp:now+3600
 })));

 const message=head+'.'+payload;

 const signature=b64url(new Uint8Array(
  await crypto.subtle.sign(
   'RSASSA-PKCS1-v1_5',key,encoder.encode(message)
  )
 ));

 let res;

 try{
  res=await boundedFetch(uri,{
   method:'POST',
   redirect:'error',
   headers:{
    'Content-Type':'application/x-www-form-urlencoded'
   },
   body:new URLSearchParams({
    grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion:message+'.'+signature
   }).toString()
  });
 }catch{
  throw new DiagnosticError('GOOGLE_OAUTH_NETWORK_ERROR');
 }

 if(!res.ok){
  throw new DiagnosticError('GOOGLE_OAUTH_REJECTED',res.status);
 }

 const data=await res.json();

 if(!data.access_token){
  throw new DiagnosticError('GOOGLE_OAUTH_TOKEN_MISSING');
 }

 tokenCache={
  identity,
  value:data.access_token,
  until:Date.now()+Math.max(0,(Number(data.expires_in||3600)-120)*1000)
 };

 return data.access_token;
}

async function google(url,env,headers={}){
 return boundedFetch(url,{
  headers:{
   Authorization:'Bearer '+await token(env),
   ...headers
  },
  redirect:'error'
 },url.includes('alt=media')?PDF_TIMEOUT:API_TIMEOUT);
}

async function rows(env,mode){
 const sheetId=String(env.SHEET_ID||'').trim();

 if(!/^[A-Za-z0-9_-]{15,150}$/.test(sheetId)){
  throw new DiagnosticError('SHEET_ID_MISSING_OR_INVALID');
 }

 const range="'"+String(env.SHEET_TAB||'Website Card Data')
  .trim().replace(/'/g,"''")+"'!A1:"+(mode==='kindergarten-qa'?'Q':'N');

 const endpoint='https://sheets.googleapis.com/v4/spreadsheets/'+
  encodeURIComponent(sheetId)+'/values/'+encodeURIComponent(range);

 let r;

 try{
  r=await google(endpoint,env);
 }catch(e){
  if(e instanceof DiagnosticError)throw e;
  throw new DiagnosticError('SHEETS_NETWORK_ERROR');
 }

 if(!r.ok){
  throw new DiagnosticError('SHEETS_REQUEST_REJECTED',r.status);
 }

 const d=await r.json();

 if(!Array.isArray(d.values)){
  throw new DiagnosticError('SHEETS_VALUES_MISSING');
 }

 return d.values;
}

// Dedicated staging catalog pages bound CPU and response size. The full catalog
// and global PDF authorization remain available for legacy clients.
async function catalogPage(env,mode,page,lastRow){
 const key=await catalogKey(env,mode)+':'+page+':'+(lastRow||'auto');
 const cached=catalogPages.get(key);
 if(cached&&cached.until>Date.now())return cached.payload;
 const sheetId=String(env.SHEET_ID||'').trim();
 if(!driveId.test(sheetId))throw new DiagnosticError('SHEET_ID_MISSING_OR_INVALID');
 const tabName=String(env.SHEET_TAB||'Website Card Data').trim();
 const tab="'"+tabName.replace(/'/g,"''")+"'";
 if(!lastRow){
  const meta=await google('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(sheetId)+'?fields=sheets(properties(title,gridProperties(rowCount)))',env);
  if(!meta.ok)throw new DiagnosticError('SHEETS_REQUEST_REJECTED',meta.status);
  const grid=(await meta.json()).sheets?.find(s=>s.properties?.title===tabName)?.properties?.gridProperties?.rowCount;
  if(!Number.isInteger(grid)||grid<1)throw new DiagnosticError('SHEETS_VALUES_MISSING');
  lastRow=grid;
 }
 const first=2+page*CATALOG_PAGE_SIZE,end=Math.min(first+CATALOG_PAGE_SIZE-1,lastRow);
 if(first>lastRow)return {resources:[],count:0,nextPage:null,lastRow,pageSize:CATALOG_PAGE_SIZE};
 const params=new URLSearchParams();
 params.append('ranges',tab+'!A1:Q1');
 params.append('ranges',tab+'!A'+first+':Q'+end);
 const response=await google('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(sheetId)+'/values:batchGet?'+params,env);
 if(!response.ok)throw new DiagnosticError('SHEETS_REQUEST_REJECTED',response.status);
 const data=await response.json();
 if(!Array.isArray(data.valueRanges)||!Array.isArray(data.valueRanges[0]?.values))throw new DiagnosticError('SHEETS_VALUES_MISSING');
 const raw=data.valueRanges[1]?.values||[];
 const records=[data.valueRanges[0].values[0],...raw];
 const presentations=presentationReaders(records,mode);
 const resources=parseRows(records,mode).map(r=>presentations.has(r.id)&&r.fileType==='Slides'?{...r,readerAvailable:true}:r);
 const payload={resources,count:resources.length,nextPage:end<lastRow?page+1:null,lastRow,pageSize:CATALOG_PAGE_SIZE};
 // Reader availability is a UI hint: /api/pdf still validates global
 // derivative conflicts, the original source revision and access permissions.
 if(catalogPages.size>=40)catalogPages.delete(catalogPages.keys().next().value);
 catalogPages.set(key,{until:Date.now()+60000,payload});
 return payload;
}

const catalogKey=(env,mode)=>digest([
 env.SHEET_ID,env.SHEET_TAB,mode,env.GOOGLE_SERVICE_ACCOUNT_JSON
].join('|'));

function parseRows(data,mode){
 try{return parseCatalog(data,mode)}
 catch{throw new DiagnosticError('CATALOG_SCHEMA_MISMATCH')}
}

async function catalogData(env,mode,key){
 if(rawCatalogCache?.key===key&&rawCatalogCache.until>Date.now())return rawCatalogCache;
 const data=await rows(env,mode);
 // Reject an invalid header even when a request targets one particular ID.
 parseRows(data.slice(0,1),mode);
 const presentations=presentationReaders(data,mode);
 rawCatalogCache={key,data,presentations,until:Date.now()+60000,updatedAt:new Date().toISOString()};
 return rawCatalogCache;
}

async function catalog(env,mode){
 const key=await catalogKey(env,mode);
 if(catalogCache?.key===key&&catalogCache.until>Date.now())return catalogCache;
 const {data,presentations,until,updatedAt}=await catalogData(env,mode,key);
 const resources=parseRows(data,mode).map(r=>presentations.has(r.id)&&r.fileType==='Slides'?{...r,readerAvailable:true}:r);
 catalogCache={
  key,resources,presentations,
  allIds:new Set(data.slice(1).map(r=>String(r[0]||'').trim())),
  until,updatedAt
 };
 return catalogCache;
}

async function pdfRecord(env,mode,id){
 // A direct PDF request need not construct and sort thousands of unrelated cards.
 // Keep the exact same eligibility, deduplication and global mapping conflicts.
 if(mode!=='kindergarten-qa'){
  const {resources,presentations}=await catalog(env,mode);
  const file=resources.find(r=>r.id===id&&(r.fileType==='PDF'||r.fileType==='Slides'&&r.readerAvailable===true));
  return {file,mapping:presentations.get(id)};
 }
 const key=await catalogKey(env,mode);
 if(catalogCache?.key===key&&catalogCache.until>Date.now()){
  const {resources,presentations}=catalogCache;
  return {file:resources.find(r=>r.id===id&&(r.fileType==='PDF'||r.fileType==='Slides'&&r.readerAvailable===true)),mapping:presentations.get(id)};
 }
 const {data,presentations}=await catalogData(env,mode,key);
 const mapping=presentations.get(id);
 const matching=[data[0],...data.slice(1).filter(r=>String(r[0]??'').trim()===id)];
 const file=parseRows(matching,mode).find(r=>r.id===id&&(r.fileType==='PDF'||r.fileType==='Slides'&&mapping));
 return {file,mapping};
}

const signinHtml=`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TME private preview</title>
<style>
body{
 margin:0;
 display:grid;
 place-items:center;
 min-height:100vh;
 background:#faf6f1;
 font:15px Arial;
 color:#332927
}
main{
 width:min(360px,85vw);
 background:white;
 border:1px solid #e9ded6;
 border-radius:14px;
 padding:28px
}
label,input,button{
 display:block;
 width:100%;
 box-sizing:border-box
}
input{
 padding:12px;
 margin:8px 0 12px;
 border:1px solid #ccbdb6;
 border-radius:7px
}
button{
 background:#d12b49;
 color:white;
 border:0;
 border-radius:7px;
 padding:12px;
 font-weight:bold
}
</style>
<main>
<h1>Virtual Library</h1>
<p>Private team preview</p>
<form method="post" action="/qa-login">
<label for="token">Preview access code</label>
<input id="token" name="token" type="password" required autofocus autocomplete="current-password">
<button>Open preview</button>
</form>
</main>
</html>`;

const signin=(status=200)=>new Response(signinHtml,{
 status,
 headers:{
  'Content-Type':'text/html; charset=utf-8',
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
 }
});

async function auth(request,env){
 if(!env.PREVIEW_TOKEN)return false;

 const expected=await digest('tme-preview-v1:'+env.PREVIEW_TOKEN);

 return request.headers.get('Cookie')
 ?.split(';').map(v=>v.trim())
 .includes('tme_preview='+expected)===true;
}

function headersFor(r,mode){
 const h=new Headers(r.headers);

 h.set('X-Content-Type-Options','nosniff');
 h.set('Referrer-Policy','no-referrer');
 h.set('X-Frame-Options','SAMEORIGIN');

 if(mode!=='production')h.set('Cache-Control','no-store');

 return new Response(r.body,{
  status:r.status,
  statusText:r.statusText,
  headers:h
 });
}

const publicDownloadPermission=p=>
 p?.type==='anyone'&&
 !p.deleted&&
 !p.view&&
 ['reader','commenter','writer'].includes(p.role);

async function publiclyShared(api,env,extra,permissions){

 if(Array.isArray(permissions)&&
 permissions.some(publicDownloadPermission)){
  return true;
 }

 let cursor='';
 const seen=new Set();

 do{
  const params=new URLSearchParams({
   supportsAllDrives:'true',
   pageSize:'100',
   fields:'nextPageToken,permissions(type,role,view,deleted)'
  });

  if(cursor)params.set('pageToken',cursor);

  let res;

  try{
   res=await google(api+'/permissions?'+params,env,extra);
  }catch(e){
   if(e instanceof DiagnosticError)throw e;
   return null;
  }

  if(!res.ok)return null;

  let data;

  try{
   data=await res.json();
  }catch{
   return null;
  }

  if(!Array.isArray(data.permissions))return null;

  if(data.permissions.some(publicDownloadPermission)){
   return true;
  }

  cursor=data.nextPageToken||'';

  if(cursor&&seen.has(cursor))return null;

  seen.add(cursor);

 }while(cursor&&seen.size<20);

 return cursor?null:false;
}

/* ==================================
   PDF DOWNLOAD AND ACCESS VERIFICATION
   ================================== */

function pdfResponse(body){
 return new Response(body,{
  headers:{
   'Content-Type':'application/pdf',
   'Cache-Control':'no-store',
   'Content-Disposition':'inline',
   'X-Content-Type-Options':'nosniff'
  }
 });
}

function downloadUrl(value,base){
 try{
  const u=new URL(value,base);
  const host=u.hostname;

  if(
   u.protocol!=='https:'||
   u.username||
   u.password||
   u.port||
   !(
    [
     'drive.google.com',
     'drive.usercontent.google.com',
     'docs.google.com'
    ].includes(host)||
    host.endsWith('.googleusercontent.com')
   )
  ){
   return null;
  }

  return u;

 }catch{
  return null;
 }
}

// Both anonymous and authenticated downloads must match verified metadata.
// Streams remain bounded and are never collected into one large buffer.
export async function validatedPdf(r,size,allowOctetStream=false){
 const acceptable=allowOctetStream
  ?/^application\/(?:pdf|octet-stream)(?:;|$)/i
  :/^application\/pdf(?:;|$)/i;
 if(r.status!==200||!r.body||!Number.isSafeInteger(size)||size<5||size>MAX_PDF||
    !acceptable.test(r.headers.get('content-type')||'')){
  if(r.body)await r.body.cancel().catch(()=>{});
  return null;
 }
 const length=r.headers.get('content-length');
 if(length!==null&&Number(length)!==size){
  await r.body.cancel().catch(()=>{});
  return null;
 }
 const reader=r.body.getReader(),chunks=[],prefix=[];
 let count=0;
 try{
  while(count<5){
   const {done,value}=await reader.read();
   if(done)throw Error('Truncated PDF');
   if(!value.byteLength)continue;
   count+=value.byteLength;
   if(count>size)throw Error('PDF exceeds verified size');
   chunks.push(value);
   for(const byte of value){
    if(prefix.length===5)break;
    prefix.push(byte);
   }
  }
  if(String.fromCharCode(...prefix)!=='%PDF-')throw Error('Invalid PDF signature');
 }catch{
  await reader.cancel().catch(()=>{});
  return null;
 }
 return pdfResponse(new ReadableStream({
  start(controller){for(const chunk of chunks)controller.enqueue(chunk)},
  async pull(controller){
   try{
    const {done,value}=await reader.read();
    if(done){
     if(count!==size)controller.error(Error('PDF size mismatch'));
     else controller.close();
     return;
    }
    count+=value.byteLength;
    if(count>size){
     await reader.cancel().catch(()=>{});
     controller.error(Error('PDF exceeds verified size'));
     return;
    }
    controller.enqueue(value);
   }catch(e){controller.error(e)}
  },
  cancel(reason){return reader.cancel(reason)}
 }));
}

async function anonymousPdf(link,resourceKey,size){

 let u=downloadUrl(link);

 if(!u)return null;

 if(
  resourceKey&&
  /^[A-Za-z0-9_-]{1,200}$/.test(resourceKey)&&
  !u.searchParams.has('resourcekey')&&
  !u.searchParams.has('resourceKey')
 ){
  u.searchParams.set('resourcekey',resourceKey);
 }

 try{

  for(let i=0;i<6;i++){

   // No credentials or private request headers are sent.

   const r=await boundedFetch(u.toString(),{
    redirect:'manual',
    headers:{
     Accept:'application/pdf, application/octet-stream'
    }
   },PDF_TIMEOUT);

   if([301,302,303,307,308].includes(r.status)){

    const next=r.headers.get('location');

    if(r.body)await r.body.cancel();

    if(!next)return null;

    u=downloadUrl(next,u);

    if(!u)return null;

    continue;
   }

   return await validatedPdf(r,size,true);
  }

 }catch{
  return null;
 }

 return null;
}

const PPTX_MIME='application/vnd.openxmlformats-officedocument.presentationml.presentation';
async function anonymousPresentation(link,resourceKey,size){
 let u=downloadUrl(link);
 if(!u||!Number.isSafeInteger(size)||size<4)return false;
 if(resourceKey&&/^[A-Za-z0-9_-]{1,200}$/.test(resourceKey)&&!u.searchParams.has('resourcekey')&&!u.searchParams.has('resourceKey'))u.searchParams.set('resourcekey',resourceKey);
 try{
  for(let i=0;i<6;i++){
   const r=await boundedFetch(u.toString(),{redirect:'manual',headers:{Range:'bytes=0-3',Accept:PPTX_MIME+', application/octet-stream, application/zip'}},PDF_TIMEOUT);
   if([301,302,303,307,308].includes(r.status)){
    const next=r.headers.get('location');if(r.body)await r.body.cancel().catch(()=>{});
    u=next&&downloadUrl(next,u);if(!u)return false;continue;
   }
   const ct=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
   const len=r.headers.get('content-length'),range=r.headers.get('content-range');
   if(!r.body||![PPTX_MIME,'application/octet-stream','application/zip'].includes(ct)||
      (r.status===206?range!==('bytes 0-3/'+size):r.status!==200||len!==null&&Number(len)!==size)){
    if(r.body)await r.body.cancel().catch(()=>{});return false;
   }
   const reader=r.body.getReader(),prefix=[];
   try{
    while(prefix.length<4){const {done,value}=await reader.read();if(done)break;
     for(const byte of value){if(prefix.length===4)break;prefix.push(byte)}}
    return prefix.length===4&&prefix[0]===80&&prefix[1]===75&&prefix[2]===3&&prefix[3]===4;
   }finally{await reader.cancel().catch(()=>{})}
  }
 }catch{return false}
 return false
}
async function presentationPdf(env,file,mapping){
 // Check the original file on every open. Private or revised sources must never
 // be served from a derivative just because the service account can read it.
 const original=sourceUrl(file.url),resourceKey=original?.searchParams.get('resourcekey')||original?.searchParams.get('resourceKey');
 const extra={};
 if(resourceKey&&/^[A-Za-z0-9_-]{1,200}$/.test(resourceKey))extra['X-Goog-Drive-Resource-Keys']=file.id+'/'+resourceKey;
 const api='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(file.id);
 const meta=await google(api+'?supportsAllDrives=true&fields=id,mimeType,size,md5Checksum,trashed,webContentLink,capabilities(canDownload),permissions(type,role,view,deleted)',env,extra);
 if(!meta.ok)return json({error:'The original presentation is not accessible.'},403);
 const source=await meta.json();
 if(source.id!==file.id||source.trashed||source.mimeType!==PPTX_MIME||source.capabilities?.canDownload!==true)return json({error:'Google Drive does not confirm access and download permission for the presentation.'},403);
 if(String(source.md5Checksum||'').toLowerCase()!==mapping.sourceMd5)return json({error:'The original presentation changed. Its PDF copy needs to be refreshed.'},409);
 let shared=false;
 try{shared=await publiclyShared(api,env,extra,source.permissions)===true}catch{}
 if(!shared&&!await anonymousPresentation(source.webContentLink,resourceKey,+source.size))return json({error:'The original presentation is no longer verified for public viewing. You may open it in Drive if you have permission.'},403);
 const derivedApi='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(mapping.pdfId);
 const derivedMeta=await google(derivedApi+'?supportsAllDrives=true&fields=id,mimeType,size,md5Checksum,trashed,capabilities(canDownload)',env);
 if(!derivedMeta.ok)return json({error:'The converted PDF could not be accessed. Ask your curriculum administrator.'},403);
 const d=await derivedMeta.json();
 if(d.id!==mapping.pdfId||d.trashed||d.mimeType!=='application/pdf'||d.capabilities?.canDownload!==true||String(d.md5Checksum||'').toLowerCase()!==mapping.pdfMd5)return json({error:'The converted PDF failed its source or integrity check.'},403);
 if(!Number.isSafeInteger(+d.size)||+d.size<5||+d.size>MAX_PDF)return json({error:'Converted PDF exceeds the reader size limit or size is unknown.'},413);
 const media=await google(derivedApi+'?alt=media&supportsAllDrives=true',env);
 const verified=await validatedPdf(media,+d.size);
 return verified||json({error:'Converted PDF could not be loaded or verified.'},502);
}

async function pdf(request,env,mode,id){

 if(!driveId.test(id)){
  return json({error:'Unknown resource'},404);
 }

 const {file,mapping}=await pdfRecord(env,mode,id);

 if(!file){
  return json({
   error:'PDF not available in this catalog'
  },404);
 }

 if(file.fileType==='Slides')return presentationPdf(env,file,mapping);

 const original=sourceUrl(file.url);

 const resourceKey=
  original?.searchParams.get('resourcekey')||
  original?.searchParams.get('resourceKey');

 const extra={};

 if(resourceKey&&/^[A-Za-z0-9_-]{1,200}$/.test(resourceKey)){
  extra['X-Goog-Drive-Resource-Keys']=id+'/'+resourceKey;
 }

 const api='https://www.googleapis.com/drive/v3/files/'+
  encodeURIComponent(id);

 const meta=await google(
  api+'?supportsAllDrives=true'+
  '&fields=id,mimeType,size,trashed,webContentLink,'+
  'capabilities(canDownload),permissions(type,role,view,deleted)',
  env,extra
 );

 if(!meta.ok){
  return json({
   error:'The original PDF is not accessible. Ask your curriculum administrator to check sharing.'
  },403);
 }

 const m=await meta.json();

 if(m.trashed||m.mimeType!=='application/pdf'){
  return json({
   error:'The original file is not an available PDF.'
  },403);
 }

 if(m.capabilities?.canDownload!==true){
  return json({
   error:'Google Drive does not confirm download permission for this PDF.'
  },403);
 }

 if(!Number.isSafeInteger(+m.size)||+m.size<5||+m.size>MAX_PDF){
  return json({
   error:'PDF exceeds the reader size limit or size is unknown.'
  },413);
 }

 // First use Google's unauthenticated download link.

 const anonymous=await anonymousPdf(
  m.webContentLink,
  resourceKey,
  +m.size
 );

 if(anonymous){
  return anonymous;
 }

 // If direct download fails, retain the verified public
 // sharing check before accessing the authenticated API.

 const shared=await publiclyShared(
  api,env,extra,m.permissions
 );

 if(shared!==true){
  return json({
   error:'Google did not provide an anonymous PDF download or verified public sharing permission. The original may still open in Drive.',
   ...(mode==='preview'?{
    diagnostic:shared===null
     ?'PDF_ANONYMOUS_DOWNLOAD_UNVERIFIED'
     :'PDF_NOT_PUBLIC'
   }:{})
  },403);
 }

 const media=await google(
  api+'?alt=media&supportsAllDrives=true',
  env,extra
 );

 const verified=await validatedPdf(media,+m.size);
 if(!verified){
  return json({error:'Original PDF could not be loaded or verified.'},502);
 }
 return verified;
}

/* ==================================
   MASTERFILE REVIEW
   ================================== */

async function review(env){

 const {allIds}=await catalog(env,'preview');

 const url='https://docs.googleapis.com/v1/documents/'+
  encodeURIComponent(env.MASTERFILE_ID)+
  '?includeTabsContent=true';

 const res=await google(url,env);

 if(!res.ok)throw Error('Masterfile unavailable');

 const doc=await res.json();
 const links=inventoryDocument(doc);
 const current=new Set(links.map(v=>v.id));

 return {
  checkedAt:new Date().toISOString(),
  newLinks:links.filter(x=>!allIds.has(x.id)),
  missingFromDirectMasterfile:
   [...allIds].filter(x=>!current.has(x)).length,
  notice:'New links are review candidates, never automatically approved or public.'
 };
}

/* ==================================
   MAIN WORKER
   ================================== */

export default {

 async fetch(request,env){

  const u=new URL(request.url);

  // Password-free QA modes are restricted to explicitly authorized preview hostnames.
  const publicQA=env.RELEASE_MODE==='public-qa'&&
   u.hostname==='phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev';
  const kindergartenQA=env.RELEASE_MODE==='kindergarten-qa'&&
   u.hostname==='phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev';

  const toolkitQA=env.RELEASE_MODE==='kindergarten-qa'&&env.TOOLKIT_PUBLIC_QA==='true'&&
   (u.hostname==='toolkit-hub-preview-tme-curriculum-library-preview.tutor-guide.workers.dev'||
    u.hostname==='phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev');

  const mode=env.RELEASE_MODE==='production'
   ?'production'
   :toolkitQA
    ?'toolkit-qa'
    :kindergartenQA
    ?'kindergarten-qa'
    :publicQA
     ?'public-qa'
     :'preview';

  // Toolkit QA uses the verified Grade 3 pilot catalog; all other preview
  // aliases keep their previous authentication policy.
  const catalogMode=mode==='toolkit-qa'||(mode==='preview'&&env.RELEASE_MODE==='kindergarten-qa'&&env.TOOLKIT_ENABLED==='true')?'kindergarten-qa':mode;
  const path=u.pathname;

  if(
   path==='/qa-login'&&
   mode==='preview'&&
   request.method==='POST'
  ){

   if(!env.PREVIEW_TOKEN){
    return json({error:'Preview is not configured'},503);
   }

   const origin=request.headers.get('Origin');

   if(origin&&origin!==u.origin){
    return json({error:'Invalid origin'},403);
   }

   if(Number(request.headers.get('Content-Length')||0)>4096){
    return json({error:'Request too large'},413);
   }

   let submitted='';

   try{
    submitted=String(
     (await request.formData()).get('token')||''
    );
   }catch{
    return signin(400);
   }

   if(
    submitted.length>1024||
    await digest(submitted)!==await digest(env.PREVIEW_TOKEN)
   ){
    return signin(401);
   }

   return new Response(null,{
    status:303,
    headers:{
     Location:'/',
     'Set-Cookie':
      'tme_preview='+
      await digest('tme-preview-v1:'+env.PREVIEW_TOKEN)+
      '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800',
     'Cache-Control':'no-store'
    }
   });
  }

  if(mode==='preview'&&!(await auth(request,env))){
   return path.startsWith('/api/')
    ?json({error:'Private preview access required'},401)
    :signin();
  }

  if(path.startsWith('/api/')){

   if(request.method!=='GET'){
    return json({error:'Method not allowed'},405);
   }

   try{

    if(path==='/api/toolkits'||path.startsWith('/api/toolkits/')){
     if(!toolkitEnabled(env,mode))return json({error:'Not found'},404);
     const source=toolkitSource(env);
     const identity=await digest(JSON.stringify([env.GOOGLE_SERVICE_ACCOUNT_JSON||'',source.id,source.tabId]));
     if(!toolkitService||toolkitIdentity!==identity){
      toolkitService=createToolkitService({google,source});
      toolkitIdentity=identity;
     }
     return await toolkitService.handle(request,env);
    }

    if(path==='/api/features'){
     return json({toolkits:toolkitEnabled(env,mode)});
    }

    if(path==='/api/health'){
     return json({status:'ok',mode});
    }

    if(path==='/api/catalog'){
     if(mode==='toolkit-qa'&&u.searchParams.has('page')){
      const pageValue=u.searchParams.get('page');
      if(!/^(0|[1-9][0-9]{0,2})$/.test(pageValue)||Number(pageValue)>=CATALOG_MAX_PAGES)return json({error:'Invalid catalog page'},400);
      const lastRow=Number(u.searchParams.get('lastRow')||0);
      if(!Number.isInteger(lastRow)||lastRow<0||lastRow>100001)return json({error:'Invalid catalog row limit'},400);
      return json({mode,...await catalogPage(env,catalogMode,Number(pageValue),lastRow)});
     }
     const result=await catalog(env,catalogMode);

     return json({
      mode,
      resources:result.resources,
      count:result.resources.length,
      updatedAt:result.updatedAt
     });
    }

    if(path.startsWith('/api/catalog/resource/')){
     const id=path.slice('/api/catalog/resource/'.length);
     if(!driveId.test(id))return json({error:'Unknown resource'},404);
     const {file,mapping}=await pdfRecord(env,catalogMode,id);
     if(!file)return json({error:'PDF not available in this catalog'},404);
     return json({record:file.fileType==='Slides'&&mapping?{...file,readerAvailable:true}:file});
    }

    if(path.startsWith('/api/pdf/')){
     return await pdf(
      request,env,catalogMode,path.slice('/api/pdf/'.length)
     );
    }

    if(path==='/api/masterfile-review'&&mode==='preview'){

     const key=await digest([
      env.MASTERFILE_ID,
      env.SHEET_ID,
      env.GOOGLE_SERVICE_ACCOUNT_JSON
     ].join('|'));

     if(reviewCache?.key!==key||reviewCache.until<Date.now()){

      reviewCache={
       key,
       until:Date.now()+300000,
       data:await review(env)
      };
     }

     return json(reviewCache.data);
    }

    return json({error:'Not found'},404);

   }catch(e){

    const stage=e instanceof DiagnosticError
     ?e.stage
     :'UNEXPECTED_BACKEND_ERROR';

    const status=e instanceof DiagnosticError
     ?e.httpStatus
     :undefined;

    console.error(
     'TME API request failed:',stage,status||''
    );

    return json({
     error:'Resource service unavailable. Check configuration and access.',
     ...(mode!=='production'?{
      diagnostic:stage,
      ...(status?{upstreamStatus:status}:{})
     }:{})
    },503);
   }
  }

  // Guard direct Toolkit asset paths, including encoded URL segments. The actual
  // documents remain behind the source allowlist and environment gate above.
  let assetPath=path;
  try{assetPath=decodeURIComponent(path)}catch{}
  if(/^\/toolkits(?:\/|$)/i.test(assetPath)&&!toolkitEnabled(env,mode)){
   return headersFor(new Response('Not found',{status:404}),mode);
  }
  return headersFor(await env.ASSETS.fetch(request),mode);
 }
};
