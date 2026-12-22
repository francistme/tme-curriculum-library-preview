import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const reader=fs.readFileSync(new URL('../public/reader/index.html',import.meta.url),'utf8');
test('reader CSP hash matches exact inline script and blocks arbitrary inline/eval scripts',()=>{
 const script=reader.match(/<script>([\s\S]*?)<\/script>/)[1];
 const hash=createHash('sha256').update(script).digest('base64');
 const policy=reader.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
 assert.ok(policy.includes("'sha256-"+hash+"'"));
 assert.ok(!policy.includes("'unsafe-inline'"));
 assert.ok(!policy.includes("'unsafe-eval'"));
 assert.ok(policy.includes("worker-src 'self' blob:"));
 assert.ok(reader.includes('isEvalSupported:false'));
});
