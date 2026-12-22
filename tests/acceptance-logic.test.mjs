import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const root=new URL('../public/',import.meta.url);
for(const kind of ['reader','studio']){
 const html=fs.readFileSync(new URL(kind+'/index.html',root),'utf8'), line=name=>html.match(new RegExp('(?:async )?function '+name+'\\([^\\n]*'))[0];
 const extract=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
 function harness(){
   const note={id:'note-a',type:'note',value:'Backup QA',x:20,y:30,width:200,height:100,visible:true,z:10};
   const photo={id:'photo-a',type:'photo',src:'data:image/png;base64,AAAA',x:20,y:30,width:200,height:100,visible:true,z:11};
   const stroke={tool:'pen',color:'#d52c43',width:4,points:[[.1,.2]],photoId:'photo-a',relPoints:[[.1,.2]],originalPhotoWidth:200};
   const events=[],download={},anchor={click(){download.clicked=true},remove(){download.removed=true}};
   const context=vm.createContext({structuredClone,Blob,URL:{createObjectURL(blob){download.blob=blob;return 'blob:local'},revokeObjectURL(){}},document:{createElement(){return anchor},body:{append(){}}},setTimeout(){},clearTimeout(){},console:{warn(){}},nextId:1,objects:[note,photo],strokes:[stroke],grid:true,pageTotal:3,pageIndex:1,pageStates:{0:{objects:[],strokes:[],grid:false,version:4}},docTitle:'Sample',zoomMode:'width',zoomManual:.75,documentKey:'doc-a',pageHistories:{},undo:[],redo:[],checkpoint(){events.push('checkpoint')},restore(s){events.push(s)},updateUndoButtons(){},toast(t){events.push(t)},download,events,anchor});
   vm.runInContext('const clone=x=>structuredClone(x);const emptyState=()=>({version:4,objects:[],strokes:[],grid:false});'+[line('current'),line('makeFile'),line('exportJson'),line('validate'),line('loadFile'),...(kind==='reader'?[line('readerSnapshot')]:[])].join('\n'),context);
   return context;
 }
 test(kind+' JSON roundtrip: note, photo, stroke, attachment and grid preserved',async()=>{
  const c=harness(); vm.runInContext('exportJson()',c);
  assert(c.download.clicked&&c.download.removed); assert.equal(c.download.blob.type,'application/json'); assert.match(c.anchor.download,/\.json$/);
  c.file=c.download.blob; await vm.runInContext('loadFile(file)',c);
  const restored=c.events.find(e=>e&&typeof e==='object'); assert.equal(restored.objects[0].value,'Backup QA'); assert.equal(restored.objects[1].src,'data:image/png;base64,AAAA'); assert.equal(restored.strokes[0].photoId,restored.objects[1].id); assert.equal(restored.grid,true);
  if(kind==='reader'){assert.equal(Object.keys(c.pageStates).length,2);assert.equal(c.pageIndex,1)}
 });
 test(kind+' rejects malformed JSON and incompatible backup without restore',async()=>{
  const c=harness();
  for(const bad of ['{','{}',kind==='reader'?'{"documentKey":"other","pages":{}}':'{"objects":[],"strokes":null}']){
   c.file=new Blob([bad]);await vm.runInContext('loadFile(file)',c);
  }
  assert.equal(c.events.filter(e=>typeof e==='object').length,0);assert(c.events.every(e=>/compatible/i.test(e)));
 });
 test(kind+' size limit blocks backup before reading or restoring',async()=>{
  const c=harness();c.file={size:46*1024*1024,text(){throw Error('must never read')}};
  await vm.runInContext('loadFile(file)',c);assert.equal(c.events.length,1);assert.match(c.events[0],/too large/i);
 });
 test(kind+' alarm schedules nine audible-frequency pulses and supports stopping',()=>{
  const osc=[],gains=[];function param(){return {value:0,events:[],setValueAtTime(v,t){this.events.push(['set',v,t])},exponentialRampToValueAtTime(v,t){this.events.push(['exponential',v,t])},linearRampToValueAtTime(v,t){this.events.push(['linear',v,t])},cancelScheduledValues(t){this.events.push(['cancel',t])}}}
  class Audio{state='running';currentTime=0;destination={};createGain(){const g={gain:param(),connect(){return this},disconnect(){}};gains.push(g);return g}createOscillator(){const o={frequency:param(),connect(){return this},disconnect(){},start(t){this.startTime=t},stop(t){this.stopTime=t}};osc.push(o);return o}}
  const c=vm.createContext({window:{AudioContext:Audio},audioContext:null,setTimeout(){},console});
  vm.runInContext(extract('function beep(){','function makeTimer(')+';this.stop=beep()',c);
  assert.equal(osc.length,9);assert.deepEqual(osc.map(o=>o.frequency.events[0][1]),[880,660,880,660,880,660,880,660,880]);assert(osc.every(o=>o.type==='square'&&o.stopTime>o.startTime));assert.equal(gains[0].gain.value,.72);
  c.stop();assert(gains[0].gain.events.some(e=>e[0]==='linear'&&e[1]===0));
 });
}
