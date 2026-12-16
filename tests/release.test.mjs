import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {HEADERS,parseCatalog,inventoryDocument} from '../worker/catalog.mjs';
import worker from '../worker/index.mjs';
const ID='1TestDocumentId_123456789', ID2='1OtherDocumentId_123456789', url='https://drive.google.com/file/d/'+ID+'/view';
const row=(status,subject='Reading',id=ID)=>[id,'Sample ELA','Kindergarten',subject,'','English','Abridged','Pre-Test','PDF','https://drive.google.com/file/d/'+id+'/view','assessment.pdf','QA pending','',status];
const candidate='Candidate — source/access QA pending', approved='Approved for tutor release';
test('catalog excludes hidden/invalid rows, combines subject placements, release is exact opt-in',()=>{
 const rows=[HEADERS,row(candidate),row(candidate,'Writing'),row('Hide duplicate placement','Math'),row(approved,'Math',ID2),[...row(approved),'extra']];
 const preview=parseCatalog(rows);assert.equal(preview.length,2);assert.deepEqual(preview.find(r=>r.id===ID).subjects,['Reading','Writing']);assert.equal(preview.find(r=>r.id===ID).category,'Pre-Assessment');
 const live=parseCatalog(rows.slice(0,-1),'production');assert.deepEqual(live.map(r=>r.id),[ID2]);assert.throws(()=>parseCatalog([['wrong']]));
 const wrong=row(approved);wrong[9]='https://drive.google.com/file/d/'+ID2+'/view';assert.equal(parseCatalog([HEADERS,wrong]).length,0);
});
test('masterfile links deduplicated without auto publishing',()=>{
 const link={textRun:{content:'Lesson',textStyle:{link:{url}}}};const doc={tabs:[{documentTab:{body:{content:[link,link,{richLink:{richLinkProperties:{uri:'https://drive.google.com/file/d/'+ID2+'/view',title:'New lesson'}}}]}}}]};
 assert.deepEqual(inventoryDocument(doc).map(x=>x.id),[ID,ID2])
});
test('Worker preview/auth gates, PDF allowlist and public sharing checks, production has no candidate leaks',async()=>{
 const {privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});const secret=JSON.stringify({client_email:'qa@example.invalid',private_key:privateKey.export({type:'pkcs8',format:'pem'})});
 const env={GOOGLE_SERVICE_ACCOUNT_JSON:secret,PREVIEW_TOKEN:'qa-only-token-long-enough-1234',SHEET_ID:'catalog',SHEET_TAB:'Website Card Data',MASTERFILE_ID:'master',RELEASE_MODE:'preview',ASSETS:{fetch:async()=>new Response('static')}};
 const original=globalThis.fetch;let publicPermission=true,mediaCalls=0;
 globalThis.fetch=async(url,opts)=>{
  url=String(url);
  if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'mock-token',expires_in:3600});
  if(url.includes('sheets.googleapis.com'))return Response.json({values:[HEADERS,row(candidate)]});
  if(url.includes('docs.googleapis.com'))return Response.json({body:{content:[{textRun:{content:'new',textStyle:{link:{url:'https://drive.google.com/file/d/'+ID2+'/view'}}}}]}});
  if(url.includes('alt=media')){mediaCalls++;return new Response('%PDF-1.7 mock',{headers:{'Content-Type':'application/pdf'}})}
  if(url.includes('www.googleapis.com/drive/v3/files/'))return Response.json({id:ID,mimeType:'application/pdf',size:'15',capabilities:{canDownload:true},permissions:publicPermission?[{type:'anyone',role:'reader'}]:[{type:'user',role:'reader'}]});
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
  publicPermission=true;const pdf=await worker.fetch(req('/api/pdf/'+ID,{headers}),env);assert.equal(pdf.status,200);assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.equal(mediaCalls,1);
  const review=await (await worker.fetch(req('/api/masterfile-review',{headers}),env)).json();assert.equal(review.newLinks[0].id,ID2);
  const production={...env,RELEASE_MODE:'production'};assert.equal((await (await worker.fetch(req('/api/catalog'),production)).json()).count,0);assert.equal((await worker.fetch(req('/api/pdf/'+ID),production)).status,404);assert.equal((await worker.fetch(req('/api/masterfile-review'),production)).status,404);
 }finally{globalThis.fetch=original}
});
