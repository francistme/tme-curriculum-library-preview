import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
for(const kind of ['reader','studio']){
 const html=fs.readFileSync(new URL('../public/'+kind+'/index.html',import.meta.url),'utf8');
 const extract=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
 const line=name=>html.match(new RegExp('(?:async )?function '+name+'\\([^\\n]*'))[0];
 test(kind+' wake lock acquired in visible presentation and released on exit or hidden workspace',async()=>{
  let count=0,release=0;const lock={async release(){release++},addEventListener(){}};
  const c=vm.createContext({presenting:true,document:{visibilityState:'visible'},navigator:{wakeLock:{async request(type){assert.equal(type,'screen');count++;return lock}}}});
  vm.runInContext(extract('let wakeLock=null','window.setWorkspaceActive='),c);
  await vm.runInContext('syncWakeLock()',c);await vm.runInContext('syncWakeLock()',c);assert.equal(count,1);
  await vm.runInContext('presenting=false;syncWakeLock()',c);assert.equal(release,1);
  await vm.runInContext('presenting=true;syncWakeLock()',c);assert.equal(count,2);
  await vm.runInContext('workspaceActive=false;syncWakeLock()',c);assert.equal(release,2);
  await vm.runInContext('syncWakeLock()',c);assert.equal(count,2);
 });
 test(kind+' wake lock failure is non-blocking and a late request is released',async()=>{
  let resolve,release=0;const req=new Promise(r=>resolve=r);
  const c=vm.createContext({presenting:true,document:{visibilityState:'visible'},navigator:{wakeLock:{request:()=>req}}});
  vm.runInContext(extract('let wakeLock=null','window.setWorkspaceActive='),c);
  const pending=vm.runInContext('syncWakeLock()',c);await vm.runInContext('presenting=false;syncWakeLock()',c);
  resolve({async release(){release++},addEventListener(){}});await pending;assert.equal(release,1);
  c.navigator.wakeLock.request=async()=>{throw Error('permission denied')};await vm.runInContext('presenting=true;syncWakeLock()',c);
 });
 test(kind+' collapse and restore keep toolbar controls independently reachable',()=>{
  let collapsed=false;const attrs={},button={parentElement:{classList:{contains:()=>collapsed,toggle:(_,x)=>collapsed=x}},setAttribute:(k,v)=>attrs[k]=v};
  const c=vm.createContext({$:()=>button});vm.runInContext(line('toggleRibbon')+';toggleRibbon()',c);
  assert(collapsed);assert.equal(button.textContent,'Show tools');assert.equal(attrs['aria-expanded'],'false');
  vm.runInContext('toggleRibbon()',c);assert(!collapsed);assert.equal(attrs['aria-expanded'],'true');
 });
 test(kind+' unsaved warning is raised only when the latest revision cannot be stored',async()=>{
  let localOK=false,idbOK=false;const status={classList:{toggle(){}},textContent:''},c=vm.createContext({saveTimer:0,saveVersion:0,editRevision:1,unsaved:true,documentKey:'doc',loading:false,STORAGE:'key',current:()=>({objects:[]}),readerSnapshot:()=>({pages:{}}),clearTimeout(){},$:()=>status,console:{warn(){}},toast(){},localStorage:{setItem(){if(!localOK)throw Error('quota')}},idbPut:async()=>{if(!idbOK)throw Error('quota')}});
  vm.runInContext(extract('async function saveNow(){','function makeFile('),c);
  await vm.runInContext('saveNow()',c);assert.equal(c.unsaved,true);assert.match(status.textContent,/Storage full/);
  idbOK=true;await vm.runInContext('saveNow()',c);assert.equal(c.unsaved,false);
  c.unsaved=true;c.editRevision++;localOK=true;const pending=vm.runInContext('saveNow()',c);assert.equal(c.unsaved,false);c.unsaved=true;c.editRevision++;await pending;assert.equal(c.unsaved,true);
 });
}
const reader=fs.readFileSync(new URL('../public/reader/index.html',import.meta.url),'utf8');
test('reader restores only valid zoom modes and clamps manual zoom',()=>{
 const c=vm.createContext({zoomMode:'page',zoomManual:1});const fn=reader.match(/function restoreView\([^\n]+/)[0];vm.runInContext(fn+';restoreView({mode:"manual",manual:6})',c);assert.equal(c.zoomMode,'manual');assert.equal(c.zoomManual,3);vm.runInContext('restoreView({mode:"bad",manual:"bad"})',c);assert.equal(c.zoomMode,'page');assert.equal(c.zoomManual,1);
});
test('reader thumbnail batch is bounded; closing during render suppresses stale writes',async()=>{
 const nodes={};function element(){return {children:[],dataset:{},hidden:false,attrs:{},append(x){this.children.push(x)},prepend(x){this.children.unshift(x)},replaceChildren(){this.children=[]},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},getContext(){return {}},toDataURL(){return 'data:image/png;base64,AA'}}}
 let renders=0;for(const id of ['thumbPanel','thumbGrid','thumbToggle','thumbRange','thumbPrev','thumbNext','thumbClose'])nodes[id]=element();
 let req;const wait=new Promise(r=>req=r);
 const pdfDoc={async getPage(i){if(i===1)await wait;return {getViewport:({scale})=>({width:612*scale,height:792*scale}),render(){renders++;return {promise:Promise.resolve()}}}}};
 const c=vm.createContext({$:id=>nodes[id],document:{createElement:element},pdfDoc,pageTotal:25,pageIndex:0,loading:false});
 const a=reader.indexOf('const THUMB_BATCH='),b=reader.indexOf("$('readerPrev').onclick=",a);vm.runInContext(reader.slice(a,b),c);
 const pending=vm.runInContext('renderThumbnails(0)',c);assert.equal(nodes.thumbGrid.children.length,12);vm.runInContext('closeThumbnails()',c);req();await pending;assert.equal(renders,0);assert.equal(nodes.thumbGrid.children.length,0);
 nodes.thumbPanel.hidden=false;await vm.runInContext('renderThumbnails(24)',c);assert.equal(nodes.thumbGrid.children.length,1);assert.equal(nodes.thumbRange.textContent,'25–25');assert.equal(renders,1);
});
