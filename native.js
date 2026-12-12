// Behaviour of the Android app and the installed web app. Does nothing in a normal browser tab or the desktop app.
const C = window.Capacitor, native = !!(C && C.isNativePlatform && C.isNativePlatform());
const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const $ = id => document.getElementById(id);

// Small message at the bottom of the screen ("Press back again to exit")
let toastT = 0;
function toast(t) {
  let el = $('exittoast');
  if (!el) {
    el = document.createElement('div'); el.id = 'exittoast';
    el.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:rgba(20,35,31,.92);color:#fff;padding:10px 18px;border-radius:20px;font:600 .9rem system-ui,sans-serif;z-index:99999;pointer-events:none;transition:opacity .2s';
    document.body.append(el);
  }
  el.textContent = t; el.style.opacity = '1';
  clearTimeout(toastT); toastT = setTimeout(() => { el.style.opacity = '0'; }, 2000);
}

// Close the top sheet, leave a chat or clear a selection. Returns true when it did something.
function closeSomething() {
  const ov = [...document.querySelectorAll('.ov:not([hidden])')].pop();
  if (ov) { ov.hidden = true; return true; }
  if (document.body.classList.contains('selecting') && $('selx')) { $('selx').click(); return true; }
  if ($('dm') && !$('dm').hidden && $('dmback')) { $('dmback').click(); return true; }
  return false;
}

let lastBack = 0;
const twice = () => { const now = Date.now(), again = now - lastBack < 2000; lastBack = now; return again; };

if (native) {
  document.documentElement.classList.add('native');
  const A = C.Plugins && C.Plugins.App;
  if (A && A.addListener) {
    A.addListener('backButton', () => {
      if (closeSomething()) return;
      // nothing left to close: ask for a second press before leaving
      if (twice()) { if (A.exitApp) A.exitApp(); else if (A.minimizeApp) A.minimizeApp(); }
      else toast('Press back again to exit');
    });
  }
} else if (standalone) {
  // installed web app: keep one extra history entry so the phone's back button reaches us first
  history.pushState({sg: 1}, '');
  window.addEventListener('popstate', () => {
    if (closeSomething()) { history.pushState({sg: 1}, ''); return; }
    if (twice()) { history.back(); return; }   // second press: let the app close
    history.pushState({sg: 1}, '');
    toast('Press back again to exit');
  });
}
if (window.sgDesktop) document.documentElement.classList.add('desktop');

// Update banner (downloaded apps only). The build writes build.json; the website has none, so nothing happens there.
async function checkUpdate() {
  try {
    const r = await fetch('build.json', {cache: 'no-store'}); if (!r.ok) return;
    const mine = +(await r.json()).build; if (!mine) return;
    const {GITHUB_REPO: repo} = await import('./firebase-config.js');
    const res = await fetch('https://api.github.com/repos/' + repo + '/releases/latest'); if (!res.ok) return;
    const latest = +String((await res.json()).tag_name || '').replace('build-', '');
    let skipped = 0; try { skipped = +localStorage.getItem('sg-skip-build') || 0; } catch (e) {}
    if (!(latest > mine) || latest <= skipped || $('updbar')) return;
    const file = native ? 'StudyGroups.apk' : /windows/i.test(navigator.userAgent) ? 'StudyGroups-Setup.exe' : 'StudyGroups.AppImage';
    const bar = document.createElement('div'); bar.id = 'updbar';
    bar.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:9999;display:flex;gap:12px;align-items:center;background:#075e54;color:#fff;padding:12px 14px;border-radius:12px;font:600 .95rem system-ui,sans-serif';
    bar.innerHTML = '<span style="flex:1">Update available</span><a target="_blank" rel="noopener" style="color:#fff">Download</a><button type="button" style="background:none;border:0;padding:4px;color:#fff;font:inherit;width:auto">Later</button>';
    bar.querySelector('a').href = 'https://github.com/' + repo + '/releases/latest/download/' + file;
    bar.querySelector('button').onclick = () => { try { localStorage.setItem('sg-skip-build', latest); } catch (e) {} bar.remove(); };
    document.body.append(bar);
  } catch (e) { console.log('update check', e.message); }
}
if (native || window.sgDesktop) {
  checkUpdate();
  let last = Date.now();   // the app stays open for days, so look again when it comes back (at most every 6 hours)
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 216e5) { last = Date.now(); checkUpdate(); } });
}
