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
 const moved=[], labels=[];let opener=null, parentHeader=null, parentMore=null, parentTitle=null, parentPresent=null, autoPresent=false, pageTimer=null, activeLayout=null, fullTarget=null;
 const readerRow=reader?q('.reader-canvas-row'):null;
 const badge=reader?node('div','mobile-page-toast'):null;
 if(badge){badge.setAttribute('role','status');badge.setAttribute('aria-live','polite');readerRow.append(badge)}
 const docInfo=node('div','mobile-doc-info');
 if(docInfo)work.before(docInfo);
 const pingPage=()=>{if(!reader||el('paperShell').hidden)return;badge.textContent='Page '+el('pageNumber').value+' '+el('pageCount').textContent;badge.classList.add('visible');clearTimeout(pageTimer);pageTimer=setTimeout(()=>badge.classList.remove('visible'),1250)};
 const syncTitle=()=>{const t=reader?el('documentTitle').textContent:'Teaching Studio';const status=el('saveStatus').textContent;docInfo.textContent=t+' · '+status;if(parentTitle){const warn=el('saveStatus').classList.contains('status-warning');parentTitle.textContent=warn?t+' — '+status:t;parentTitle.title=t+' · '+status;parentTitle.classList.toggle('reader-header-warning',warn)}};
 const parentOutside=e=>{if(parentMore?.contains(e.target)||parentPresent?.contains(e.target))return;if(!sheet.hidden){e.preventDefault();e.stopPropagation();hide(false);return}if(fullTarget&&['readerBack','studioBack'].includes(e.target.closest('button')?.id))el('exitPresent').click()};
 const fullChanged=()=>{if(fullTarget&&fullTarget.ownerDocument.fullscreenElement!==fullTarget){fullTarget.ownerDocument.removeEventListener('fullscreenchange',fullChanged);fullTarget=null;if(document.body.classList.contains('presenting'))el('exitPresent').click()}};
 const leaveFull=()=>{if(!fullTarget)return;const doc=fullTarget.ownerDocument;doc.removeEventListener('fullscreenchange',fullChanged);const owned=doc.fullscreenElement===fullTarget;fullTarget=null;if(owned)doc.exitFullscreen?.().catch(()=>{})};
 const enterFull=target=>{if(!target?.requestFullscreen||target.ownerDocument.fullscreenElement)return;fullTarget=target;target.ownerDocument.addEventListener('fullscreenchange',fullChanged);target.requestFullscreen().catch(()=>{if(fullTarget===target){target.ownerDocument.removeEventListener('fullscreenchange',fullChanged);fullTarget=null}})};
 const syncPresent=()=>{const on=document.body.classList.contains('presenting');if(!on)leaveFull();if(!parentPresent)return;parentPresent.textContent=on?'Exit presentation':'Present';parentPresent.disabled=el('present').disabled&&!on;parentPresent.setAttribute('aria-pressed',String(on))};
 const attachParent=()=>{try{if(window.parent===window)return;parentHeader=window.frameElement.closest(reader?'#readerView':'#studioView')?.querySelector('.workspace-return');if(!parentHeader)return;parentMore=parent.document.createElement('button');parentMore.type='button';parentMore.className='reader-header-more';parentMore.textContent='⋯';parentMore.setAttribute('aria-label','Document actions');parentTitle=parent.document.createElement('span');parentTitle.className='reader-header-title';parentHeader.append(parentTitle);if(!media.matches){parentPresent=parent.document.createElement('button');parentPresent.type='button';parentPresent.className='reader-header-present';parentHeader.append(parentPresent);parentPresent.onclick=()=>{hide(false);if(document.body.classList.contains('presenting'))el('exitPresent').click();else {el('present').click();enterFull(parentHeader.closest('.studio-view'))}syncPresent()};syncPresent()}parentHeader.append(parentMore);parentHeader.classList.add('compact-reader');document.body.classList.add('embedded-mobile-reader');parentMore.onclick=()=>show(more);parentHeader.addEventListener('click',parentOutside,true);syncTitle()}catch{}};
 const detachParent=()=>{leaveFull();if(parentHeader){parentHeader.removeEventListener('click',parentOutside,true);parentHeader.classList.remove('compact-reader');parentMore?.remove();parentTitle?.remove();parentPresent?.remove()}parentHeader=parentMore=parentTitle=parentPresent=null;document.body.classList.remove('embedded-mobile-reader')};
 el('present').addEventListener('click',e=>{if(e.isTrusted&&!media.matches&&!parentPresent)enterFull(document.documentElement)});
 new MutationObserver(syncPresent).observe(document.body,{attributes:true,attributeFilter:['class']});
 new MutationObserver(syncPresent).observe(el('present'),{attributes:true,attributeFilter:['disabled']});
 if(!reader)new MutationObserver(syncTitle).observe(el('saveStatus'),{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
 const enablePresent=()=>{if(reader&&media.matches&&!autoPresent&&!el('present').disabled){autoPresent=!document.body.classList.contains('presenting');if(autoPresent)el('present').click()}};
 if(reader){new MutationObserver(()=>{syncTitle()}).observe(el('documentTitle'),{childList:true,subtree:true,characterData:true});new MutationObserver(syncTitle).observe(el('saveStatus'),{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});new MutationObserver(()=>{pingPage();enablePresent()}).observe(el('pdfPage'),{attributes:true,attributeFilter:['src']});new MutationObserver(enablePresent).observe(el('present'),{attributes:true,attributeFilter:['disabled']});}

 if(reader){
  const wheelHint=node('p','wheel-zoom-hint','Scroll to zoom · Select and drag to pan');
  wheelHint.style.cssText='margin:5px 0 0;font-size:11px;color:var(--muted);flex-basis:100%';
  view.append(wheelHint);
  const fine=matchMedia('(any-pointer: fine)');
  const syncHint=()=>{wheelHint.hidden=!fine.matches};fine.addEventListener('change',syncHint);syncHint();

 }
 const move=(n,to)=>{if(!n)return;const anchor=document.createComment('mobile-control');n.before(anchor);moved.push([n,anchor]);to.append(n)};
 const moveId=(id,to)=>move(el(id),to);
 const hide=(restore=true)=>{sheet.hidden=true;scrim.hidden=true;for(const b of [more,bottom])b.setAttribute('aria-expanded','false');if(restore&&opener?.isConnected)(opener.getClientRects().length?opener:bottom).focus();opener=null};
 const show=b=>{if(!sheet.hidden){hide();return}opener=b;sheet.hidden=false;scrim.hidden=false;sheet.scrollTop=0;for(const t of [more,bottom])t.setAttribute('aria-expanded','true');toggle.textContent=ribbon.classList.contains('collapsed')?'Show annotation toolbar':'Hide annotation toolbar';close.focus()};
 for(const b of [more,bottom]){b.setAttribute('aria-controls',sheet.id);b.setAttribute('aria-expanded','false');b.onclick=()=>show(b)}
 close.onclick=()=>hide();scrim.onclick=()=>hide();
 document.addEventListener('pointerdown',e=>{if(!sheet.hidden&&!sheet.contains(e.target)&&!more.contains(e.target)&&!bottom.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();hide(false);return}if(reader&&!el('thumbPanel').hidden&&!el('thumbPanel').contains(e.target)&&!el('thumbToggle').contains(e.target)){e.preventDefault();e.stopImmediatePropagation();el('thumbClose').click()}},true);
 sheet.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();hide();return}if(e.key==='Tab'){const items=[...sheet.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled)')].filter(x=>x.getClientRects().length);if(!items.length)return;const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}});
 const dismissIds=new Set(['import','openPdf','save','exportJson','exportPng','exportPdf','presentNote','presentText','presentTimer','presentPhoto','whiteboardToggle','clearWorkspace','eraseAll','readerOriginal','thumbToggle']);
 sheet.addEventListener('click',e=>{const b=e.target.closest('button,a');if(b&&(dismissIds.has(b.id)||b.dataset.tool==='spotlight'))hide(false)});
 const reset=()=>{
   hide(false);detachParent();if(reader){badge.classList.remove('visible');clearTimeout(pageTimer);if(autoPresent&&document.body.classList.contains('presenting'))el('exitPresent').click();autoPresent=false}
   for(const [n,a] of moved.splice(0).reverse())a.replaceWith(n);
   for(const [b,t] of labels.splice(0))b.textContent=t;
   document.body.classList.remove('mobile-workspace','mobile-reader','desktop-workspace','desktop-reader');
 };
 const sync=()=>{
  const compact=media.matches, layout=compact?'mobile':'desktop';
  if(activeLayout===layout)return;
  if(activeLayout)reset();
  activeLayout=layout;
  document.body.classList.add(compact?'mobile-workspace':'desktop-workspace');
  for(const id of ['import','openPdf','save'])moveId(id,work);move(q('.export-wrap'),work);if(reader)moveId('readerOriginal',work);
  move(q('.presentation-tools'),teach);moveId('whiteboardToggle',teach);
  move(toolbar.querySelector('[data-tool="spotlight"]'),teach);
  for(const n of toolbar.querySelectorAll('.swatch,.sliders'))move(n,ink);
  if(reader){document.body.classList.add(compact?'mobile-reader':'desktop-reader');move(q('.reader-nav .navgroup:nth-child(2)'),view);move(q('.reader-nav .navgroup:first-child'),view);moveId('readerPrev',readerRow);moveId('readerNext',readerRow);attachParent();syncTitle();if(compact)enablePresent();pingPage()}
  else {move(q('.mobile-zoom'),view);moveId('grid',view);if(!compact)attachParent();syncTitle()}
  for(const id of compact?['undo','redo','clearWorkspace','eraseAll']:['clearWorkspace','eraseAll'])moveId(id,edits);
  moveId('presentExitSlot',actions);
  for(const b of toolbar.querySelectorAll('[data-tool],#undo,#redo')){const original=b.textContent;labels.push([b,original]);const [symbol,...parts]=original.trim().split(/\s+/);const g=node('span','mobile-glyph',symbol);g.setAttribute('aria-hidden','true');b.replaceChildren(g,node('span','',parts.join(' ')));}
 };
 window.addEventListener('pagehide',detachParent);window.addEventListener('pageshow',()=>{if(!parentHeader&&(reader||!media.matches))attachParent()});media.addEventListener('change',sync);sync();
})();
