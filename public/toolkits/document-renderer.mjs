// Safe, standalone render surface, also reusable by the existing Toolkit frontend.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const color=v=>/^#[0-9a-f]{6}$/i.test(v||'')?v:'';
const finite=(v,min,max)=>{const n=Number(v);return Number.isFinite(n)&&n>=min&&n<=max?n:0;};
const safeLink=v=>{try{const u=new URL(v);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}};
export function safeImagePath(v){return typeof v==='string'&&/^\/api\/toolkits\/[A-Za-z0-9_-]{15,150}\/images\/img\d+(?:\?v=[A-Za-z0-9_.%~-]+)?$/.test(v)?v:'';}
const align=v=>['left','right','center','justify'].includes(v)?v:'';
const vertical=v=>({top:'top',middle:'middle',center:'middle',bottom:'bottom'})[v]||'';
const fallback=r=>'<span class="tk-missing-image" role="note">'+esc(r.alt?'Image unavailable: '+r.alt:'Worksheet image unavailable')+'</span>';
export function rich(runs,images={},options={}){
 return (runs||[]).map(r=>{
   if(r.pageBreak)return '<span class="tk-page-break" aria-hidden="true"></span>';
   if(r.img){
     const src=safeImagePath(images[r.img]);
     if(!src)return fallback(r);
     const w=finite(r.width,1,1600),h=finite(r.height,1,2400);
     return '<span class="tk-image-frame"><img loading="lazy" decoding="async" alt="'+esc(r.alt||'Worksheet illustration')+'" src="'+esc(src)+'"'+(w?' width="'+w+'"':'')+(h?' height="'+h+'"':'')+'><span class="tk-image-error" hidden>'+esc(r.alt?'Image unavailable: '+r.alt:'Worksheet image unavailable')+'</span></span>';
   }
   let t=esc(r.text).replace(/\r\n|\r|\n|\u000b/g,'<br>');
   if(r.bold)t='<strong>'+t+'</strong>';
   if(r.italic)t='<em>'+t+'</em>';
   if(r.underline)t='<u>'+t+'</u>';
   if(r.strike)t='<s>'+t+'</s>';
   if(r.baseline==='SUPERSCRIPT')t='<sup>'+t+'</sup>';
   if(r.baseline==='SUBSCRIPT')t='<sub>'+t+'</sub>';
   const size=finite(r.size,6,120),fg=color(r.color),bg=color(r.background);
   // Normal prose retains readable baseline; worksheets preserve source size.
   const css=[(size&&(options.worksheet||size>=16))?'font-size:'+Math.round(size*4/3)+'px':'',fg?'color:'+fg:'',bg?'background-color:'+bg:''].filter(Boolean);
   if(css.length)t='<span style="'+css.join(';')+'">'+t+'</span>';
   const url=safeLink(r.url);
   return url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+t+'</a>':t;
 }).join('');
}
export function tableHtml(b,images={},options={}){
 const rows=Array.isArray(b.rows)?b.rows:[];
 if(!rows.length)return '';
 const widths=(b.columns||[]).map(v=>finite(v,1,1600));
 const total=widths.reduce((a,v)=>a+v,0);
 const colgroup=widths.length&&widths.every(Boolean)?'<colgroup>'+widths.map(w=>'<col style="width:'+((w/total)*100).toFixed(3)+'%">').join('')+'</colgroup>':'';
 return '<div class="tk-table-wrap" tabindex="0" role="region" aria-label="Scrollable document table"><table>'+colgroup+'<tbody>'+rows.map((row,ri)=>'<tr>'+row.map(c=>{
   const bg=color(c.bg);
   const style=[bg?'background-color:'+bg:'',vertical(c.vertical)?'vertical-align:'+vertical(c.vertical):''].filter(Boolean);
   const span=Math.floor(finite(c.span,2,100)),rowSpan=Math.floor(finite(c.rowSpan,2,1000));
   return '<td'+(span?' colspan="'+span+'"':'')+(rowSpan?' rowspan="'+rowSpan+'"':'')+(style.length?' style="'+style.join(';')+'"':'')+'>'+blocksHtml(c.blocks,images,options)+'</td>';
 }).join('')+'</tr>').join('')+'</tbody></table></div>';
}
function listGroup(blocks,images,options){
 let html='',stack=[];
 function closeLevel(){const tag=stack.pop();html+='</li></'+tag+'>';}
 for(const b of blocks){
   const tag=b.ordered?'ol':'ul';
   const depth=Math.min(stack.length,Math.max(0,Math.floor(finite(b.depth,0,8))));
   while(stack.length>depth+1)closeLevel();
   if(stack.length===depth+1&&stack.at(-1)!==tag)closeLevel();
   if(stack.length===depth+1)html+='</li><li>';
   else {html+='<'+tag+'><li>';stack.push(tag);}
   html+=rich(b.runs,images,options);
 }
 while(stack.length)closeLevel();
 return html;
}
export function blocksHtml(blocks,images={},options={}){
 let html='',list=[];
 const flush=()=>{if(list.length)html+=listGroup(list,images,options);list=[];};
 for(const b of blocks||[]){
   if(b.type==='li'){
     if(list.length&&b.listId!==list.at(-1).listId&&b.listId&&list.at(-1).listId)flush();
     list.push(b);continue;
   }
   flush();
   if(b.type==='table')html+=tableHtml(b,images,options);
   else if(b.type==='p'||b.type==='note'){
     const a=align(b.align|| (b.center?'center':''));
     html+='<p'+(b.type==='note'?' class="tk-note"':'')+(a?' style="text-align:'+a+'"':'')+'>'+rich(b.runs,images,options)+'</p>';
   }
 }
 flush();return html;
}
export function sectionHtml(section,images={},options={}){
 const h=section.level===2?'h3':'h2';
 return '<section class="tk-section'+(options.worksheet?' tk-worksheet':'')+'">'+(section.title?'<'+h+'>'+esc(section.title)+'</'+h+'>':'')+blocksHtml(section.blocks,images,options)+'</section>';
}
// Element-specific handlers only; no untrusted inline script or event attributes.
export function attachImageFallbacks(root){
 for(const img of root.querySelectorAll('.tk-image-frame img')){
   const fail=()=>{img.hidden=true;const message=img.nextElementSibling;if(message)message.hidden=false;};
   img.addEventListener('error',fail,{once:true});
   if(img.complete&&!img.naturalWidth)fail();
 }
}
export function mountDocument(root,data,{title='',sourceUrl='',sectionIndices=null}={}){
 const selected=Array.isArray(sectionIndices)?sectionIndices.map(i=>data.sections?.[i]).filter(Boolean):data.sections||[];
 const url=safeLink(sourceUrl);
 const hasMissing=selected.some(s=>JSON.stringify(s).includes('"img"')) && (data.warnings||[]).includes('INLINE_IMAGE_UNAVAILABLE');
 root.innerHTML='<article class="tk-doc">'+(title?'<header class="tk-document-header"><h1>'+esc(title)+'</h1>'+(url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">Open original document</a>':'')+'</header>':'')+(hasMissing?'<p class="tk-notice" role="status">Some source illustrations are unavailable. Open the original document to verify them.</p>':'')+selected.map(s=>sectionHtml(s,data.images,{worksheet:/worksheet|template|practice/i.test(s.title||'')})).join('')+'</article>';
 attachImageFallbacks(root);
}
