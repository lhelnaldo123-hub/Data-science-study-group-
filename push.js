// Push alerts for the Android app: gives this phone's address to the database so the push sender can reach it when the app is closed.
// Does nothing in a browser, in the desktop app, or in an app built without google-services.json.
import {doc, setDoc, deleteDoc, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const C = window.Capacitor;
const plug = () => C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.PushNotifications;
let db = null, uid = null, tok = null, wired = false;

export async function startPush(ctx) {
  const p = plug(); if (!p) return;
  db = ctx.db; uid = ctx.me.uid;
  try {
    const r = await fetch('build.json', {cache: 'no-store'});
    if (!r.ok || !(await r.json()).push) return;           // built without google-services.json: skip, so the app can never crash on it
  } catch (e) { return; }
  try {
    let perm = await p.checkPermissions();
    if (perm.receive !== 'granted') perm = await p.requestPermissions();
    if (perm.receive !== 'granted') return;
    try { await p.createChannel({id: 'messages', name: 'Messages', description: 'New messages', importance: 4, visibility: 1, vibration: true}); } catch (e) {}
    if (!wired) {
      wired = true;
      p.addListener('registration', async t => {
        try {
          tok = t.value;
          await setDoc(doc(db, 'users', uid, 'push', tok), {t: tok, p: 'android', at: serverTimestamp()});
          window.__sgPush = true;                           // from now on the phone's own alerts do the work
        } catch (e) { console.log('push save', e.message); }
      });
      p.addListener('registrationError', e => console.log('push registration', JSON.stringify(e)));
      p.addListener('pushNotificationActionPerformed', a => { try { ctx.onOpen && ctx.onOpen((a.notification && a.notification.data) || {}); } catch (e) {} });
    }
    await p.register();
  } catch (e) { console.log('push', e.message); }
}

// on sign-out: this phone stops getting this person's alerts
export async function stopPush() {
  window.__sgPush = false;
  try { if (db && uid && tok) await deleteDoc(doc(db, 'users', uid, 'push', tok)); } catch (e) {}
  tok = null;
}
