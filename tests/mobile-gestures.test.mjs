import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
for(const kind of ['studio','reader']){
 const html=fs.readFileSync(new URL('../public/'+kind+'/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function installTouchNavigation('),end=html.indexOf('\n}\n',start)+2;
 function setup({tool='select',fit=true,ready=true}={}){
  const handlers={},captured=new Set(),swipes=[],surface={scrollLeft:0,scrollTop:0,addEventListener:(name,fn)=>handlers[name]=fn,setPointerCapture:id=>captured.add(id),hasPointerCapture:id=>captured.has(id)};
  let scale=1,cancels=0,time=0;const canvas={getBoundingClientRect:()=>({left:-surface.scrollLeft,top:-surface.scrollTop}),contains:()=>true};
  const zoom={get:()=>scale,set:s=>scale=s,min:()=>1,max:()=>4};
  const c=vm.createContext({surface,canvas,zoom,canSwipe:()=>fit,onSwipe:d=>swipes.push(d),ready:()=>ready,tool,performance:{now:()=>time},cancelTouchStroke(){cancels++},setSelected(){}});
  vm.runInContext(html.slice(start,end)+';installTouchNavigation(surface,canvas,zoom,canSwipe,onSwipe,ready)',c);
  function event(type,id,x,y,{interactive=false,pointerType='touch'}={}){
   const e={type:'pointer'+type,pointerType,pointerId:id,clientX:x,clientY:y,target:{closest:()=>interactive},preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true}};
   time+=50;handlers[e.type](e);if(type==='up'||type==='cancel')captured.delete(id);return e;
  }
  return {event,swipes,surface,zoom,get cancels(){return cancels}};
 }
 test(kind+' horizontal select swipes navigate forward and backward, vertical/short gestures do not',()=>{
  const h=setup();for(const [x,y,xx,yy] of [[250,200,100,203],[100,200,250,203],[100,200,115,320],[100,200,140,202]]){
   h.event('down',1,x,y);h.event('move',1,xx,yy);h.event('up',1,xx,yy);
  }
  assert.deepEqual(h.swipes,[1,-1]);
 });
 test(kind+' drawing, zoomed pan and interactive target do not cause page turns',()=>{
  for(const [opts,interactive] of [[{tool:'pen'},false],[{fit:false},false],[{},true],[{ready:false},false]]){
   const h=setup(opts);h.event('down',1,250,200,{interactive});h.event('move',1,100,200);h.event('up',1,100,200);assert.deepEqual(h.swipes,[]);
  }
 });
 test(kind+' pinch cancels unfinished touch ink, zooms around touch midpoint and suppresses residual swipe',()=>{
  const h=setup();h.event('down',1,100,100);h.event('down',2,200,100);h.event('move',1,50,100);h.event('move',2,250,100);
  assert.equal(h.zoom.get(),2);assert.equal(h.surface.scrollLeft,150);assert.equal(h.surface.scrollTop,100);assert.equal(h.cancels,1);
  h.event('up',2,250,100);h.event('move',1,250,100);h.event('up',1,250,100);assert.deepEqual(h.swipes,[]);
  h.event('down',1,250,100);h.event('up',1,100,100);assert.deepEqual(h.swipes,[1]);
 });
 test(kind+' two-finger pan moves a zoomed page while Pen is active without changing final scale',()=>{
  const h=setup({tool:'pen'});h.zoom.set(2);h.surface.scrollLeft=100;h.surface.scrollTop=100;
  h.event('down',1,100,100);h.event('down',2,200,100);
  h.event('move',1,80,70);h.event('move',2,180,70);
  assert.equal(h.zoom.get(),2);assert.equal(h.surface.scrollLeft,120);assert.equal(h.surface.scrollTop,130);
  h.event('up',1,80,70);h.event('up',2,180,70);assert.deepEqual(h.swipes,[]);
 });
 test(kind+' pinch works in Pen and stops at zoom limits',()=>{
  const h=setup({tool:'pen'});assert.equal(h.event('down',1,100,100).prevented,undefined);assert.equal(h.event('down',2,200,100).prevented,true);
  h.event('move',2,1000,100);assert.equal(h.zoom.get(),4);h.event('move',2,110,100);assert.equal(h.zoom.get(),1);h.event('cancel',1,100,100);h.event('up',2,110,100);assert.deepEqual(h.swipes,[]);
 });
 test(kind+' touch drawing only creates undo history on commit',()=>{
  const chunk=html.slice(html.indexOf('function cancelTouchStroke()'),html.indexOf('ink.onpointerup=endStroke'));
  const c=vm.createContext({drawing:{points:[[0,0]]},inkIsTouch:true,inkPointer:1,strokes:[],paint(){},changed(){},count:0,checkpoint(){c.count++}});
  vm.runInContext(chunk+';cancelTouchStroke()',c);assert.equal(c.count,0);assert.equal(c.strokes.length,0);
  c.drawing={points:[[0,0],[1,1]]};c.inkIsTouch=true;c.inkPointer=2;vm.runInContext('endStroke({pointerId:1});endStroke({pointerId:2})',c);assert.equal(c.count,1);assert.equal(c.strokes.length,1);
 });
}
