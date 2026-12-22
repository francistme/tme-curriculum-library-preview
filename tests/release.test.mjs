import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {HEADERS,parseCatalog,inventoryDocument} from '../worker/catalog.mjs';
import worker,{validatedPdf} from '../worker/index.mjs';
const ID='1TestDocumentId_123456789', ID2='1OtherDocumentId_123456789', url='https://drive.google.com/file/d/'+ID+'/view';
const row=(status,subject='Reading',id=ID)=>[id,'Sample ELA','Kindergarten',subject,'','English','Abridged','Pre-Test','PDF','https://drive.google.com/file/d/'+id+'/view','assessment.pdf','QA pending','',status];
const candidate='Candidate — source/access QA pending', approved='Approved for tutor release';
test('catalog excludes hidden/invalid rows, combines subject placements, known catalog statuses publish; hidden and unknown fail closed',()=>{
 const rows=[HEADERS,row(candidate),row(candidate,'Writing'),row('Hide duplicate placement','Math'),row(approved,'Math',ID2),[...row(approved),'extra']];
 const preview=parseCatalog(rows);assert.equal(preview.length,2);assert.deepEqual(preview.find(r=>r.id===ID).subjects,['Reading','Writing']);assert.equal(preview.find(r=>r.id===ID).category,'Pre-Assessment');
 const live=parseCatalog(rows.slice(0,-1),'production');assert.equal(live.length,2);assert.equal(live.find(r=>r.id===ID).gate,'');assert.throws(()=>parseCatalog([['wrong']]));
 const wrong=row(approved);wrong[9]='https://drive.google.com/file/d/'+ID2+'/view';assert.equal(parseCatalog([HEADERS,wrong]).length,0);
});
test('masterfile links deduplicated without auto publishing',()=>{
 const link={textRun:{content:'Lesson',textStyle:{link:{url}}}};const doc={tabs:[{documentTab:{body:{content:[link,link,{richLink:{richLinkProperties:{uri:'https://drive.google.com/file/d/'+ID2+'/view',title:'New lesson'}}}]}}}]};
 assert.deepEqual(inventoryDocument(doc).map(x=>x.id),[ID,ID2])
});
test('Worker preview/auth gates, PDF allowlist and public sharing checks, production publishes existing catalog without draft notes',async()=>{
 const {privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});const secret=JSON.stringify({client_email:'qa@example.invalid',private_key:privateKey.export({type:'pkcs8',format:'pem'})});
 const env={GOOGLE_SERVICE_ACCOUNT_JSON:secret,PREVIEW_TOKEN:'qa-only-token-long-enough-1234',SHEET_ID:'catalogExampleId123456',SHEET_TAB:'Website Card Data',MASTERFILE_ID:'master',RELEASE_MODE:'preview',ASSETS:{fetch:async()=>new Response('static')}};
 const original=globalThis.fetch;let publicPermission=true,mediaCalls=0,sheetsStatus=200,permissionStatus=200,canDownload=true,anonymousStatus='none';
 globalThis.fetch=async(url,opts)=>{
  url=String(url);
  assert.ok(opts.signal instanceof AbortSignal);
  if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'mock-token',expires_in:3600});
  if(url.includes('sheets.googleapis.com'))return Response.json({values:[HEADERS,row(candidate)]},{status:sheetsStatus});
  if(url.includes('docs.googleapis.com'))return Response.json({body:{content:[{textRun:{content:'new',textStyle:{link:{url:'https://drive.google.com/file/d/'+ID2+'/view'}}}}]}});
  if(url.startsWith('https://drive.google.com/uc')){assert.equal(opts.headers.Authorization,undefined);return new Response(null,{status:302,headers:{Location:'https://drive.usercontent.google.com/download'}})}
  if(url.startsWith('https://drive.usercontent.google.com/download')){assert.equal(opts.headers.Authorization,undefined);return new Response(anonymousStatus==='public'?'%PDF-1.7 mock':'<html>login</html>',{headers:{'Content-Type':anonymousStatus==='public'?'application/octet-stream':'text/html'}})}
  if(url.includes('alt=media')){mediaCalls++;return new Response('%PDF-1.7 mock',{headers:{'Content-Type':'application/pdf'}})}
  if(url.includes('/permissions?'))return Response.json({permissions:publicPermission?[{type:'anyone',role:'reader'}]:[{type:'user',role:'reader'}]},{status:permissionStatus});
  if(url.includes('www.googleapis.com/drive/v3/files/'))return Response.json({id:ID,mimeType:'application/pdf',size:'13',webContentLink:anonymousStatus==='none'?undefined:'https://drive.google.com/uc?id='+ID,capabilities:{canDownload}});
  throw Error('unexpected URL '+url)
 };
 const req=(path,options={})=>new Request('https://example.test'+path,options);
 try{
  assert.match(await (await worker.fetch(req('/'),env)).text(),/Private team preview/);
  assert.equal((await worker.fetch(req('/api/catalog'),env)).status,401);
  const login=await worker.fetch(req('/qa-login',{method:'POST',body:new URLSearchParams({token:env.PREVIEW_TOKEN})}),env);
  assert.equal(login.status,303);const cookie=login.headers.get('set-cookie').split(';')[0],headers={Cookie:cookie};
  assert.equal(await (await worker.fetch(req('/',{headers}),env)).text(),'static');
  assert.equal((await (await worker.fetch(req('/api/catalog',{headers}),env)).json()).count,1);
  assert.equal((await worker.fetch(req('/api/pdf/'+ID2,{headers}),env)).status,404);assert.equal(mediaCalls,0);
  publicPermission=false;assert.equal((await worker.fetch(req('/api/pdf/'+ID,{headers}),env)).status,403);assert.equal(mediaCalls,0);
  publicPermission=true;permissionStatus=403;assert.equal((await worker.fetch(req('/api/pdf/'+ID,{headers}),env)).status,403);assert.equal(mediaCalls,0);
  anonymousStatus='public';const direct=await worker.fetch(req('/api/pdf/'+ID,{headers}),env);assert.equal(direct.status,200);assert.equal(await direct.text(),'%PDF-1.7 mock');assert.equal(mediaCalls,0);
  anonymousStatus='login';assert.equal((await worker.fetch(req('/api/pdf/'+ID,{headers}),env)).status,403);assert.equal(mediaCalls,0);
  anonymousStatus='none';permissionStatus=200;canDownload=false;assert.equal((await worker.fetch(req('/api/pdf/'+ID,{headers}),env)).status,403);assert.equal(mediaCalls,0);canDownload=true;
  const pdf=await worker.fetch(req('/api/pdf/'+ID,{headers}),env);assert.equal(pdf.status,200);assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.equal(await pdf.text(),'%PDF-1.7 mock');assert.equal(mediaCalls,1);
  const review=await (await worker.fetch(req('/api/masterfile-review',{headers}),env)).json();assert.equal(review.newLinks[0].id,ID2);
  // Public QA is scoped to the named staging hostname, without internal review or diagnostics.
  const publicQAEnv={...env,RELEASE_MODE:'public-qa',PREVIEW_TOKEN:undefined};
  const stage=path=>new Request('https://phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev'+path);
  const open=await worker.fetch(stage('/'),publicQAEnv);assert.equal(await open.text(),'static');assert.equal(open.headers.get('cache-control'),'no-store');
  const cat=await (await worker.fetch(stage('/api/catalog'),publicQAEnv)).json();assert.equal(cat.mode,'public-qa');assert.equal(cat.count,1);assert.equal(cat.resources[0].gate,'');
  assert.equal((await worker.fetch(stage('/api/masterfile-review'),publicQAEnv)).status,404);
  assert.equal((await worker.fetch(stage('/api/pdf/'+ID2),publicQAEnv)).status,404);
  assert.equal((await worker.fetch(stage('/api/pdf/'+ID),publicQAEnv)).status,200);
  publicPermission=false;assert.equal((await worker.fetch(stage('/api/pdf/'+ID),publicQAEnv)).status,403);publicPermission=true;
  assert.equal((await worker.fetch(req('/api/catalog'),publicQAEnv)).status,401);
  const publicQAError=await (await worker.fetch(stage('/api/catalog'),{...publicQAEnv,GOOGLE_SERVICE_ACCOUNT_JSON:'not-json'})).json();assert.equal(publicQAError.diagnostic,'GOOGLE_CREDENTIAL_JSON_INVALID');

  const invalid={...env,GOOGLE_SERVICE_ACCOUNT_JSON:'not-json'};const rejected=await worker.fetch(req('/api/catalog',{headers}),invalid);assert.equal(rejected.status,503);assert.equal((await rejected.json()).diagnostic,'GOOGLE_CREDENTIAL_JSON_INVALID');assert.equal((await worker.fetch(req('/api/catalog'),invalid)).status,401);sheetsStatus=403;const deny=await worker.fetch(req('/api/catalog',{headers}),{...env,SHEET_ID:'anotherCatalogId123456'});assert.deepEqual(await deny.json(),{error:'Resource service unavailable. Check configuration and access.',diagnostic:'SHEETS_REQUEST_REJECTED',upstreamStatus:403});sheetsStatus=200;const production={...env,RELEASE_MODE:'production'};const prodFailure=await worker.fetch(req('/api/catalog'),{...production,GOOGLE_SERVICE_ACCOUNT_JSON:'not-json'});assert.equal((await prodFailure.json()).diagnostic,undefined);const published=await (await worker.fetch(req('/api/catalog'),production)).json();assert.equal(published.count,1);assert.equal(published.resources[0].gate,'');assert.equal((await worker.fetch(req('/api/pdf/'+ID),production)).status,200);assert.equal((await worker.fetch(req('/api/masterfile-review'),production)).status,404);
 }finally{globalThis.fetch=original}
});

