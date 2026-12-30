export const HEADERS=['Source ID','Tutor-facing title','Grade display','Library subject','Course','Language','Version','Resource category','File type','Original URL','Original filename','Release gate','Catalog note','Website display status'];
export const READER_HEADERS=['Reader PDF ID','Source presentation MD5','Reader PDF MD5'];
export const driveId=/^[A-Za-z0-9_-]{15,150}$/;
const hosts=new Set(['drive.google.com','docs.google.com','ufli.education.ufl.edu','smarterbalanced.org','www.caaspp-elpac.org']);
export function sourceUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&hosts.has(u.hostname)&&!u.username&&!u.password?u:null}catch{return null}}
export function getIdentity(url){const u=sourceUrl(url);if(!u)return null;if(['drive.google.com','docs.google.com'].includes(u.hostname)){return u.pathname.match(/\/(?:d|folders)\/([A-Za-z0-9_-]+)/)?.[1]||u.searchParams.get('id')||null}return url}
const str=x=>String(x??'').trim();
// Existing catalog rows are publishable; unknown, blank, and hidden statuses fail closed.
const publicStatuses=new Set(['Candidate — source/access QA pending','Approved for tutor release']);
const pilotScope=(grade,subject,course,category)=>(
 ((['Kindergarten','Grade 1'].includes(grade)&&['Reading','Math'].includes(subject))||
  (['Grade 2','Grade 3'].includes(grade)&&['Reading','Writing','Math'].includes(subject)))&&course.startsWith('i-Ready | ')
 )||(grade==='Grade 3'&&['Math','Writing'].includes(subject)&&course==='SBAC | Assessment Practice'&&category==='Assessment Practice');
const alias={'Pre-Test':'Pre-Assessment','Post-Test':'Post-Assessment','Pre-Test Answer Key':'Pre-Assessment Answer Key','Post-Test Answer Key':'Post-Assessment Answer Key'};
export function parseCatalog(rows,mode='preview'){
 if(!Array.isArray(rows)||HEADERS.some((h,i)=>str(rows[0]?.[i]).toLowerCase().replace(/[^a-z0-9]/g,'')!==h.toLowerCase().replace(/[^a-z0-9]/g,'')))throw Error('Catalog schema mismatch');
 const map=new Map();
 for(const raw of rows.slice(1)){
  const [id,title,grade,subject,course,originalLanguage,version,originalCategory,fileType,url,originalName,gate,note,status]=Array.from({length:14},(_,i)=>str(raw[i]));
  // Pilot status remains ineligible for regular staging and production; the dedicated
  // QA hostname can show only the explicitly scoped Kindergarten through Grade 3 pilot rows (including the explicitly scoped Grade 3 SBAC practice rows).
  const pilotQA=mode==='kindergarten-qa'&&status==='Pilot — private review only'&&
   pilotScope(grade,subject,course,originalCategory);
  if(!id||!title||!sourceUrl(url)||getIdentity(url)!==id||status==='Hide duplicate placement'||(mode!=='preview'&&!publicStatuses.has(status)&&!pilotQA))continue;
  const language=originalLanguage==='English (inferred)'?'English':originalLanguage||'Not specified';
  const category=alias[originalCategory]||originalCategory||(/Lesson Plan/i.test(originalName)?'Lesson Plan':fileType==='Folder'?'Resource collection':'Supplemental');
  // A source can have multiple categories, subjects and grade placements. Merge only compatible placements.
  const key=JSON.stringify([id,grade,course,language,version]);const current=map.get(key);
  if(current){if(subject&&!current.subjects.includes(subject))current.subjects.push(subject);if(!current.categories.includes(category))current.categories.push(category);continue}
  map.set(key,{id,title,grade,subject,subjects:subject?[subject]:[],course,originalLanguage,language,version,originalCategory,category,categories:[category],fileType,url,originalName:originalName||title,gate:mode==='preview'?gate:''});
 }
 const ordinal=x=>x==='Kindergarten'?0:Number(x.match(/\d+/)?.[0]||-1);
 return [...map.values()].sort((a,b)=>ordinal(a.grade)-ordinal(b.grade)||a.grade.localeCompare(b.grade)||a.title.localeCompare(b.title)||a.language.localeCompare(b.language));
}
// Derivatives are private, explicitly mapped, and allowed only in the dedicated K–3 pilot.
export function presentationReaders(rows,mode){
 const map=new Map(),conflicts=new Set();
 if(mode!=='kindergarten-qa'||READER_HEADERS.some((h,i)=>str(rows[0]?.[14+i])!==h))return map;
 const md5=/^[a-f0-9]{32}$/i;
 const originals=new Set(rows.slice(1).map(r=>str(r[0])));
 const claimed=new Map();
 for(const raw of rows.slice(1)){
  if(!raw[14])continue;
  const [id,title,grade,subject,course,,,,type,url,,,,status,pdfId,sourceMd5,pdfMd5]=Array.from({length:17},(_,i)=>str(raw[i]));
  if(type!=='Slides'||status!=='Pilot — private review only'||!pilotScope(grade,subject,course,'')||!course.startsWith('i-Ready | ')||!title||getIdentity(url)!==id||!driveId.test(id)||!driveId.test(pdfId)||originals.has(pdfId)||!md5.test(sourceMd5)||!md5.test(pdfMd5))continue;
  const entry={pdfId,sourceMd5:sourceMd5.toLowerCase(),pdfMd5:pdfMd5.toLowerCase()};
  const previous=map.get(id);
  if(previous&&JSON.stringify(previous)!==JSON.stringify(entry))conflicts.add(id);
  // Reuse only when BOTH the original source checksum and derivative checksum match.
  // Keep all claimants for each asset; if any fingerprint conflicts, reject every claimant.
  const fingerprint=entry.sourceMd5+':'+entry.pdfMd5;
  if(!claimed.has(pdfId))claimed.set(pdfId,{fingerprint,ids:new Set(),conflict:false});
  const claim=claimed.get(pdfId);
  claim.ids.add(id);
  if(claim.fingerprint!==fingerprint)claim.conflict=true;
  map.set(id,entry);
 }
 for(const claim of claimed.values())if(claim.conflict)for(const id of claim.ids)conflicts.add(id);
 for(const id of conflicts)map.delete(id);
 return map;
}
export function inventoryDocument(doc){
 const links=new Map();function walk(node){if(!node||typeof node!=='object')return;
 const url=node.textRun?.textStyle?.link?.url||node.richLink?.richLinkProperties?.uri;
 const label=node.textRun?.content||node.richLink?.richLinkProperties?.title||'';
 if(url){const id=getIdentity(url);if(id){const prior=links.get(id);if(!prior)links.set(id,{id,url,label:label.trim()});else if(!prior.label&&label.trim())prior.label=label.trim()}}
 for(const v of Object.values(node))walk(v)}
 walk(doc.tabs?.length?doc.tabs:doc.body);return [...links.values()]
}

