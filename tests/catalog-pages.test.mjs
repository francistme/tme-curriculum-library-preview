import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import worker from '../worker/index.mjs';
import {HEADERS,READER_HEADERS,parseCatalog} from '../worker/catalog.mjs';

test('bounded staging pages preserve public eligibility, merge placement metadata, and never expose derivative IDs',async()=>{
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const env={GOOGLE_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'test@example.invalid',private_key:privateKey.export({type:'pkcs8',format:'pem'})}),SHEET_ID:'synthetic_paged_catalog_123',SHEET_TAB:'Kindergarten Pilot Catalog',RELEASE_MODE:'kindergarten-qa',TOOLKIT_ENABLED:'true',TOOLKIT_PUBLIC_QA:'true'};
 const header=[...HEADERS,...READER_HEADERS];
 const make=(i,subject='Math',status='Pilot — private review only')=>{const id='synthetic_page_'+String(i).padStart(5,'0');return [id,'Title '+i,'Grade 3',subject,'i-Ready | Unit 1 | Lesson 1','English','','Ready Instruction Book','PDF','https://drive.google.com/file/d/'+id+'/view','File.pdf','QA','',status]};
 const rows=[header,...Array.from({length:500},(_,i)=>make(i)),make(0,'Reading'),make(500),make(501,'Math','Hide duplicate placement')];
 const original=globalThis.fetch;let batchCalls=0;
 globalThis.fetch=async url=>{
  const u=new URL(url);
  if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'test-token',expires_in:3600});
  if(u.pathname.endsWith('/values:batchGet')){batchCalls++;const range=u.searchParams.getAll('ranges')[1].match(/!A(\d+):Q(\d+)/);const start=Number(range[1]),end=Number(range[2]);assert(end-start<500);assert(end<=rows.length);return Response.json({valueRanges:[{values:[header]},{values:rows.slice(start-1,end)}]})}
  return Response.json({sheets:[{properties:{title:env.SHEET_TAB,gridProperties:{rowCount:rows.length}}}]});
 };
 const request=p=>worker.fetch(new Request('https://phase-6-staging-tme-curriculum-library-preview.tutor-guide.workers.dev/api/catalog?'+p),env);
 try{
  const first=await (await request('page=0')).json();assert.equal(first.count,500);assert.equal(first.nextPage,1);
  const second=await (await request('page=1&lastRow='+first.lastRow)).json();assert.equal(second.count,2);assert.equal(second.nextPage,null);
  assert.equal(batchCalls,2);assert.equal((await request('page=-1')).status,400);assert.equal((await request('page=200')).status,400);
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const merge=script.slice(script.indexOf('function mergeCatalogPages('),script.indexOf('async function fetchCatalogResources'));
  const sandbox=vm.createContext({unique:a=>[...new Set(a)],pages:[first.resources,second.resources]});
  const merged=vm.runInContext(merge+';mergeCatalogPages(pages)',sandbox);
  const normalize=a=>JSON.stringify([...a].sort((a,b)=>a.id.localeCompare(b.id)));
  assert.equal(normalize(merged),normalize(parseCatalog(rows,'kindergarten-qa')));
  assert.equal(merged.find(r=>r.id===make(0)[0]).subjects.join(','),'Math,Reading');
 }finally{globalThis.fetch=original}
});
