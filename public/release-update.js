(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const valid = data => data && typeof data.build === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(data.build) &&
    typeof data.version === 'string' && data.version.length > 0 && data.version.length <= 80 &&
    Array.isArray(data.notes) && data.notes.length <= 15 &&
    data.notes.every(note => typeof note === 'string' && note.length <= 600);
  let current;
  try { current = JSON.parse(get('tmeRelease').textContent); } catch { return; }
  if (!valid(current)) return;
  const storageKey = 'tme.release.seen.v1';
  const read = () => { try { return localStorage.getItem(storageKey); } catch { return null; } };
  const write = () => { try { localStorage.setItem(storageKey, current.build); } catch {} };
  const prior = read();
  let applied = !!prior && prior !== current.build;
  write();
  let remote = null, dismissed = null, checking = false, lastCheck = 0;
  const banner = get('releaseBanner'), dialog = get('releaseDialog');
  get('releaseVersion').textContent = 'Version ' + current.version;
  get('releaseDialogVersion').textContent = 'Version ' + current.version;
  for (const note of current.notes) {
    const li = document.createElement('li'); li.textContent = note; get('releaseNotes').append(li);
  }
  function safe() {
    const hash = location.hash.slice(1);
    return (hash === '' || hash === 'home' || hash === 'library' || hash === 'assessments') &&
      get('readerView').hidden && get('studioView').hidden && !document.fullscreenElement;
  }
  function updateAvailable() { return remote && remote.build !== current.build && remote.build !== dismissed; }
  function render() {
    if (!safe()) {
      banner.hidden = true;
      if (dialog.open) dialog.close();
      return;
    }
    const slot = get('libraryView').hidden ? get('launcherReleaseSlot') : get('libraryReleaseSlot');
    if (banner.parentElement !== slot) slot.append(banner);
    const available = updateAvailable();
    banner.hidden = !available && !applied;
    if (banner.hidden) return;
    get('releaseHeadline').textContent = available ? 'An update is available' : 'TME Library is up to date';
    get('releaseDescription').textContent = available ? 'Version ' + remote.version + ' is ready. Update whenever you’re ready.' : 'You’re now using version ' + current.version + '.';
    get('releasePrimary').textContent = available ? 'Update now' : 'What’s new';
    get('releaseLater').textContent = available ? 'Later' : 'Dismiss';
  }
  function showNotes() { if (safe() && !dialog.open) dialog.showModal(); }
  get('releaseWhatsNew').addEventListener('click', showNotes);
  get('releasePrimary').addEventListener('click', () => {
    if (!safe()) return;
    if (!updateAvailable()) { applied = false; render(); showNotes(); return; }
    // Explicit user action only, after the workspace routing/leave checks have completed.
    // A versioned navigation avoids reusing an older cached entry page.
    const url = new URL(location.href);
    url.searchParams.set('tme-build', remote.build);
    location.replace(url.href);
  });
  get('releaseLater').addEventListener('click', () => {
    if (updateAvailable()) dismissed = remote.build;
    else applied = false;
    render();
  });
  // Remove an update navigation parameter only once the targeted release has loaded.
  const url = new URL(location.href);
  if (url.searchParams.get('tme-build') === current.build) {
    url.searchParams.delete('tme-build');
    history.replaceState(history.state, '', url.href);
  }
  async function check(force = false) {
    if (checking || document.visibilityState === 'hidden' || (!force && Date.now() - lastCheck < 15000)) return;
    checking = true; lastCheck = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('/release.json', {cache:'no-store', signal:controller.signal, credentials:'same-origin'});
      if (!response.ok) return;
      const data = await response.json();
      if (!valid(data)) return;
      remote = data;
      render();
    } catch { /* Offline or temporary errors must never block a lesson. */ }
    finally { clearTimeout(timeout); checking = false; }
  }
  function resumed() { render(); if (safe()) check(); }
  // Route handlers run first; also observe the settled visibility for rejected navigation.
  const observer = new MutationObserver(resumed);
  for (const id of ['launcher','libraryView','readerView','studioView']) observer.observe(get(id), {attributes:true,attributeFilter:['hidden']});
  window.addEventListener('hashchange', resumed);
  window.addEventListener('focus', () => check());
  window.addEventListener('pageshow', () => check());
  window.addEventListener('online', () => check(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  document.addEventListener('fullscreenchange', render);
  setInterval(() => check(), 180000);
  render(); check(true);
})();

