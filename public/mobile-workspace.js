/* Rehome existing controls on compact screens, retaining handlers, state and desktop order. */
(()=>{
 const q=s=>document.querySelector(s), el=id=>document.getElementById(id);
 const media=matchMedia('(max-width:760px), (pointer:coarse) and (max-height:540px)');
 const reader=!!el('readerViewport'), toolbar=q('.toolbar'), ribbon=q('.ribbon-layout'), actions=q('.topbar .actions');
 if(!toolbar||!ribbon||!actions)return;
 const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n};
 const button=(cls,text,label)=>{const n=node('button',cls,text);n.type='button';if(label)n.setAttribute('aria-label',label);return n};
 const more=button('btn mobile-more','⋯','More workspace actions');
 const bottom=button('mobile-bottom-more',null,'Tools and settings');
 const glyph=node('span','mobile-glyph','⋯');glyph.setAttribute('aria-hidden','true');bottom.append(glyph,node('span','','Tools'));
 const scrim=button('mobile-scrim','','Close tools and settings');scrim.tabIndex=-1;scrim.hidden=true;
 const sheet=node('section','mobile-sheet');sheet.id='mobileWorkspaceSheet';sheet.hidden=true;sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-labelledby','mobileSheetTitle');
 const head=node('div','mobile-sheet-head'), title=node('strong','','Tools & settings'), close=button('btn','Done','Done — close tools and settings');title.id='mobileSheetTitle';head.append(title,close);sheet.append(head);
 const group=label=>{const h=node('h3','',label),g=node('div','mobile-sheet-group');sheet.append(h,g);return g};
 const work=group('Workspace'), teach=group('Teaching tools'), ink=group('Annotation settings'), view=group('View'), edits=group('Editing');
 const toggle=button('btn','Hide annotation toolbar');toggle.onclick=()=>{el('toggleRibbon').click();toggle.textContent=ribbon.classList.contains('collapsed')?'Show annotation toolbar':'Hide annotation toolbar';hide()};view.append(toggle);
 document.body.append(scrim,sheet);actions.append(more);ribbon.append(bottom);
 const moved=[], labels=[];let opener=null, parentHeader=null, parentMore=null, parentTitle=null, autoPresent=false, pageTimer=null;
 const readerRow=reader?q('.reader-canvas-row'):null;
 const badge=reader?node('div','mobile-page-toast'):null;
 if(badge){badge.setAttribute('role','status');badge.setAttribute('aria-live','polite');readerRow.append(badge)}
 const docInfo=reader?node('div','mobile-doc-info'):null;
 if(docInfo)work.before(docInfo);
 const pingPage=()=>{if(!reader||!media.matches||el('paperShell').hidden)return;badge.textContent='Page '+el('pageNumber').value+' '+el('pageCount').textContent;badge.classList.add('visible');clearTimeout(pageTimer);pageTimer=setTimeout(()=>badge.classList.remove('visible'),1250)};
 const syncTitle=()=>{if(!reader)return;const t=el('documentTitle').textContent;const status=el('saveStatus').textContent;docInfo.textContent=t+' · '+status;if(parentTitle){parentTitle.textContent=t;parentTitle.title=t}};
 const parentOutside=e=>{if(parentMore?.contains(e.target))return;if(!sheet.hidden){e.preventDefault();e.stopPropagation();hide(false)}};
 const attachParent=()=>{try{if(window.parent===window)return;parentHeader=window.frameElement.closest('#readerView')?.querySelector('.workspace-return');if(!parentHeader)return;parentMore=parent.document.createElement('button');parentMore.type='button';parentMore.className='reader-header-more';parentMore.textContent='⋯';parentMore.setAttribute('aria-label','Document actions');parentTitle=parent.document.createElement('span');parentTitle.className='reader-header-title';parentHeader.append(parentTitle,parentMore);parentHeader.classList.add('compact-reader');document.body.classList.add('embedded-mobile-reader');parentMore.onclick=()=>show(more);parentHeader.addEventListener('click',parentOutside,true);syncTitle()}catch{}};
 const detachParent=()=>{if(parentHeader){parentHeader.removeEventListener('click',parentOutside,true);parentHeader.classList.remove('compact-reader');parentMore?.remove();parentTitle?.remove()}parentHeader=parentMore=parentTitle=null;document.body.classList.remove('embedded-mobile-reader')};
 const enablePresent=()=>{if(reader&&media.matches&&!autoPresent&&!el('present').disabled){autoPresent=!document.body.classList.contains('presenting');if(autoPresent)el('present').click()}};
 if(reader){new MutationObserver(()=>{syncTitle()}).observe(el('documentTitle'),{childList:true,subtree:true,characterData:true});new MutationObserver(syncTitle).observe(el('saveStatus'),{childList:true,subtree:true,characterData:true});new MutationObserver(()=>{pingPage();enablePresent()}).observe(el('pdfPage'),{attributes:true,attributeFilter:['src']});new MutationObserver(enablePresent).observe(el('present'),{attributes:true,attributeFilter:['disabled']});}

 const move=(n,to)=>{if(!n)return;const anchor=document.createComment('mobile-control');n.before(anchor);moved.push([n,anchor]);to.append(n)};
 const moveId=(id,to)=>move(el(id),to);
 const hide=(restore=true)=>{sheet.hidden=true;scrim.hidden=true;for(const b of [more,bottom])b.setAttribute('aria-expanded','false');if(restore&&opener?.isConnected&&media.matches)(opener.getClientRects().length?opener:bottom).focus();opener=null};
 const show=b=>{if(!media.matches)return;if(!sheet.hidden){hide();return}opener=b;sheet.hidden=false;scrim.hidden=false;sheet.scrollTop=0;for(const t of [more,bottom])t.setAttribute('aria-expanded','true');toggle.textContent=ribbon.classList.contains('collapsed')?'Show annotation toolbar':'Hide annotation toolbar';close.focus()};
 for(const b of [more,bottom]){b.setAttribute('aria-controls',sheet.id);b.setAttribute('aria-expanded','false');b.onclick=()=>show(b)}
 close.onclick=()=>hide();scrim.onclick=()=>hide();
 document.addEventListener('pointerdown',e=>{if(!media.matches)return;if(!sheet.hidden&&!sheet.contains(e.target)&&!more.contains(e.target)&&!bottom.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();hide(false);return}if(reader&&!el('thumbPanel').hidden&&!el('thumbPanel').contains(e.target)&&!el('thumbToggle').contains(e.target)){e.preventDefault();e.stopImmediatePropagation();el('thumbClose').click()}},true);
 sheet.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();hide();return}if(e.key==='Tab'){const items=[...sheet.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled)')].filter(x=>x.getClientRects().length);if(!items.length)return;const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}});
 const dismissIds=new Set(['import','openPdf','save','exportJson','exportPng','exportPdf','presentNote','presentText','presentTimer','presentPhoto','whiteboardToggle','clearWorkspace','eraseAll','readerOriginal','thumbToggle']);
 sheet.addEventListener('click',e=>{const b=e.target.closest('button,a');if(b&&(dismissIds.has(b.id)||b.dataset.tool==='spotlight'))hide(false)});
 const sync=()=>{
  if(media.matches&&!document.body.classList.contains('mobile-workspace')){
   document.body.classList.add('mobile-workspace');
   for(const id of ['import','openPdf','save'])moveId(id,work);move(q('.export-wrap'),work);if(reader)moveId('readerOriginal',work);
   move(q('.presentation-tools'),teach);moveId('whiteboardToggle',teach);
   move(toolbar.querySelector('[data-tool="spotlight"]'),teach);
   for(const n of toolbar.querySelectorAll('.swatch,.sliders'))move(n,ink);
   if(reader){document.body.classList.add('mobile-reader');move(q('.reader-nav .navgroup:nth-child(2)'),view);move(q('.reader-nav .navgroup:first-child'),view);moveId('readerPrev',readerRow);moveId('readerNext',readerRow);attachParent();syncTitle();enablePresent();pingPage()}else {move(q('.mobile-zoom'),view);moveId('grid',view)}
   for(const id of ['undo','redo','clearWorkspace','eraseAll'])moveId(id,edits);
   moveId('presentExitSlot',actions);
   for(const b of toolbar.querySelectorAll('[data-tool]')){const original=b.textContent;labels.push([b,original]);const [symbol,...parts]=original.trim().split(/\s+/);const g=node('span','mobile-glyph',symbol);g.setAttribute('aria-hidden','true');b.replaceChildren(g,node('span','',parts.join(' ')));}
  }else if(!media.matches&&document.body.classList.contains('mobile-workspace')){
   hide(false);if(reader){detachParent();document.body.classList.remove('mobile-reader');badge.classList.remove('visible');clearTimeout(pageTimer);if(autoPresent&&document.body.classList.contains('presenting'))el('exitPresent').click();autoPresent=false}for(const [n,a] of moved.splice(0))a.replaceWith(n);for(const [b,t] of labels.splice(0))b.textContent=t;document.body.classList.remove('mobile-workspace');
  }
 };
 media.addEventListener('change',sync);sync();
})();
