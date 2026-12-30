import {rich as renderRich,tableHtml as renderTable,blocksHtml as renderBlocks,attachImageFallbacks} from './document-renderer.mjs';
export function createToolkitApp({doc=globalThis.document,win=globalThis.window,request=globalThis.fetch,autoStart=true,demo=false}={}){

  var DATA = null, INDEX = null;
  const directHome=doc.getElementById('toolkitDirectHome');
  if(directHome)directHome.hidden=demo||win.self!==win.top;
  var state = { page: 'Overview', query: '', doc: null };

  function $(id) { return doc.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  $('date').textContent = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  $('refresh').onclick = function () { load(true); };

  var catalogGeneration = 0, navigationGeneration = 0;
  var catalogAbort = null, indexAbort = null, detailAbort = null;
  var indexTask = Promise.resolve();
  var LOADED = Object.create(null);
  function validId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{15,150}$/.test(id); }
  function safeMessage(err) {
    if (err && err.status === 401) return 'Sign in to the authorized preview to open the Tutor Toolkit Hub.';
    if (err && err.status === 404) return 'The toolkit or preview is not available.';
    if (err && err.status === 403) return 'The source document is not accessible. Check authorized access.';
    return 'Unable to read the toolkit service. Please try again.';
  }
  async function api(path,signal) {
    const response = await request('/api/toolkits'+path,{credentials:'same-origin',cache:'no-store',signal});
    if (!response.ok) { const e = new Error('Toolkit API error'); e.status = response.status; throw e; }
    return response.json();
  }
  function cleanCatalog(data) {
    if (!Array.isArray(data.sections)) throw new Error('Invalid catalog');
    return {...data,sections:data.sections.map(s=>({...s,blocks:Array.isArray(s.blocks)?s.blocks:[],
      toolkits:(Array.isArray(s.toolkits)?s.toolkits:[]).filter(t=>validId(t.id))}))};
  }
  async function load(force) {
    const generation=++catalogGeneration;
    navigationGeneration++;
    if(catalogAbort)catalogAbort.abort();
    if(indexAbort)indexAbort.abort();
    if(detailAbort)detailAbort.abort();
    catalogAbort=new AbortController();
    LOADED=Object.create(null); DATA=null; INDEX=null;
    state={page:'Overview',query:'',doc:null};
    $('nav').innerHTML='';
    $('status').textContent=demo?'Loading design sample…':'Reading your Google Doc…';
    $('view').setAttribute('aria-busy','true');
    $('view').innerHTML='<div class="panel empty">Loading your toolkits…</div>';
    try {
      const data=cleanCatalog(await api(force?'?refresh=1':'',catalogAbort.signal));
      if(generation!==catalogGeneration)return;
      DATA=data;
      const stamp=new Date(data.updated);
      $('status').textContent=demo?'Design preview · sample content only':'Synced with Google Doc'+(Number.isFinite(stamp.getTime())?' · '+stamp.toLocaleString():'');
      $('view').setAttribute('aria-busy','false');
      render();
      indexTask=loadIndex(generation);
    } catch(err) {
      if(generation!==catalogGeneration)return;
      $('view').setAttribute('aria-busy','false');
      $('status').textContent='Not connected';
      $('view').innerHTML='<div class="panel empty">'+esc(safeMessage(err))+' <button class="btn light" data-act="refresh">Retry</button></div>';
    }
  }
  async function loadIndex(generation=catalogGeneration) {
    if(!DATA||generation!==catalogGeneration)return;
    if(indexAbort)indexAbort.abort();
    const controller=new AbortController();indexAbort=controller;
    const allowed=new Set(allToolkits().map(t=>t.id));
    const index={items:Object.create(null),ready:0,total:allowed.size,failed:false,failedIds:[],loading:true};
    INDEX=index;
    const update=()=>{if(generation===catalogGeneration&&INDEX===index&&!state.doc&&state.page==='Overview'&&$('results'))showResults();};
    let offset=0;
    try {
      for(let page=0;page<=allowed.size;page++){
        const result=await api('/search-index?offset='+offset+'&limit=3',controller.signal);
        if(generation!==catalogGeneration||controller.signal.aborted||INDEX!==index)return;
        if(result.offset!==offset||result.total!==allowed.size||typeof result.items!=='object'||!result.items)throw new Error('Catalog changed');
        for(const [id,items] of Object.entries(result.items))if(allowed.has(id)&&Array.isArray(items))index.items[id]=items;
        index.ready=Object.keys(index.items).length;
        for(const id of result.failed||[])if(allowed.has(id)&&!index.failedIds.includes(id))index.failedIds.push(id);
        update();
        if(result.nextOffset===null){index.loading=false;index.failed=index.ready<index.total;update();return;}
        if(!Number.isInteger(result.nextOffset)||result.nextOffset<=offset||result.nextOffset>allowed.size)throw new Error('Invalid search continuation');
        offset=result.nextOffset;
      }
      throw new Error('Incomplete search');
    }catch(err){
      if(generation!==catalogGeneration||controller.signal.aborted||INDEX!==index)return;
      index.loading=false;index.failed=true;update();
    }
  }

  function linkSections() { return DATA.sections.filter(function (s) { return s.toolkits.length; }); }
  function infoSections() { return DATA.sections.filter(function (s) { return !s.toolkits.length; }); }
  function allToolkits() {
    return linkSections().reduce(function (list, s) { return list.concat(s.toolkits); }, []);
  }

  // Sidebar groups. The main table is split by its Subject column.
  var SUBJECT_MENU = { 'ELA & Math': 'ELA and Math', 'ELA': 'HS ELA', 'Math': 'HS Math' };
  var ICONS = { 'ELA and Math': '✎', 'HS ELA': '¶', 'HS Math': '∑', 'Science': '⚗', 'Social Studies': '◍', 'Handwriting & SEL': '♡', 'Gamified Learning': '★' };
  function menus() {
    var main = [], more = [];
    linkSections().forEach(function (s) {
      if (/^additional/i.test(s.title)) more.push({ name: 'Handwriting & SEL', list: s.toolkits });
      else if (/^gamified/i.test(s.title)) more.push({ name: 'Gamified Learning', list: s.toolkits });
      else s.toolkits.forEach(function (t) {
        var name = SUBJECT_MENU[t.subject] || t.subject || 'Other';
        var menu = main.filter(function (m) { return m.name === name; })[0];
        if (!menu) main.push(menu = { name: name, list: [] });
        menu.list.push(t);
      });
    });
    return { main: main, more: more, all: main.concat(more) };
  }

  function buildNav() {
    var m = menus();
    var html = '<span class="label">Workspace</span>' + navButton('Overview', '▦');
    html += '<span class="label">Toolkits</span>' + m.main.map(function (x) { return navButton(x.name, ICONS[x.name] || '▤'); }).join('');
    html += '<span class="label">More</span>' + m.more.map(function (x) { return navButton(x.name, ICONS[x.name] || '▤'); }).join('');
    $('nav').innerHTML = html;
  }
  function navButton(name, icon) {
    var active = state.page === name ? ' active' : '';
    return '<button class="nav' + active + '" data-page="' + esc(name) + '"' + (active ? ' aria-current="page"' : '') + '>' + esc(name) + '</button>';
  }

  function go(page) {
    navigationGeneration++; if(detailAbort)detailAbort.abort();
    state = { page: page, query: '', doc: null };
    render();
    win.scrollTo(0, 0);
  }

  function render() {
    buildNav();
    $('view').className = state.doc ? 'narrow' : '';
    if (state.doc) return renderToolkit();
    if (state.page === 'Overview') return renderOverview();
    renderList(menus().all.filter(function (m) { return m.name === state.page; })[0]);
  }

  function heading(eyebrow, title) {
    $('eyebrow').textContent = eyebrow;
    $('title').textContent = title;
  }

  /* ---------- text helpers ---------- */

  function plain(runs) { return (runs || []).map(function (r) { return r.text || ''; }).join(''); }
  function rich(runs, images, sheet) { return renderRich(runs, images||{}, {worksheet:!!sheet}); }

  // "Phase 3: the goal..." becomes a title and a description
  function tile(runs, images) {
    var text = plain(runs);
    var m = text.match(/^([^:]{2,60}):\s+([\s\S]+)$/);
    var linked = (runs || []).some(function (r) { return r.url || r.img || r.bold || r.italic; });
    if (!m || linked) return '<div class="tile">' + rich(runs, images) + '</div>';
    var rest = m[2].charAt(0).toUpperCase() + m[2].slice(1);
    return '<div class="tile"><b>' + esc(m[1]) + '</b>' + esc(rest) + '</div>';
  }

  // A highlighted note: first line (or bold part) becomes its title
  function callout(blocks, images) {
    var runs = [];
    blocks.forEach(function (b, i) {
      if (i) runs.push({ text: '\n' });
      runs = runs.concat(b.runs || []);
    });
    var html = rich(runs, images).replace(/^(<b>[\s\S]*?<\/b>)(<br>)?/, '$1');
    return '<div class="callout">' + html + '</div>';
  }

  function tableHtml(block, images) { return renderTable(block, images||{}, {worksheet:true}); }
  function blocksHtml(blocks, images, sheet) { return renderBlocks(blocks, images||{}, {worksheet:!!sheet}); }

  // Reading pages: rounded boxes and tiles instead of a wall of text
  function boxBody(blocks, images) {
    var html = '', tiles = [], label = '';
    function flush() {
      if (tiles.length && /inside/i.test(label)) html += '<div class="two" style="--rows:' + Math.ceil(tiles.length / 2) + ';margin-bottom:12px">' + tiles.join('') + '</div>';
      else if (tiles.length) html += '<div class="tiles">' + tiles.join('') + '</div>';
      tiles = [];
    }
    blocks.forEach(function (b) {
      if (b.type === 'li') return tiles.push(tile(b.runs, images));
      flush();
      if (b.type === 'table') html += tableHtml(b, images);
      else if (b.type === 'note') html += callout([b], images);
      else {
        var text = plain(b.runs).trim();
        var isLabel = text.length < 45 && !/[.:!?]$/.test(text) && text && !(b.runs||[]).some(r=>r.url||r.img||r.bold||r.italic);
        if (isLabel) label = text;
        html += isLabel ? '<h3>' + esc(text) + '</h3>' : '<p>' + rich(b.runs, images) + '</p>';
      }
    });
    flush();
    return html;
  }

  function box(title, blocks, images) {
    var looks = [
      [/phase/i, 't-purple', '➊'], [/choos|how to/i, 't-green', '✓'], [/please note|optional|read this/i, 't-amber', '!'],
      [/about/i, '', 'ⓘ'], [/tips/i, 't-green', '✦'], [/support/i, 't-purple', '♡'], [/resource|material/i, '', '↗']
    ];
    var look = looks.filter(function (l) { return l[0].test(title); })[0] || [null, '', '▤'];
    return '<section class="box ' + look[1] + '"><h2><span class="icon">' + look[2] + '</span>' + esc(title) + '</h2>' +
      boxBody(blocks, images || {}) + '</section>';
  }

  /* ---------- overview and lists ---------- */

  function renderOverview() {
    heading('Tutor resources', 'Tutor Toolkit Hub');
    var chips = menus().all.map(function (m) {
      return '<button class="chip" data-page="' + esc(m.name) + '">' + esc(m.name) + '</button>';
    }).join('');
    var html = '<div class="overview-intro"><p>Find skills, benchmarks and teaching strategies for your student’s level.</p></div>' +
      '<div class="box search-box"><h2>Find a toolkit</h2><div class="tools"><input id="search" aria-label="Search topics or toolkits" type="search" name="toolkit-hub-topic" autocomplete="off" spellcheck="false" placeholder="Search a topic or toolkit, like “phonics”, “fractions” or “third grade”"></div>' +
      '<div class="chips">' + chips + '</div><div id="results"></div></div>';
    html += infoSections().map(function (s) { return box(s.title, s.blocks); }).join('');
    $('view').innerHTML = html;
    $('search').value = state.query;
    $('search').oninput = function () { state.query = this.value; showResults(); };
    showResults();
  }

  function matches(t) {
    var words = state.query.toLowerCase().slice(0,240).split(/\s+/).filter(String);
    var text = [t.subject, t.level, t.title].join(' ').toLowerCase();
    return words.every(function (w) { return text.indexOf(w) > -1; });
  }
  function queryWords() {
    return state.query.toLowerCase().slice(0,240).split(/\s+/).filter(Boolean).slice(0,12).map(function (w) {
      return new RegExp('(^|[^a-z0-9])(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i');
    });
  }

  function hasAll(text, words) { return words.every(function (w) { return w.test(text); }); }
  function hasAny(text, words) { return words.some(function (w) { return w.test(text); }); }
  function mark(text, words) {
    const value=String(text??''),ranges=[];
    for(const w of words){
      const regex=new RegExp(w.source,'gi');let m;
      while((m=regex.exec(value))!==null){
        const start=m.index+m[1].length,end=start+m[2].length;
        if(end>start)ranges.push([start,end]);else regex.lastIndex++;
      }
    }
    ranges.sort((a,b)=>a[0]-b[0]||b[1]-a[1]);
    let end=0,out='';
    for(const [a,b] of ranges){if(a<end)continue;out+=esc(value.slice(end,a))+'<mark>'+esc(value.slice(a,b))+'</mark>';end=b;}
    return out+esc(value.slice(end));
  }

  function snippet(text, words) {
    var line = String(text).split(/\n|\r|\u000b/).filter(function (l) { return hasAny(l, words); })[0] || '';
    line = line.replace(/☐/g, '').trim();
    return line.length > 160 ? line.slice(0, 160) + '…' : line;
  }

  function findSkills(words) {
    var hits = [];
    if (!INDEX || !words.length) return hits;
    allToolkits().forEach(function (t) {
      (INDEX.items[t.id] || []).forEach(function (s) {
        var name = s.page || s.name;
        var body = s.page ? s.text : [s.about, (s.phases||[]).join('\n'), s.extra, s.sheets, s.code].join('\n');
        // The words must be in the skill itself (level words like "third grade" may come from the toolkit)
        if (!hasAny(name + '\n' + body, words) || !hasAll([name, body, t.level, t.subject].join('\n'), words)) return;
        var score = hasAll(name, words) ? 3 : hasAny(name, words) ? 2 : 1;
        hits.push({ t: t, s: s, score: score, text: snippet(body, words) });
      });
    });
    return hits.sort(function (x, y) { return y.score - x.score; });
  }

  function hitHtml(hit, words) {
    var s = hit.s, t = hit.t;
    var open = 'data-open="' + esc(t.id) + '"' + (s.page ? ' data-title="' + esc(s.page) + '"' : ' data-num="' + esc(s.num) + '" data-code="'+esc(s.code||'')+'"');
    var chips = '';
    if (!s.page) {
      (s.phases||[]).forEach(function (text, p) {
        if (hasAny(text, words)) chips += '<button class="chip" ' + open + ' data-at="' + p + '">In Phase ' + (p + 1) + ' →</button>';
      });
      String(s.sheets||'').split(/[;\n]/).forEach(function (name) {
        name = name.trim();
        if (/^(Practice Worksheet|Template)\s+\d+/i.test(name)) {
          chips += '<button class="chip" ' + open + ' data-ws="' + esc(name) + '">▤ ' + esc(name) + '</button>';
        }
      });
    }
    return '<div class="hit"><div class="hit-top"><div><span class="pill">' + esc(t.subject || 'Gamified') + ' · ' + esc(t.level) + '</span>' +
      '<h3>' + mark(s.page || 'Skill ' + s.num + ': ' + s.name, words) + '</h3></div>' +
      '<button class="btn" ' + open + '>' + (s.page ? 'Open' : 'Open skill') + ' →</button></div>' +
      (hit.text ? '<p>' + mark(hit.text, words) + '</p>' : '') +
      (chips ? '<div class="chips">' + chips + '</div>' : '') + '</div>';
  }

  function showResults() {
    if (!state.query.trim()) { $('results').innerHTML = ''; return; }
    var words = queryWords();
    var kits = allToolkits().filter(matches);
    var hits = findSkills(words);
    var html = '';
    if (kits.length) html += '<h3 class="section-title group-title">Toolkits</h3><div class="grid">' + kits.map(card).join('') + '</div>';
    if (hits.length) {
      html += '<h3 class="section-title group-title">Found inside toolkits (' + hits.length + ')</h3>' +
        hits.slice(0, 40).map(function (x) { return hitHtml(x, words); }).join('');
      if (hits.length > 40) html += '<div class="empty">Showing the first 40. Add another word, like a grade, to narrow it down.</div>';
    }
    if (!INDEX) html += '<div class="empty">Still loading search inside toolkits…</div>';
    else if (INDEX.ready < INDEX.total || INDEX.failed) html += '<div class="empty">Search inside toolkits is ready for ' + INDEX.ready + ' of ' + INDEX.total + ' toolkits.' + (INDEX.loading ? ' Still indexing…' : ' Some toolkits could not be indexed. <button class="btn light" data-act="retry-index">Retry search index</button>') + '</div>';
    else if (!html) html = '<div class="empty">Nothing matches that search. Try a shorter word.</div>';
    $('results').innerHTML = html;
  }

  // Open a search result: the skill, a phase, or one of its worksheets
  function openResult(d) {
    var query = state.query;
    var t = allToolkits().filter(function (x) { return x.id === d.open; })[0];
    if(t)openToolkit(t, { query: query, num: d.num, code:d.code, at: d.at, ws: d.ws, title: d.title });
  }

  function sheetIndex(kit, name) {
    var m = String(name).match(/^(Practice Worksheet|Template)\s+(\d+)/i);
    if (!m) return -1;
    var wanted = new RegExp('^' + m[1] + '\\s+' + m[2] + '(\\D|$)', 'i');
    for (var i = 0; i < kit.sheets.length; i++) if (wanted.test(kit.sheets[i].title)) return i;
    return -1;
  }

  function goToTarget(kit) {
    var want = state.target;
    if (!want) return;
    state.target = null;
    var skill = -1;
    kit.skills.forEach(function (s, i) { if (s.num === want.num && (!want.code||s.code===want.code) && skill===-1) skill = i; });
    var sheet = want.ws ? sheetIndex(kit, want.ws) : -1;
    if (sheet > -1) {
      state.tab = 'sheets';
      state.item = sheet;
    } else if (skill > -1) {
      state.skill = skill;
      var at=Number(want.at);state.phase=want.at!==undefined&&Number.isInteger(at)&&at>=0&&at<kit.skills[skill].phaseNames.length?at:null;
    } else if (want.title) {
      var title = /tutor toolkit$/i.test(want.title) ? 'Introduction' : want.title;
      kit.pages.forEach(function (s, i) { if (s.title === title) state.item = i; });
      if (state.item === null && kit.support.some(function (s) { return s.title === title; })) state.tab = 'support';
      if (state.item === null && kit.planning.some(function (s) { return s.title === title; })) state.tab = 'planning';
      if(state.item===null){var i=kit.sheets.findIndex(s=>s.title===title);if(i>=0){state.item=i;state.tab='sheets';}}
    }
  }

  function card(t) {
    var name = t.level === 'All' ? t.title.replace(/ Skills and Benchmarks.*$/i, '') : t.level;
    return '<button class="card" data-doc="' + esc(t.id || t.url) + '">' +
      '<span class="pill">' + esc(t.subject || 'Gamified') + '</span>' +
      '<h3>' + esc(name) + '</h3><p>' + esc(t.title) + '</p>' +
      '<span class="open">Open toolkit →</span></button>';
  }

  function renderList(menu) {
    if (!menu) return go('Overview');
    heading('Toolkits', menu.name);
    $('view').innerHTML = '<div class="grid">' + menu.list.map(card).join('') + '</div>';
  }

  /* ---------- one toolkit ---------- */

  async function openToolkit(t, target) {
    if(!t||!DATA||!validId(t.id)||!allToolkits().some(x=>x.id===t.id))return;
    const generation=++navigationGeneration;
    if(detailAbort)detailAbort.abort();detailAbort=new AbortController();
    state.doc=t;state.target=target||null;state.search=target?target.query:null;
    state.item=null;state.tab='skills';state.phase=null;state.from=null;state.skill=null;state.fromPhase=null;
    delete LOADED[t.id]; // reopening consults revision-aware backend rather than stale browser cache
    render();win.scrollTo(0,0);
    try {
      const data=await api('/'+encodeURIComponent(t.id),detailAbort.signal);
      if(generation!==navigationGeneration||state.doc!==t)return;
      if(!Array.isArray(data.sections))throw new Error('Invalid toolkit');
      LOADED[t.id]=organize(data);
      goToTarget(LOADED[t.id]);render();
    }catch(err){
      if(generation!==navigationGeneration||state.doc!==t)return;
      $('content').innerHTML='<div class="box empty">'+esc(safeMessage(err))+' <button class="btn light" data-act="retry-detail">Retry</button></div>';
    }
  }

  function skillTable(b) {
    return b.type === 'table' && b.rows.length > 2 && /^\s*Skill\s+\d+/i.test(cellText(b.rows[0][0]));
  }
  function cellText(c) {
    function text(b){return b.type==='table'?(b.rows||[]).flatMap(r=>r.map(cellText)).join(' '):plain(b.runs);}
    return c ? (c.blocks||[]).map(text).join('\n').trim() : '';
  }
  function lines(c) {
    var out = [];
    (c ? c.blocks : []).forEach(function (b) {
      var line = [];
      (b.runs || []).forEach(function (r) {
        String(r.text || '').split(/\r\n|\n|\r|\u000b/).forEach(function (piece, i) {
          if (i) { out.push(line); line = []; }
          line.push({...r,text:piece});
        });
      });
      out.push(line);
    });
    return out.filter(function (l) { return plain(l).trim()||l.some(r=>r.img); });
  }

  function readSkill(b, group) {
    var head = cellText(b.rows[0][0]).split('|');
    var m = head[0].trim().match(/^Skill\s+(\d+)\s*:?\s*(.*)$/i) || [null, '', head[0]];
    var skill = { num: m[1], name: m[2], code: (head[1] || '').trim(), group: group, about: null, phaseNames: [], rows: [], shared: [] };
    b.rows.slice(1).forEach(function (row) {
      var label = cellText(row[0]);
      var rest = row.slice(1);
      var filled = rest.filter(cellText);
      if (!label) skill.phaseNames = filled.map(cellText);
      else if (/^about/i.test(label)) skill.about = filled[0];
      else if (/support|worksheet|resource/i.test(label) || rest.length === 1) skill.shared.push({ label: label, cell: filled[0] });
      else skill.rows.push({ label: label, cells: rest });
    });
    return skill;
  }

  // Sorts a toolkit's sections into skills, reading pages and worksheets
  function organize(data) {
    var kit = { images: data.images||{}, warnings:data.warnings||[], skills: [], support: [], planning: [], sheets: [], pages: [] };
    var printable = false, group = '';
    data.sections.forEach(function (s) {
      var title = s.title;
      if (/^printable worksheets/i.test(title)) printable = true;
      var tables = s.blocks.filter(skillTable);
      if (tables.length) {
        group = title.replace(/\s*Skills$/i, '');
        tables.forEach(function (t) { kit.skills.push(readSkill(t, group)); });
        var remaining=s.blocks.filter(b=>!skillTable(b));if(remaining.length)kit.support.push({...s,blocks:remaining});
        return;
      }
      if (!s.blocks.length) return;
      if (printable) {
        var name = title.replace(/\s*[—–-]\s*page \d+$/i, '');
        var last = kit.sheets[kit.sheets.length - 1];
        if (last && last.title === name) last.blocks = last.blocks.concat(s.blocks);
        else kit.sheets.push({ title: name, blocks: s.blocks });
      }
      else if (/skill index/i.test(title)) return;
      else if (/planning guide/i.test(title)) kit.planning.push(s);
      else if (/about this|note on phases/i.test(title)) kit.support.push(s);
      else if (/how to use|session tips/i.test(title)) kit.support.push(s);
      else if (/support|resource|material|activit/i.test(title)) kit.support.push(s);
      else kit.pages.push(/tutor toolkit$/i.test(title) ? { title: 'Introduction', blocks: s.blocks } : s);
    });
    return kit;
  }

  function tabsFor(kit) {
    var tabs = [];
    if (kit.skills.length) tabs.push(['skills', 'Skill Index']);
    else if (kit.pages.length) tabs.push(['skills', 'Contents']);
    if (kit.support.length) tabs.push(['support', 'Supports & Resources']);
    if (kit.sheets.length) tabs.push(['sheets', 'Worksheets']);
    if (kit.planning.length) tabs.push(['planning', 'Planning Guide (optional)']);
    return tabs;
  }

  function renderToolkit() {
    var t = state.doc;
    var kit = LOADED[t.id];
    heading((t.subject || 'Gamified Learning') + ' · ' + t.level, t.title);
    var pdf = demo ? '<span class="sample-note">Sample document</span>' : '<a class="btn light" target="_blank" rel="noopener noreferrer" href="https://docs.google.com/document/d/' + esc(t.id) + '/edit">Open original</a> <a class="btn" target="_blank" rel="noopener noreferrer" href="https://docs.google.com/document/d/' + esc(t.id) + '/export?format=pdf">Download PDF</a>';
    var backLabel = state.item !== null && state.from !== null ? '← Back to skill' : state.search ? '← Back to search' :
      state.skill !== null ? '← Skill Index' : state.item !== null ? '← Back to list' : '← All toolkits';
    var top = '<div class="viewer-bar"><button class="btn light" data-act="back">' + backLabel + '</button><span class="spacer"></span>' +
      (state.item !== null && state.tab === 'sheets' ? '<button class="btn light" data-act="print">Print</button>' : '') + pdf + '</div>';

    if (!kit) {
      $('view').innerHTML = top + '<div id="content"><div class="box empty">Opening toolkit… the first time can take up to a minute.</div></div>';
      return;
    }
    var tabs = tabsFor(kit);
    if (tabs.length && !tabs.some(function (x) { return x[0] === state.tab; })) state.tab = tabs[0][0];
    var tabHtml = '<div class="tabs toolkit-tabs">' + tabs.map(function (x) {
      return '<button class="tab' + (x[0] === state.tab ? ' active' : '') + '" data-tab="' + x[0] + '" aria-pressed="' + (x[0] === state.tab) + '">' + x[1] + '</button>';
    }).join('') + '</div>';

    var body;
    if (state.skill !== null && kit.skills[state.skill]) body = skillPage(kit, state.skill);
    else if (state.tab === 'skills') body = kit.skills.length ? skillIndex(kit) : contents(kit, kit.pages);
    else if (state.tab === 'sheets') body = state.item !== null ? contents(kit, kit.sheets) : worksheetList(kit);
    else {
      var list = state.tab === 'support' ? kit.support : kit.planning;
      body = list.map(function (s) { return box(s.title, s.blocks, kit.images); }).join('');
    }
    var warning = kit.warnings.includes('INLINE_IMAGE_UNAVAILABLE') ? '<p class="tk-notice" role="status">Some source illustrations are unavailable in this viewer. Use Open original or Download PDF to verify the affected pages.</p>' : '';
    $('view').innerHTML = top + warning + (state.skill === null ? tabHtml : '') + '<div id="content" class="tk-doc">' + body + '</div>';
    attachImageFallbacks($('view'));
  }

  function skillIndex(kit) {
    var groups = [];
    kit.skills.forEach(function (s, i) {
      var g = groups[groups.length - 1];
      if (!g || g.name !== s.group) groups.push(g = { name: s.group, html: '' });
      g.count = (g.count || 0) + 1;
      g.html += '<button class="skill" data-skill="' + i + '"><span class="num">' + esc(s.num) + '</span><span><b>' +
        esc(s.name) + '</b><small>' + esc(s.code) + '</small></span></button>';
    });
    return groups.map(function (g) {
      return '<h3 class="section-title">' + esc(g.name) + '</h3><div class="skill-list two" style="--rows:' + Math.ceil(g.count / 2) + '">' + g.html + '</div>';
    }).join('');
  }

  // A list of pages (worksheets, or games), then one page at a time
  function contents(kit, list) {
    if (state.item !== null && list[state.item]) {
      var s = list[state.item];
      return '<div class="sheet"><h2>' + esc(s.title) + '</h2>' + blocksHtml(s.blocks, kit.images, true) + '</div>';
    }
    if (!list.length) return '<div class="box empty">Nothing to show here. Use Download PDF to see the document.</div>';
    return '<div class="skill-list">' + list.map(function (s, i) {
      return '<button class="skill" data-item="' + i + '"><span><b>' + esc(s.title) + '</b></span></button>';
    }).join('') + '</div>';
  }

  // Worksheets tab: instructions on top, then worksheets, then trackers and planners
  function worksheetList(kit) {
    var intro = '', note = '', sheets = '', tools = '';
    kit.sheets.forEach(function (s, i) {
      var chip = '<button class="skill" data-item="' + i + '"><span><b>' + esc(s.title) + '</b></span></button>';
      if (/^printable worksheets$/i.test(s.title)) {
        intro = '<div class="box">' + boxBody(s.blocks, kit.images) + '</div>' + intro;
      } else if (/how to use|worksheet guide/i.test(s.title)) {
        intro += '<details class="box"><summary>' + esc(s.title) + '</summary><div class="inside">' + boxBody(s.blocks, kit.images) + '</div></details>';
      } else if (/^practice worksheets and templates/i.test(s.title)) {
        note = boxBody(s.blocks, kit.images);
      } else if (/progress tracker|phase checklist|my schedule|monthly plan|session plan|6-month plan|visual schedule|first.?then/i.test(s.title)) {
        tools += chip;
      } else {
        sheets += chip;
      }
    });
    var html = intro;
    if (sheets) html += '<h3 class="section-title group-title">Practice Worksheets and Templates</h3>' +
      (note ? '<div class="box">' + note + '</div>' : '') + '<div class="skill-list">' + sheets + '</div>';
    if (tools) html += '<h3 class="section-title group-title">Trackers, Planners &amp; Visual Aids</h3><div class="skill-list">' + tools + '</div>';
    return html;
  }

  // "Practice Worksheet 1; Template 1: Sound Boxes" becomes buttons
  function sheetLinks(kit, cell) {
    return cellText(cell).split(/[;\n]/).map(function (name) {
      name = name.trim();
      var index = sheetIndex(kit, name);
      if (index < 0) return name ? '<span class="chip">' + esc(name) + '</span>' : '';
      return '<button class="chip" data-sheet="' + index + '">' + esc(name) + ' →</button>';
    }).join('');
  }

  function card2(title, inner) {
    return box(title, []).replace('</section>', inner + '</section>');
  }

  function skillPage(kit, i) {
    var s = kit.skills[i];
    var p = state.phase;
    var chosen = Number.isInteger(p) && p >= 0 && p < s.phaseNames.length;
    var html = '<div class="box"><h2><span class="num">' + esc(s.num) + '</span>' + esc(s.name) + '</h2>' +
      (s.about ? blocksHtml(s.about.blocks, kit.images) : '') + '<small style="color:var(--muted)">' + esc(s.code) + '</small></div>';
    if (!chosen) {
      html += '<div class="ask"><h3>Which phase is your student at right now?</h3>' +
        '<p>Click on each phase to check where your student currently is.</p></div>';
    }
    html += '<div class="phases' + (chosen ? '' : ' big') + '">' + s.phaseNames.map(function (n, k) {
      return '<button class="phase' + (k === p ? ' active' : '') + '" data-phase="' + k + '" aria-pressed="' + (k === p) + '">' + esc(n) +
        (chosen ? '' : '<small>View this phase →</small>') + '</button>';
    }).join('') + '</div>';

    if (chosen) {
      var goal = '', left = '', right = '';
      s.rows.forEach(function (row) {
        var cell = row.cells[p];
        if (!cellText(cell)) return;
        if (/benchmark/i.test(row.label)) {
          goal += '<div class="goal"><small>' + esc(row.label) + '</small>' + esc(cellText(cell)) + '</div>';
        } else if (/skills to teach/i.test(row.label)) {
          left += card2(row.label, lines(cell).map(function (l) {
            return '<label class="check"><input type="checkbox"><span>' + esc(plain(l).replace(/^\s*☐\s*/, '')) + '</span></label>';
          }).join(''));
        } else {
          right += card2(row.label, '<div class="stack">' + lines(cell).map(function (l) {
            return '<div class="tile">' + rich(l, kit.images) + '</div>';
          }).join('') + '</div>');
        }
      });
      s.shared.forEach(function (row) {
        if (!row.cell) return;
        if (/worksheet/i.test(row.label)) left += card2(row.label, '<div class="chips">' + sheetLinks(kit, row.cell) + '</div>');
        else if (/resource/i.test(row.label)) right += card2(row.label, blocksHtml(row.cell.blocks, kit.images));
        else left += card2(row.label, blocksHtml(row.cell.blocks, kit.images));
      });
      html += goal + '<div class="split"><div>' + left + '</div><div>' + right + '</div></div>';
    }

    html += '<div class="viewer-bar" style="margin-top:14px">' +
      (i > 0 ? '<button class="btn light" data-skill="' + (i - 1) + '">← Previous skill</button>' : '') + '<span class="spacer"></span>' +
      (i < kit.skills.length - 1 ? '<button class="btn" data-skill="' + (i + 1) + '">Next skill →</button>' : '') + '</div>';
    return html;
  }

  function back() {
    if (state.search && !(state.item !== null && state.from !== null)) {
      var query = state.search;
      go('Overview');
      state.query = query;
      render();
      return;
    }
    if (state.skill !== null) state.skill = null;
    else if (state.item !== null) {
      state.item = null;
      if (state.from !== null) { state.skill = state.from; state.phase=state.fromPhase;state.tab = 'skills'; state.from = null;state.fromPhase=null; }
    }
    else {state.doc=null;navigationGeneration++;if(detailAbort)detailAbort.abort();}
    render();
  }

  doc.addEventListener('click', function (e) {
    var el = e.target.closest('[data-open],[data-page],[data-doc],[data-tab],[data-skill],[data-phase],[data-item],[data-sheet],[data-act]');
    if (!el) return;
    var d = el.dataset;
    if(d.act==='refresh')return load(true);
    if(d.act==='retry-index')return loadIndex();
    if(d.act==='retry-detail')return openToolkit(state.doc,state.target);
    if(!DATA)return;
    if (d.open) return openResult(d);
    if (d.page) return go(d.page);
    if (d.doc) return openToolkit(allToolkits().filter(function (t) { return (t.id || t.url) === d.doc; })[0]);
    if (d.act === 'print') return win.print();
    if (d.act === 'back') return back();
    const kit=state.doc&&LOADED[state.doc.id];if(!kit)return;
    if (d.tab&&tabsFor(kit).some(x=>x[0]===d.tab)) { state.tab = d.tab; state.item = null; state.from = null; state.search = null;state.skill=null;state.phase=null; }
    if (d.skill !== undefined&&kit.skills[Number(d.skill)]) { state.skill = Number(d.skill); state.phase = null; }
    if (d.phase !== undefined&&kit.skills[state.skill]&&Number.isInteger(Number(d.phase))&&Number(d.phase)>=0&&Number(d.phase)<kit.skills[state.skill].phaseNames.length)state.phase=Number(d.phase);
    if (d.item !== undefined) { state.item = Number(d.item); state.from = null; }
    if (d.sheet !== undefined&&kit.sheets[Number(d.sheet)]) { state.from = state.skill;state.fromPhase=state.phase; state.skill = null; state.tab = 'sheets'; state.item = Number(d.sheet); }
    render();
    if (d.phase === undefined) win.scrollTo(0, 0);
  });

  const ready=autoStart?load(false):Promise.resolve();
  return {ready,load,loadIndex,openToolkit,go,back,render,menus,organize,findSkills,queryWords,mark,showResults,goToTarget,sheetIndex,skillPage,tabsFor,get indexReady(){return indexTask},get state(){return state},get data(){return DATA},get index(){return INDEX},get loaded(){return LOADED}};

}
if(typeof document!=='undefined'&&document.getElementById('view'))createToolkitApp();
