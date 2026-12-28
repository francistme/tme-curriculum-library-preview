import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { HEADERS, parseCatalog } from '../worker/catalog.mjs';

const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const source=html.match(/<script>([\s\S]*?)<\/script>/)[1];
new vm.Script(source);
const ctx=vm.createContext({});
vm.runInContext(source.slice(0,source.indexOf('const COLLECTION_KEY='))+';globalThis.pilot={lessonPath,groupRecords,variantMatches,filteredGroups};',ctx);
const {lessonPath,groupRecords,variantMatches,filteredGroups}=ctx.pilot;
const row=(id,subject,lang,course,status='Pilot — private review only',category='Ready Instruction Book')=>[id,'Resource', 'Kindergarten',subject,course,lang,'',category,'PDF','https://drive.google.com/file/d/'+id+'/view','Material.pdf','QA pending','Test fixture',status];
const samples=[HEADERS,
 row('test_resource_id_001','Math','English','i-Ready | Unit 1 | Lesson 1'),
 row('test_resource_id_002','Math','English','i-Ready | Unit 1 | Lesson 2'),
 row('test_resource_id_003','Math','Spanish','i-Ready | Unidad 1 | Lección 1'),
 row('test_resource_id_004','Reading','English','i-Ready | Unit 1 Reading | Lesson 1'),
 row('test_resource_id_005','Reading','English','','Candidate — source/access QA pending','Pre-Test')];
const groups=groupRecords(parseCatalog(samples,'preview'));
const criteria={grade:'Kindergarten',subject:'',language:'',category:'',version:'',query:'',unit:'',lesson:''};
const selected=c=>filteredGroups(groups,{...criteria,...c}).flatMap(g=>g.variants).map(v=>v.id);
test('pilot records are private and excluded from public QA and production',()=>{
 for(const mode of ['public-qa','production']) assert.deepEqual(parseCatalog(samples,mode).map(r=>r.id),['test_resource_id_005']);
 assert.equal(parseCatalog(samples,'preview').length,5);
});
test('course path only handles explicit i-Ready structured records',()=>{
 assert.equal(lessonPath(''),null);assert.equal(lessonPath('Algebra 1'),null);
 assert.equal(lessonPath('i-Ready | Unit 1 | Lesson 1').lesson,'Lesson 1');
});
test('unit and lesson filters preserve subject and language distinctions',()=>{
 assert.deepEqual([...selected({subject:'Math',language:'English',unit:'Unit 1'})].sort(),['test_resource_id_001','test_resource_id_002']);
 assert.deepEqual([...selected({subject:'Math',language:'English',unit:'Unit 1',lesson:'Lesson 2'})],['test_resource_id_002']);
 assert.deepEqual([...selected({subject:'Math',language:'Spanish',unit:'Unidad 1'})],['test_resource_id_003']);
});
test('unfiltered grade retains legacy assessment and materials are searchable',()=>{
 assert.equal(selected({}).length,5);
 assert.deepEqual([...selected({category:'Assessment'})],['test_resource_id_005']);
 assert.deepEqual([...selected({query:'Unidad 1'})],['test_resource_id_003']);
});
test('preview configuration isolates pilot catalog from default deployment',()=>{
 const config=readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8');
 assert.match(config,/\[vars\]\s+SHEET_TAB = "Website Card Data"\s+RELEASE_MODE = "preview"/);
 assert.match(config,/\[previews.vars\]\s+SHEET_TAB = "Kindergarten Pilot Catalog"\s+RELEASE_MODE = "preview"/);
});
