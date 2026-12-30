// Pure Google Docs REST -> Toolkit Hub contract. No network or credentials.
export const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{15,150}$/.test(id);
export function safeLink(value) {
  try {
    const u = new URL(value);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : '';
  } catch { return ''; }
}
export function docLink(value) {
  try {
    const u = new URL(value);
    const id = u.pathname.match(/^\/document\/d\/([A-Za-z0-9_-]+)(?:\/|$)/)?.[1];
    return u.protocol === 'https:' && u.hostname === 'docs.google.com' && !u.port &&
      !u.username && !u.password && validId(id) ? id : '';
  } catch { return ''; }
}
export function flattenTabs(doc) {
  const tabs = [];
  function walk(items) {
    for (const t of items || []) {
      tabs.push({id:t.tabProperties?.tabId || t.tabId, title:t.tabProperties?.title || t.title,
        data:t.documentTab || t});
      walk(t.childTabs);
    }
  }
  walk(doc.tabs);
  if (!tabs.length && doc.body) tabs.push({id:null,title:doc.title,data:doc});
  return tabs;
}
const rgb = c => {
  const v = c?.color?.rgbColor || c?.rgbColor;
  return v ? '#' + ['red','green','blue'].map(k=>Math.round(Math.max(0,Math.min(1,Number(v[k])||0))*255).toString(16).padStart(2,'0')).join('') : '';
};
const textOf = runs => (runs || []).map(r=>r.text || '').join('');
function inline(p, image) {
  const runs=[];
  for (const e of p?.elements || []) {
    if (e.textRun) {
      const s=e.textRun.textStyle || {};
      const r={text:e.textRun.content || ''};
      if(s.bold) r.bold=true;
      if(s.italic) r.italic=true;
      if(s.underline) r.underline=true;
      if(s.strikethrough) r.strike=true;
      if(['SUPERSCRIPT','SUBSCRIPT'].includes(s.baselineOffset)) r.baseline=s.baselineOffset;
      const url=safeLink(s.link?.url);
      if(url) r.url=url;
      const size=Number(s.fontSize?.magnitude);
      if(Number.isFinite(size)&&size>=6&&size<=120) r.size=size;
      const color=rgb(s.foregroundColor); if(color) r.color=color;
      const background=rgb(s.backgroundColor); if(background) r.background=background;
      runs.push(r);
    } else if(e.richLink) {
      const props=e.richLink.richLinkProperties || {};
      const url=safeLink(props.uri);
      runs.push({text:props.title || props.uri || '',...(url?{url}:{})});
    } else if(e.inlineObjectElement && image) {
      runs.push(image(e.inlineObjectElement.inlineObjectId));
    } else if(e.pageBreak) {
      if(image) runs.push({text:'',pageBreak:true});
    } else if(e.person) {
      runs.push({text:e.person.personProperties?.name || ''});
    }
  }
  // REST paragraphs contain a trailing structural newline; remove only that newline.
  if(runs.length && runs.at(-1).text?.endsWith('\n')) runs.at(-1).text=runs.at(-1).text.slice(0,-1);
  return runs;
}
function level(p, styled=true) {
  const named=p?.paragraphStyle?.namedStyleType;
  if(named==='HEADING_1') return 1;
  if(named==='HEADING_2') return 2;
  const title=textOf(inline(p)).trim();
  const first=p?.elements?.find(x=>x.textRun?.content?.trim())?.textRun?.textStyle;
  if(styled && title && title.length<=120 && first?.bold && !p.bullet &&
     !(p.elements||[]).some(e=>e.richLink||e.inlineObjectElement||e.textRun?.textStyle?.link)) {
    const n=Number(first.fontSize?.magnitude);
    if(n>=14) return 1; if(n>=12) return 2;
  }
  return 0;
}
function cellRuns(cell) {
  return (cell?.content || []).flatMap((e,i)=>e.paragraph ? [...(i?[{text:'\n'}]:[]),...inline(e.paragraph)] : []);
}
function cellText(cell) {return textOf(cellRuns(cell)).trim();}
export function parseHub(doc, {tabId,now=Date.now()}={}) {
  if(typeof tabId!=='string'||!tabId)throw new Error('HUB_TAB_NOT_FOUND');
  const tab=flattenTabs(doc).find(t=>t.id===tabId);
  if(!tab) throw new Error('HUB_TAB_NOT_FOUND');
  const sections=[];
  let current=null;
  for(const e of tab.data.body?.content || []) {
    const p=e.paragraph;
    if(p) {
      const runs=inline(p);
      const title=textOf(runs).trim();
      if(level(p,false)===1 && title) {
        current={title,blocks:[],toolkits:[]}; sections.push(current);
      } else if(current && (title||runs.some(r=>r.url))) {
        current.blocks.push({type:p.bullet?'li':'p',runs});
      }
    } else if(e.table && current) {
      const rows=e.table.tableRows || [];
      const hdr=(rows[0]?.tableCells || []).map(c=>cellText(c).toLowerCase());
      const linkCol=hdr.indexOf('toolkit'), levelCol=hdr.indexOf('level');
      const subjCol=hdr.includes('subject')?hdr.indexOf('subject'):hdr.indexOf('area');
      if(linkCol<0) {
        for(const row of rows) for(const cell of row.tableCells||[]) {
          const runs=cellRuns(cell);
          if(runs.length) current.blocks.push({type:'note',runs});
        }
      } else {
        for(const row of rows.slice(1)) {
          const cells=row.tableCells||[], links=[];
          for(const run of cellRuns(cells[linkCol])) {
            if(!run.url) continue;
            const last=links.at(-1);
            if(last?.url===run.url) last.title+=run.text;
            else links.push({url:run.url,title:run.text});
          }
          for(const l of links) {
            const id=docLink(l.url);
            if(!id) continue; // only native Docs are eligible for Worker reads
            current.toolkits.push({id,url:l.url,title:l.title.trim()||'Toolkit',
              subject:cellText(cells[subjCol]),level:cellText(cells[levelCol])});
          }
        }
      }
    }
  }
  if(!sections.length || !sections.some(s=>s.toolkits.length)) throw new Error('HUB_EMPTY');
  return {sections,updated:new Date(now).toISOString()};
}
export function toolkitIds(hub) {
  return [...new Set(hub.sections.flatMap(s=>s.toolkits.map(t=>t.id)))];
}
export function parseToolkit(doc, id) {
  const sections=[], images={}, imageSources={}, warnings=new Set();
  let counter=0;
  for(const tab of flattenTabs(doc)) {
    let current={title:'',level:1,blocks:[]}; sections.push(current);
    const image = objectId => {
      const embedded=tab.data.inlineObjects?.[objectId]?.inlineObjectProperties?.embeddedObject;
      const uri=embedded?.imageProperties?.contentUri;
      const key='img'+(++counter);
      if(uri) {
        imageSources[key]=uri;
        images[key]='/api/toolkits/'+id+'/images/'+key;
      } else warnings.add('INLINE_IMAGE_UNAVAILABLE');
      const width=Math.round((Number(embedded?.size?.width?.magnitude)||0)*4/3);
      const height=Math.round((Number(embedded?.size?.height?.magnitude)||0)*4/3);
      return {text:'',img:key,width,height,alt:embedded?.description||embedded?.title||''};
    };
    const block=e=>{
      if(e.paragraph) {
        const p=e.paragraph,runs=inline(p,image);
        if(p.positionedObjectIds?.length) warnings.add('POSITIONED_OBJECT_REQUIRES_FIDELITY_REVIEW');
        if(!runs.some(r=>r.img||r.pageBreak||r.text?.trim())) return null;
        const alignment=p.paragraphStyle?.alignment;
        const align=({CENTER:'center',END:'right',JUSTIFIED:'justify',START:'left'})[alignment];
        const list=p.bullet?tab.data.lists?.[p.bullet.listId]?.listProperties?.nestingLevels?.[p.bullet.nestingLevel||0]:null;
        const ordered=Boolean(list?.glyphType && !['GLYPH_TYPE_UNSPECIFIED','NONE'].includes(list.glyphType));
        return {type:p.bullet?'li':'p',runs,...(alignment==='CENTER'?{center:true}:{}),...(align?{align}:{}),...(p.bullet?{listId:p.bullet.listId,depth:Math.min(8,Math.max(0,Number(p.bullet.nestingLevel)||0)),ordered}:{})};
      }
      if(e.table) return {type:'table',columns:(e.table.columnProperties||[]).map(c=>Number(c.width?.magnitude)||0),rows:(e.table.tableRows||[]).map(row=>
        (row.tableCells||[]).filter(c=>c.tableCellStyle?.columnSpan!==0).map(c=>{
          const style=c.tableCellStyle||{}, bg=rgb(style.backgroundColor);
          return {blocks:(c.content||[]).map(block).filter(Boolean),
            ...(style.columnSpan>1?{span:style.columnSpan}:{}),
            ...(style.rowSpan>1?{rowSpan:style.rowSpan}:{}),
            ...(bg&&bg!=='#ffffff'?{bg}:{}),...(style.contentAlignment?{vertical:style.contentAlignment.toLowerCase()}:{})};
        }))};
      if(e.tableOfContents) warnings.add('TABLE_OF_CONTENTS_REQUIRES_FIDELITY_REVIEW');
      return null;
    };
    for(const e of tab.data.body?.content||[]) {
      const h=e.paragraph?level(e.paragraph):0;
      if(h) {current={title:textOf(inline(e.paragraph)).trim(),level:h,blocks:[]};sections.push(current);}
      else {const b=block(e);if(b)current.blocks.push(b);}
    }
  }
  return {data:{sections:sections.filter(s=>s.title||s.blocks.length),images,warnings:[...warnings]},imageSources};
}
const blockText=b=>b?.type==='table'?(b.rows||[]).flatMap(row=>row.map(c=>c.blocks.map(blockText).join('\n'))).join(' '):textOf(b?.runs);
const parsedCell=c=>(c?.blocks||[]).map(blockText).join('\n').trim();
export function searchEntries(data) {
  const skills=[], pages=[];
  for(const s of data.sections) {
    let body=[];
    for(const b of s.blocks) {
      const rows=b.type==='table'?b.rows:null;
      const header=rows?.[0]?.[0]?parsedCell(rows[0][0]).split('|'):[];
      const m=header[0]?.trim().match(/^Skill\s+(\d+)\s*:?\s*(.*)$/i);
      if(!m||rows.length<3) {body.push(blockText(b));continue;}
      const skill={num:m[1],name:m[2],code:(header[1]||'').trim(),about:'',phases:['','',''],extra:'',sheets:''};
      for(const row of rows.slice(1)) {
        const label=parsedCell(row[0]),cells=row.slice(1).map(parsedCell);
        if(!label)continue;
        if(/^about/i.test(label))skill.about=cells.join(' ').trim();
        else if(/worksheet/i.test(label))skill.sheets=cells.join(' ').trim();
        else if(/resource/i.test(label))continue;
        else if(/support/i.test(label))skill.extra+=cells.join(' ').trim()+'\n';
        else cells.slice(0,3).forEach((v,i)=>{if(v)skill.phases[i]+=v+'\n';});
      }
      skills.push(skill);
    }
    if(s.title&&body.length)pages.push({page:s.title,text:body.join('\n').slice(0,1500)});
  }
  return skills.length?skills:pages;
}