test('explicit hidden, blank and unknown review statuses do not appear publicly',()=>{
 const invalidStatuses=['Hide duplicate placement','Internal draft','Do not publish','','Candidate — awaiting new approval'];
 for(const mode of ['production','public-qa']){
  for(const status of invalidStatuses)assert.equal(parseCatalog([HEADERS,row(status)],mode).length,0,status);
  for(const status of [candidate,approved])assert.equal(parseCatalog([HEADERS,row(status)],mode).length,1,status);
 }
});

const data='%PDF-1.7 mock';
const stream=(chunks)=>new Response(new ReadableStream({start(c){for(const part of chunks)c.enqueue(new TextEncoder().encode(part));c.close()}}),{headers:{'Content-Type':'application/pdf'}});
test('PDF validator accepts exact PDF bytes split across chunks',async()=>{
 const verified=await validatedPdf(stream(['%P','DF-','1.7 mock']),data.length);
 assert.equal(verified.status,200);assert.equal(await verified.text(),data);
});
test('PDF validator denies MIME, signature and header size mismatches',async()=>{
 assert.equal(await validatedPdf(new Response(data,{headers:{'Content-Type':'text/html'}}),data.length),null);
 assert.equal(await validatedPdf(stream(['<html> fake!!']),data.length),null);
 assert.equal(await validatedPdf(new Response(data,{headers:{'Content-Type':'application/pdf','Content-Length':'42'}}),data.length),null);
 assert.equal(await validatedPdf(stream([data]),80*1024*1024+1),null);
 assert.equal(await validatedPdf(stream([data]),1),null);
});
test('PDF validator errors on interrupted, truncated or oversized body streams',async()=>{
 const short=await validatedPdf(stream(['%PDF-','1.7']),data.length);
 await assert.rejects(short.arrayBuffer(),/size mismatch/);
 const long=await validatedPdf(stream(['%PDF-','1.7 mock','more']),data.length);
 await assert.rejects(long.arrayBuffer(),/exceeds verified size/);
 const broken=new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('%PDF-'))},pull(c){c.error(Error('connection lost'))}}),{headers:{'Content-Type':'application/pdf'}});
 const response=await validatedPdf(broken,data.length);
 if(response)await assert.rejects(response.arrayBuffer(),/connection lost/);
});
test('only anonymous PDFs may use octet-stream MIME and partial responses are rejected',async()=>{
 const make=()=>new Response(data,{headers:{'Content-Type':'application/octet-stream'}});
 assert.equal(await validatedPdf(make(),data.length),null);
 assert.equal(await (await validatedPdf(make(),data.length,true)).text(),data);
 assert.equal(await validatedPdf(new Response(data,{status:206,headers:{'Content-Type':'application/pdf'}}),data.length),null);
});
