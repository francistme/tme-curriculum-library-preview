// After editing public/release.json, run node scripts/sync-release.mjs.
// This embeds matching release metadata and versions the update script and stylesheet.
import {readFileSync,writeFileSync} from 'node:fs';
const release = JSON.parse(readFileSync(new URL('../public/release.json',import.meta.url),'utf8'));
if (!/^[a-zA-Z0-9._-]{1,80}$/.test(release.build) || typeof release.version !== 'string' || !release.version.length || release.version.length > 80 || !Array.isArray(release.notes) || release.notes.length > 15 || !release.notes.every(n=>typeof n==='string'&&n.length<=600)) throw Error('Invalid release metadata');
const path = new URL('../public/index.html',import.meta.url);
let html = readFileSync(path,'utf8');
html = html.replace(/(<script type="application\/json" id="tmeRelease">)[\s\S]*?(<\/script>)/, (_,a,b)=>a+JSON.stringify(release).replaceAll('<','\\u003c')+b)
  .replace(/(\/release-update\.(?:js|css)\?v=)[^"]+/g, (_,prefix)=>prefix+release.build);
writeFileSync(path,html);
