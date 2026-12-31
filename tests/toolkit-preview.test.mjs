import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../worker/index.mjs';
import {parseHub,parseToolkit,searchEntries} from '../worker/toolkit-model.mjs';
import {createToolkitService,toolkitEnabled,toolkitSource} from '../worker/toolkit-api.mjs';
const source={id:'synthetic_hub_document_12345',tabId:'t.synthetic'};
const target='synthetic_toolkit_doc_12345';
const env={TOOLKIT_ENABLED:'true',TOOLKIT_HUB_SOURCE:source.id+'/'+source.tabId,PREVIEW_TOKEN:'synthetic-test-only'};
const text=(content,link)=>({paragraph:{elements:[{textRun:{content:content+'\n',textStyle:link?{link:{url:link}}:{}}}]}});
const cell=(content,link)=>({content:[text(content,link)]});
const row=(...cells)=>({tableCells:cells});
const hub={documentId:source.id,tabs:[{tabProperties:{tabId:source.tabId},documentTab:{body:{content:[{paragraph:{paragraphStyle:{namedStyleType:'HEADING_1'},elements:[{textRun:{content:'Toolkit links\n'}}]}},{table:{tableRows:[row(cell('Toolkit'),cell('Level'),cell('Subject')),row(cell('Example toolkit','https://docs.google.com/document/d/'+target+'/edit'),cell('Grade 4'),cell('Math'))]}}]}}}]};
const detail={documentId:target,tabs:[{tabProperties:{tabId:'t.example'},documentTab:{body:{content:[{paragraph:{paragraphStyle:{namedStyleType:'HEADING_1'},elements:[{textRun:{content:'Sample reading\n'}}]}},text('Practice addition.'),{paragraph:{elements:[{inlineObjectElement:{inlineObjectId:'image1'}}]}}]},inlineObjects:{image1:{inlineObjectProperties:{embeddedObject:{imageProperties:{contentUri:'https://docs.google.com/docs-images-rt/synthetic=s2048?key=synthetic'}}}}}}}]};
test('runtime source is required, validated, and never enabled in public release modes',()=>{
 assert.deepEqual(toolkitSource(env),source);
 assert.equal(toolkitSource({TOOLKIT_HUB_SOURCE:'not-valid'}),null);
 assert.equal(toolkitEnabled({TOOLKIT_ENABLED:'true'},'preview'),false);
 assert.equal(toolkitEnabled(env,'preview'),true);
 assert.equal(toolkitEnabled(env,'toolkit-qa'),false);
 assert.equal(toolkitEnabled({...env,TOOLKIT_PUBLIC_QA:'true'},'toolkit-qa'),true);
 for(const mode of ['kindergarten-qa','public-qa','production'])assert.equal(toolkitEnabled(env,mode),false);
});
test('selected source tab must match and only listed Google Docs are eligible',()=>{
 assert.throws(()=>parseHub(hub),/HUB_TAB_NOT_FOUND/);
 assert.throws(()=>parseHub(hub,{tabId:'t.other'}),/HUB_TAB_NOT_FOUND/);
 assert.equal(parseHub(hub,{tabId:source.tabId}).sections[0].toolkits[0].id,target);
 assert.match(JSON.stringify(searchEntries(parseToolkit(detail,target).data)),/Practice addition/);
});
test('candidate stays authenticated even when private pilot catalog uses Grade 3 rules',async()=>{
 const privateHost='https://toolkit-hub-preview-tme-curriculum-library-preview.tutor-guide.workers.dev';
 const stagingHost='https://phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev';
 const bindings={...env,RELEASE_MODE:'kindergarten-qa'};
 assert.equal((await worker.fetch(new Request(privateHost+'/api/features'),bindings)).status,401);
 assert.equal((await worker.fetch(new Request(stagingHost+'/api/toolkits'),bindings)).status,404);
 assert.deepEqual(await (await worker.fetch(new Request(stagingHost+'/api/features'),bindings)).json(),{toolkits:false});
 const cookie='tme_preview='+Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('tme-preview-v1:'+env.PREVIEW_TOKEN))).toString('base64url');
 const req=new Request(privateHost+'/api/features',{headers:{Cookie:cookie}});
 assert.deepEqual(await (await worker.fetch(req,bindings)).json(),{toolkits:true});
 assert.deepEqual(await (await worker.fetch(req,{...bindings,TOOLKIT_HUB_SOURCE:undefined})).json(),{toolkits:false});
});
test('password-free Toolkit access is restricted to the approved QA hostnames; masterfile stays private',async()=>{
 const candidate='https://toolkit-hub-preview-tme-curriculum-library-preview.tutor-guide.workers.dev';
 const staging='https://phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev';
 const bindings={...env,RELEASE_MODE:'kindergarten-qa',TOOLKIT_PUBLIC_QA:'true',ASSETS:{fetch:async()=>new Response('static')}};
 const get=(host,path,overrides={})=>worker.fetch(new Request(host+path),{...bindings,...overrides});
 assert.equal((await get(candidate,'/')).status,200);
 assert.deepEqual(await (await get(candidate,'/api/health')).json(),{status:'ok',mode:'toolkit-qa'});
 assert.deepEqual(await (await get(candidate,'/api/features')).json(),{toolkits:true});
 assert.equal((await get(candidate,'/api/masterfile-review')).status,404);
 assert.deepEqual(await (await get(candidate,'/api/features',{TOOLKIT_HUB_SOURCE:undefined})).json(),{toolkits:false});
 assert.equal((await get(candidate,'/api/features',{TOOLKIT_PUBLIC_QA:'false'})).status,401);
 assert.equal((await get('https://arbitrary-preview.example','/api/features')).status,401);
 assert.deepEqual(await (await get(staging,'/api/features')).json(),{toolkits:true});
 assert.deepEqual(await (await get(staging,'/api/health')).json(),{status:'ok',mode:'toolkit-qa'});
 assert.equal((await get(staging,'/api/masterfile-review')).status,404);
 assert.deepEqual(await (await get(staging,'/api/features',{TOOLKIT_PUBLIC_QA:'false'})).json(),{toolkits:false});
 assert.deepEqual(await (await get(staging,'/api/features',{TOOLKIT_HUB_SOURCE:undefined})).json(),{toolkits:false});
 assert.deepEqual(await (await get(staging,'/api/features',{TOOLKIT_ENABLED:'false'})).json(),{toolkits:false});
 assert.deepEqual(await (await get(candidate,'/api/features',{RELEASE_MODE:'production'})).json(),{toolkits:false});
});
test('source allowlist, revision-bound image proxy and secret-free responses',async()=>{
 const svc=createToolkitService({source,google:async url=>{
  const u=new URL(url),id=u.pathname.split('/').at(-1);
  if(u.hostname==='docs.googleapis.com')return Response.json(id===source.id?hub:detail);
  return Response.json({id,mimeType:'application/vnd.google-apps.document',version:'1'});
 },fetchImage:async (url,opts)=>{
  assert.equal(new URL(url).hostname,'docs.google.com');assert.equal(opts.redirect,'error');assert(!opts.headers);
  return new Response(Uint8Array.from([137,80,78,71,13,10,26,10]),{headers:{'Content-Type':'image/png'}});
 }});
 const get=p=>svc.handle(new Request('https://private.example'+p),env);
 assert.equal((await get('/api/toolkits/synthetic_nonlisted_id_12345')).status,404);
 const data=await (await get('/api/toolkits/'+target)).json();
 assert(!JSON.stringify(data).includes('docs-images-rt'));assert(data.images.img1.endsWith('?v=1'));
 assert.equal((await get(data.images.img1)).status,200);
});
test('homepage exposes toolkit only after private feature discovery',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/id="chooseToolkits"[^>]*hidden/);assert.match(html,/fetch\('\/api\/features'/);
 assert.match(html,/toolkitFrame/);
});
