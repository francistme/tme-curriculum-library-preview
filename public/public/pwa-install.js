// Installable online-only PWA. No service worker or Cache Storage interception.
(()=>{
 const button=document.getElementById('installApp'), dialog=document.getElementById('installDialog');
 if(!button||!dialog)return;
 let promptEvent=null;
 const standalone=matchMedia('(display-mode: standalone)');
 const sync=()=>{button.hidden=standalone.matches||navigator.standalone===true};
 standalone.addEventListener('change',sync);sync();
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptEvent=e});
 window.addEventListener('appinstalled',()=>{promptEvent=null;button.hidden=true});
 button.addEventListener('click',async()=>{
  if(promptEvent){const event=promptEvent;promptEvent=null;try{await event.prompt();await event.userChoice;return}catch{}}
  if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
 });
})();
