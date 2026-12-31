import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { HEADERS, READER_HEADERS, presentationReaders } from '../worker/catalog.mjs';
import worker from '../worker/index.mjs';
const SOURCE='test_presentation_source_001', DERIVATIVE='test_presentation_pdf_001', SOURCE2='test_presentation_source_002', SOURCE_MD5='1234567890abcdef1234567890abcdef', PDF_MD5='abcdef1234567890abcdef1234567890';
const PPTX='application/vnd.openxmlformats-officedocument.presentationml.presentation', url=id=>'https://drive.google.com/file/d/'+id+'/view';
const header=[...HEADERS,...READER_HEADERS];
const row=(id=SOURCE,grade='Grade 1',course='i-Ready | Unit 1 | Lesson 1',gate='Pilot — private review only',pdf=DERIVATIVE)=>[id,'Example presentation',grade,'Math',course,'English','','Ready Instruction Book','Slides',url(id),'example.pptx','QA only','',gate,pdf,SOURCE_MD5,PDF_MD5];
test('derivative mapping is staging-only, explicitly scoped and rejects conflicting or catalog-owned PDF IDs',()=>{
 assert.equal(presentationReaders([header,row()],'kindergarten-qa').size,1);
 for(const mode of ['preview','production','public-qa'])assert.equal(presentationReaders([header,row()],mode).size,0);
 assert.equal(presentationReaders([HEADERS,row()],'kindergarten-qa').size,0);
 assert.equal(presentationReaders([header,row(SOURCE,'Grade 2')],'kindergarten-qa').size,1);
 assert.equal(presentationReaders([header,row(SOURCE,'Grade 3')],'kindergarten-qa').size,1);
 assert.equal(presentationReaders([header,row(SOURCE,'Grade 4')],'kindergarten-qa').size,0);
 assert.equal(presentationReaders([header,row(SOURCE,'Kindergarten','')],'kindergarten-qa').size,0);
 assert.equal(presentationReaders([header,row(SOURCE,'Kindergarten','i-Ready | Unit 1 | Lesson 1','Candidate — source/access QA pending')],'kindergarten-qa').size,0);
 assert.equal(presentationReaders([header,row(),row(SOURCE2)],'kindergarten-qa').size,2);
 const mismatchSource=row(SOURCE2);mismatchSource[15]='00000000000000000000000000000000';
 assert.equal(presentationReaders([header,row(),mismatchSource],'kindergarten-qa').size,0);
 const mismatchPdf=row(SOURCE2);mismatchPdf[16]='00000000000000000000000000000000';
 assert.equal(presentationReaders([header,row(),mismatchPdf],'kindergarten-qa').size,0);
 const other=row(SOURCE2);other[8]='PDF';other[0]=DERIVATIVE;other[9]=url(DERIVATIVE);
 assert.equal(presentationReaders([header,row(),other],'kindergarten-qa').size,0);
 const invalid=row();invalid[15]='';assert.equal(presentationReaders([header,invalid],'kindergarten-qa').size,0);
});
test('staging presentation PDF checks original revision and sharing before accessing private derivative; derivative ID never appears in catalog or route',async()=>{
 const {privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 const env={GOOGLE_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'qa@example.invalid',private_key:privateKey.export({type:'pkcs8',format:'pem'})}),SHEET_ID:'presentationTestCatalog12345',SHEET_TAB:'Kindergarten Pilot Catalog',RELEASE_MODE:'kindergarten-qa',ASSETS:{fetch:async()=>new Response('static')}};
 const previous=globalThis.fetch;let allow=true,changed=false,canDownload=true,derivedChanged=false,media=0,anonymous=false;
 const bytes='%PDF-1.7 converted';
 globalThis.fetch=async(u,opts)=>{
  u=String(u);
  if(u.includes('oauth2.googleapis.com'))return Response.json({access_token:'mock-token',expires_in:3600});
  if(u.includes('sheets.googleapis.com')){assert.match(decodeURIComponent(u),/!A1:Q$/);return Response.json({values:[header,row()]})}
  if(u.includes('/permissions?'))return Response.json({permissions:allow?[{type:'anyone',role:'reader'}]:[]});
  if(u.startsWith('https://drive.google.com/uc')){assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.headers.Range,'bytes=0-3');return anonymous?new Response(new Uint8Array([80,75,3,4]),{status:206,headers:{'content-type':PPTX,'content-range':'bytes 0-3/100'}}):new Response('<html>sign in</html>',{headers:{'content-type':'text/html'}})}
  if(u.includes('alt=media')){assert.ok(u.includes(DERIVATIVE));media++;return new Response(bytes,{headers:{'content-type':'application/pdf'}})}
  if(u.includes(SOURCE))return Response.json({id:SOURCE,mimeType:PPTX,size:'100',md5Checksum:changed?'00000000000000000000000000000000':SOURCE_MD5,webContentLink:'https://drive.google.com/uc?id='+SOURCE,capabilities:{canDownload},permissions:allow?[{type:'anyone',role:'reader'}]:[]});
  if(u.includes(DERIVATIVE))return Response.json({id:DERIVATIVE,mimeType:'application/pdf',size:String(bytes.length),md5Checksum:derivedChanged?SOURCE_MD5:PDF_MD5,capabilities:{canDownload:true}});
  throw Error('Unexpected test URL');
 };
 const req=path=>new Request('https://phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev'+path);
 try{
  // Exercise the cold direct route before constructing the full catalog.
  const cold=await worker.fetch(req('/api/pdf/'+SOURCE),env);assert.equal(cold.status,200);assert.equal(await cold.text(),bytes);assert.equal(media,1);media=0;
  const target=await worker.fetch(req('/api/catalog/resource/'+SOURCE),env),targetData=await target.json();
  assert.equal(target.status,200);assert.equal(targetData.record.id,SOURCE);assert.equal(targetData.record.readerAvailable,true);
  assert.ok(!JSON.stringify(targetData).includes(DERIVATIVE));assert.equal((await worker.fetch(req('/api/catalog/resource/'+DERIVATIVE),env)).status,404);
  const api=await worker.fetch(req('/api/catalog'),env),data=await api.json();
  assert.equal(data.resources[0].fileType,'Slides');assert.equal(data.resources[0].readerAvailable,true);assert.ok(!JSON.stringify(data).includes(DERIVATIVE));assert.ok(!JSON.stringify(data).includes(PDF_MD5));
  assert.equal((await worker.fetch(req('/api/pdf/'+DERIVATIVE),env)).status,404);
  allow=false;assert.equal((await worker.fetch(req('/api/pdf/'+SOURCE),env)).status,403);assert.equal(media,0);
  allow=true;canDownload=false;assert.equal((await worker.fetch(req('/api/pdf/'+SOURCE),env)).status,403);assert.equal(media,0);
  canDownload=true;changed=true;assert.equal((await worker.fetch(req('/api/pdf/'+SOURCE),env)).status,409);assert.equal(media,0);
  changed=false;derivedChanged=true;assert.equal((await worker.fetch(req('/api/pdf/'+SOURCE),env)).status,403);assert.equal(media,0);
  derivedChanged=false;const res=await worker.fetch(req('/api/pdf/'+SOURCE),env);assert.equal(res.status,200);assert.equal(await res.text(),bytes);assert.equal(media,1);
  allow=false;anonymous=true;const fallback=await worker.fetch(req('/api/pdf/'+SOURCE),env);assert.equal(fallback.status,200);assert.equal(await fallback.text(),bytes);assert.equal(media,2);
 }finally{globalThis.fetch=previous}
});
