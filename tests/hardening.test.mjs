import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
for(const kind of ['reader','studio']){
 const html=fs.readFileSync(new URL('../public/'+kind+'/index.html',import.meta.url),'utf8');
 const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
 for(const script of scripts)new vm.Script(script);
 const source=html.match(/function validate\(data\)\{[^\n]+/)[0];
 const compare=html.match(/function newestSnapshot\(a,b\)\{[^\n]+/)[0];
 const ctx=vm.createContext({nextId:1});
 vm.runInContext(source+';'+compare,ctx);
 test(kind+' restores strokes attached to the correct photo even after invalid rows',()=>{
  ctx.input={objects:[null,{id:'bad',type:'photo',src:'https://invalid.example/'},{id:'photo',type:'photo',src:'data:image/png;base64,AAAA'},{id:'note',type:'note'}],strokes:[{tool:'pen',color:'#123456',width:4,points:[[.1,.2]],photoId:'photo',relPoints:[[.2,.3]]},{tool:'pen',color:'#123456',width:4,points:[[.1,.2]],photoId:'photo',relPoints:[null]}]};
  const result=vm.runInContext('validate(input)',ctx);
  assert.equal(result.objects.length,2);
  assert.equal(result.strokes[0].photoId,result.objects[0].id);
  assert.equal(result.strokes[1].photoId,undefined);
 });
 test(kind+' newest saved state wins, including legacy backups',()=>{
  assert.equal(vm.runInContext('newestSnapshot({savedAt:5},{savedAt:9}).savedAt',ctx),9);
  assert.equal(vm.runInContext('newestSnapshot({savedAt:9},{savedAt:5}).savedAt',ctx),9);
  assert.equal(vm.runInContext('newestSnapshot({v:1},{savedAt:10}).savedAt',ctx),10);
  assert.equal(vm.runInContext('newestSnapshot(null,{savedAt:10}).savedAt',ctx),10);
 });
 test(kind+' synchronous storage fallback precedes asynchronous write',()=>{
  const fn=html.slice(html.indexOf('async function saveNow()'),html.indexOf('function makeFile('));
  assert.ok(fn.indexOf('localStorage.setItem')<fn.indexOf('await idbPut'));
 });
}
