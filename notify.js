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

// ---- soft sounds (made in the browser, no files needed): a gentle pop when you send, a calm two-note chime when you receive ----
let AC = null, soundOn = true, lastRx = 0;
try { soundOn = localStorage.getItem('sg-sound') !== '0'; } catch (e) {}
export const soundEnabled = () => soundOn;
export function setSound(v) { soundOn = !!v; try { localStorage.setItem('sg-sound', v ? '1' : '0'); } catch (e) {} if (v) playReceive(true); }
const audio = () => { try { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume(); return AC; } catch (e) { return null; } };
['pointerdown', 'keydown', 'touchstart'].forEach(ev => addEventListener(ev, audio, {once: true, passive: true}));   // browsers only allow sound after a first tap
function tone(c, f, t, len, vol) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + len + 0.05);
}
export function playSend() {
  if (!soundOn) return; const c = audio(); if (!c) return; const t = c.currentTime;
  tone(c, 523.25, t, 0.16, 0.10); tone(c, 783.99, t + 0.07, 0.22, 0.09);
}
export function playReceive(force) {
  if (!soundOn && !force) return; const now = Date.now(); if (now - lastRx < 700) return; lastRx = now;
  const c = audio(); if (!c) return; const t = c.currentTime;
  tone(c, 659.25, t, 0.45, 0.10); tone(c, 987.77, t + 0.16, 0.6, 0.08);
}

// ---- push: after you send something, tell the push sender (a free Cloudflare Worker) so the other phones get an alert even when their app is closed ----
import * as CFG from './firebase-config.js';
let tokenGetter = null;
export const setPushAuth = f => { tokenGetter = f; };
export async function pushOut(p) {
  const url = CFG.PUSH_URL; if (!url || !tokenGetter) return;
  try { const t = await tokenGetter(); await fetch(url, {method: 'POST', headers: {'content-type': 'application/json', authorization: 'Bearer ' + t}, body: JSON.stringify(p), keepalive: true}); } catch (e) {}
}

const away = () => document.visibilityState !== 'visible' || !document.hasFocus();

export async function notifyChat(title, body, tag) {
  if (!away()) { playReceive(); return; }
  if (window.__sgPush) return;      // the phone's push alert is already showing this one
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
