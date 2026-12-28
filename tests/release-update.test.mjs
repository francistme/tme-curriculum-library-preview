import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('release metadata and entry-page build match; PWA identity remains stable',()=>{
 const release=JSON.parse(read('public/release.json'));
 const html=read('public/index.html');
 assert.deepEqual(JSON.parse(html.match(/<script type="application\/json" id="tmeRelease">([^]*?)<\/script>/)[1]),release);
 assert.ok(html.includes('/release-update.js?v='+release.build));
 assert.ok(html.includes('/release-update.css?v='+release.build));
 const manifest=JSON.parse(read('public/manifest.webmanifest'));
 assert.equal(manifest.id,'/');assert.equal(manifest.name,'TME Library');
});
