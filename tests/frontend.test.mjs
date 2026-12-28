import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const makeRecord=(id,language,version,title='Grade 1 ELA — Interim Assessment',extra={})=>({id,title:title+' ('+language+' · '+(version==='Long'?'Long Form':version)+')',grade:'Grade 1',course:'',subject:'Reading',subjects:['Reading','Writing'],category:'Interim Assessment',categories:['Interim Assessment'],fileType:'PDF',language,version,url:'https://drive.google.com/file/d/'+id+'/view',originalName:id+'.pdf',...extra});
const fixture=[
 makeRecord('sample-en-abridged','English','Abridged'),
 makeRecord('sample-es-abridged','Spanish','Abridged'),
 makeRecord('sample-en-long','English','Long'),
 makeRecord('sample-es-long','Spanish','Long'),
 makeRecord('sample-answer','English','Abridged','Grade 1 ELA — Interim Assessment Answer Key',{category:'Interim Assessment Answer Key',categories:['Interim Assessment Answer Key']}),
 makeRecord('sample-slides','English','Abridged','Grade 1 ELA — Interim Assessment Slides',{fileType:'Slides',category:'Slides',categories:['Slides']}),
 makeRecord('sample-second','English','Abridged','Grade 1 ELA — Interim Assessment'),
];
function setup(records=fixture,storage=new Map()){
 const nodes={};for(const m of html.matchAll(/id="([^"]+)"/g)){const set=new Set;nodes[m[1]]={hidden:['browse','libraryView','studioView','readerView'].includes(m[1]),value:'',innerHTML:'',textContent:'',classList:{add:k=>set.add(k),remove:k=>set.delete(k),contains:k=>set.has(k)},setAttribute(){},removeAttribute(){},focus(){},contentWindow:{readerFlush(){state.flushes++}}};}
 const events={},docEvents={},state={flushes:0,fetchFail:false,opened:null,requests:0};
 let hash='';const location={origin:'https://staging.example',get href(){return this.origin+'/'+hash},get hash(){return hash},set hash(v){hash=v.startsWith('#')?v:'#'+v}},document={getElementById:id=>nodes[id],querySelectorAll:()=>[],querySelector:()=>null,addEventListener:(k,fn)=>docEvents[k]=fn,visibilityState:'visible'};
 const window={scrollTo(){},matchMedia:()=>({matches:true}),addEventListener:(k,fn)=>events[k]=fn,open:(...args)=>state.opened=args};
 const context=vm.createContext({document,window,location,URL,console,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},clearTimeout,setTimeout,setInterval(){},fetch:async(path)=>{state.requests++;assert.equal(path,'/api/catalog');return {ok:!state.fetchFail,json:async()=>({resources:records})}}});
 const run=code=>vm.runInContext(code,context);run(script);
 return {nodes,location,events,docEvents,state,run};
}
test('resource grouping preserves every version and keeps answer keys, slides, distinct sources',()=>{
 const {run}=setup();
 const r=run('groupRecords('+JSON.stringify(fixture)+')');
 assert.equal(r.length,3);const assessment=r.find(x=>x.title==='Grade 1 ELA — Interim Assessment');assert.equal(assessment.variants.length,5);
 const total=r.reduce((n,g)=>n+g.variants.length,0);assert.equal(total,fixture.length);
 assert.equal(run('displayTitle("Lesson (Part 2)")'),'Lesson (Part 2)');
 const result=run('filteredGroups(groupRecords('+JSON.stringify(fixture)+'),{language:"Spanish",version:"Long",category:"Assessment"})');
 assert.equal(result.length,1);assert.equal(result[0].variants[0].id,'sample-es-long');
 assert.equal(run('filteredGroups(groupRecords('+JSON.stringify(fixture)+'),{query:"sample-es-long"})')[0].variants[0].id,'sample-es-long');
});
test('launcher, catalog refresh, expanded resource, reader routing and return retain browse state',async()=>{
 const {run,nodes,location,events,docEvents,state}=setup();
 assert.equal(state.requests,0);assert.equal(nodes.launcher.hidden,false);
 nodes.chooseAssessments.onclick();events.hashchange();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(state.requests,1);assert.equal(nodes.libraryView.hidden,false);assert.equal(nodes.assessmentTiles.hidden,false);assert.equal(nodes.libraryTiles.hidden,true);assert.equal(nodes.sideAssessments.hidden,false);
 run('browse({grade:"Grade 1",language:"Spanish"})');assert.equal(nodes.count.textContent,'1 resource');
 docEvents.click({target:{closest:()=>({dataset:{index:'0'}})}});assert.match(nodes.list.innerHTML,/data-open="0:1"/);
 docEvents.click({target:{closest:()=>({dataset:{open:'0:1'}})}});events.hashchange();
 assert.equal(nodes.readerView.hidden,false);assert.equal(nodes.libraryView.hidden,true);assert.equal(nodes.readerFrame.src,'/reader/?id=sample-es-long');
 nodes.readerBack.onclick();events.hashchange();assert.equal(state.flushes,1);assert.equal(nodes.browse.hidden,false);assert.equal(nodes.count.textContent,'1 resource');assert.equal(location.hash,'#assessments');
 nodes.libraryBack.onclick();events.hashchange();nodes.chooseStudio.onclick();events.hashchange();
 assert.equal(nodes.studioFrame.src,'/studio/');assert.equal(nodes.launcher.hidden,true);assert.equal(nodes.libraryView.hidden,true);
});
test('failed catalog fetch can retry; later refresh failure retains existing catalog',async()=>{
 const {state,nodes,run}=setup();state.fetchFail=true;await run('refreshCatalog()');
 assert.match(nodes.catalogStatus.textContent,/Unable to connect/);assert.equal(nodes.retryCatalog.hidden,false);
 state.fetchFail=false;await run('refreshCatalog()');assert.equal(run('DATA.length'),3);assert.equal(nodes.catalogState.hidden,true);
 state.fetchFail=true;await run('refreshCatalog()');assert.match(nodes.catalogStatus.textContent,/last loaded/);assert.equal(run('DATA.length'),3);
});
test('non-PDF resource opens original HTTPS link and rejects unsafe URL',()=>{
 const {run,state}=setup();run('openResource('+JSON.stringify(fixture[5])+')');assert.deepEqual(state.opened,[fixture[5].url,'_blank','noopener,noreferrer']);
 state.opened=null;run('openResource({fileType:"Website",url:"javascript:alert(1)"})');assert.equal(state.opened,null);
});
for(const path of ['reader','studio'])test(path+' presentation exit slot is adjacent and toggles correctly',()=>{
 const s=fs.readFileSync(new URL('../public/'+path+'/index.html',import.meta.url),'utf8');
 assert.match(s,/<div class="ribbon-layout"><div class="toolbar"/);
 assert.match(s,/id="eraseAll">Erase All<\/button><\/div><div id="presentExitSlot"/);
 assert.equal((s.match(/id="exitPresent"/g)||[]).length,1);
 const fn=s.match(/function present\(on\)\{[^\n]+/)[0];const slot={hidden:true};let active=false;
 const ctx=vm.createContext({presenting:false,document:{body:{classList:{toggle:(_,on)=>active=on}}},$:()=>slot,requestAnimationFrame:()=>{},applyZoom(){},resizeInk(){},syncWakeLock(){}});
 vm.runInContext(fn+';present(true)',ctx);assert.equal(slot.hidden,false);assert.equal(active,true);
 vm.runInContext('present(false)',ctx);assert.equal(slot.hidden,true);assert.equal(active,false);
});

test('favorites retain the exact resource variant, filter it, survive reload and can be removed',async()=>{
 const storage=new Map(),a=setup(fixture,storage);await a.run('refreshCatalog()');
 a.run('setCatalogScope("assessments");toggleFavorite("sample-es-long");browse({collection:"favorites"})');
 assert.equal(a.run('items.length'),1);assert.equal(a.run('items[0].variants.length'),1);assert.equal(a.run('items[0].variants[0].id'),'sample-es-long');
 const b=setup(fixture,storage);await b.run('refreshCatalog()');b.run('setCatalogScope("assessments");browse({collection:"favorites"})');assert.equal(b.run('items[0].variants[0].id'),'sample-es-long');
 b.run('toggleFavorite("sample-es-long")');assert.equal(b.run('items.length'),0);
});
test('recent collection deduplicates, orders newest first and filters variants',async()=>{
 const a=setup();await a.run('refreshCatalog()');
 a.run('setCatalogScope("assessments");recordRecent("sample-es-long");recordRecent("sample-answer");recordRecent("sample-es-long");browse({collection:"recent"})');
 assert.equal(a.run('collections.recent.length'),2);assert.equal(a.run('items[0].variants[0].id'),'sample-es-long');
 a.run('criteria.language="English";render()');assert.equal(a.run('items[0].variants[0].id'),'sample-answer');
});
test('resource copy uses the exact PDF staging URL and validates non-PDF URLs',()=>{
 const {run}=setup();assert.equal(run('resourceLink('+JSON.stringify(fixture[0])+')'),'https://staging.example/#reader/sample-en-abridged');
 assert.equal(run('resourceLink('+JSON.stringify(fixture[5])+')'),fixture[5].url);
 assert.throws(()=>run('resourceLink({fileType:"Website",url:"javascript:alert(1)"})'));
});
test('returning from reader preserves selected collection and filters; invalid reader messages do not alter recents',async()=>{
 const a=setup();await a.run('refreshCatalog()');a.run('toggleFavorite("sample-es-long");goWorkspace("assessments")');a.events.hashchange();a.run('browse({collection:"favorites",language:"Spanish",version:"Long"});openResource(items[0].variants[0])');a.events.hashchange();
 a.events.message({origin:'https://evil.example',source:a.nodes.readerFrame.contentWindow,data:{type:'tme-resource-opened',id:'sample-es-long'}});assert.equal(a.run('collections.recent.length'),0);
 a.events.message({origin:'https://staging.example',source:a.nodes.readerFrame.contentWindow,data:{type:'tme-resource-opened',id:'sample-es-long'}});assert.equal(a.run('collections.recent[0]'),'sample-es-long');
 a.nodes.readerBack.onclick();a.events.hashchange();assert.equal(a.run('criteria.collection'),'favorites');assert.equal(a.run('criteria.language'),'Spanish');assert.equal(a.run('criteria.version'),'Long');
});
test('internal navigation stays on workspace if save guard refuses departure',async()=>{
 const a=setup();a.run('goWorkspace("studio")');a.events.hashchange();a.nodes.studioFrame.contentWindow.studioCanLeave=()=>false;a.run('window.confirm=()=>false;goWorkspace("home")');a.events.hashchange();assert.equal(a.location.hash,'#studio');assert.equal(a.nodes.studioView.hidden,false);
});


test('three destinations separate standalone assessments from i-Ready quizzes, slides and supplemental materials',async()=>{
 const libraryQuiz=makeRecord('lesson-quiz','English','Standard','Lesson quiz',{grade:'Kindergarten',course:'i-Ready | Unit 1 | Lesson 1',category:'Lesson Quizzes & Unit Assessments',categories:['Lesson Quizzes & Unit Assessments']});
 const librarySlide=makeRecord('lesson-slide','English','Standard','Lesson classroom slides',{grade:'Kindergarten',course:'i-Ready | Unit 1 | Lesson 1',fileType:'Slides',category:'Slides',categories:['Slides']});
 const libraryPlan=makeRecord('lesson-plan','English','Standard','Session plan',{category:'Lesson Plan',categories:['Lesson Plan']});
 const pre=makeRecord('pre-test','Spanish','Abridged','Grade 1 ELA — Pre-Assessment',{category:'Pre-Assessment',categories:['Pre-Assessment']});
 const both=makeRecord('shared-screener','English','Standard','Quick Phonics Screener',{category:'Pre-Assessment',categories:['Pre-Assessment','Post-Assessment']});
 const a=setup([...fixture,libraryQuiz,librarySlide,libraryPlan,pre,both]);await a.run('refreshCatalog()');
 a.nodes.chooseLibrary.onclick();a.events.hashchange();a.run('browse()');
 assert.equal(a.nodes.catalogTitle.textContent,'TME Library');
 assert.equal(a.nodes.sideAssessments.hidden,true);assert.equal(a.nodes.assessmentTiles.hidden,true);
 assert.deepEqual([...a.run('items.flatMap(g=>g.variants.map(v=>v.id))')].sort(),['lesson-plan','lesson-quiz','lesson-slide']);
 a.run('browse({grade:"Kindergarten",category:"Lesson Quizzes & Unit Assessments"})');
 assert.equal(a.run('items[0].variants[0].id'),'lesson-quiz');assert.equal(a.nodes.lessonNavigator.hidden,false);
 a.nodes.switchCatalog.onclick();a.events.hashchange();a.run('browse({category:"phase:interim"})');
 assert.equal(a.nodes.catalogTitle.textContent,'TME Assessments');assert.equal(a.nodes.sideAssessments.hidden,false);assert.equal(a.nodes.lessonNavigator.hidden,true);
 assert.equal(a.run('items.flatMap(g=>g.variants).length'),fixture.length);
 a.run('browse({category:"phase:pre"})');
 assert.deepEqual([...a.run('items.flatMap(g=>g.variants.map(v=>v.id))')].sort(),['pre-test','shared-screener']);
 a.run('browse({category:"phase:post"})');assert.equal(a.run('items[0].variants[0].id'),'shared-screener');
 a.run('browse({category:"Answer keys"})');assert.equal(a.run('items[0].variants[0].id'),'sample-answer');
 a.run('browse({category:"Slides"})');assert.equal(a.run('items[0].variants[0].id'),'sample-slides');
 a.nodes.switchCatalog.onclick();a.events.hashchange();a.run('browse()');assert.equal(a.run('items.flatMap(g=>g.variants).length'),3);
 assert.equal(a.state.requests,1); // both destinations share one catalog and cache
});
