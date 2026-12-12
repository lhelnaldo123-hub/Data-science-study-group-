// Notifications that work in the browser, the Android app and the Windows / Linux app.
// A message that arrives while you are looking at it shows no notification.
const cap = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const LN = () => (cap() && window.Capacitor.Plugins) ? window.Capacitor.Plugins.LocalNotifications : null;
let seq = 1, chanMade = false;

export const describe = m => String(m.text || (m.stk ? '🙂 Sticker' : m.img ? '📷 Photo' : m.aud ? '🎤 Voice message' : m.doc ? '📄 ' + (m.dn || 'Document') : m.poll ? '📊 ' + m.poll.q : 'New message'));

export async function askNotify() {
  try {
    const ln = LN();
    if (ln) { const p = await ln.checkPermissions(); if (p.display !== 'granted') await ln.requestPermissions(); return; }
    if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  } catch (e) {}
}

const away = () => document.visibilityState !== 'visible' || !document.hasFocus();

export async function notifyChat(title, body, tag) {
  if (!away()) return;
  body = String(body || '').slice(0, 140);
  try {
    const ln = LN();
    if (ln) {
      if (!chanMade) { chanMade = true; try { await ln.createChannel({id: 'messages', name: 'Messages', importance: 4, visibility: 1, vibration: true}); } catch (e) {} }
      await ln.schedule({notifications: [{id: (Date.now() + seq++) % 2147483000, title, body, channelId: 'messages'}]});
      return;
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const o = {body, tag: tag || 'sg', icon: 'icon-192.png', renotify: true};
    if (window.sgDesktop) { const n = new Notification(title, o); n.onclick = () => window.sgDesktop.show(); return; }
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg && reg.showNotification) reg.showNotification(title, o); else new Notification(title, o);
  } catch (e) {}
}

// ask once: the Android app asks as it opens, a browser asks on your first tap
if (cap()) setTimeout(askNotify, 2500);
else addEventListener('pointerdown', askNotify, {once: true});
