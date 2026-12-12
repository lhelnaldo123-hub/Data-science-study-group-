// Online and last seen. Each person writes one small document, presence/{uid}, every few minutes while the app is open.
// Anyone signed in can look up one person at a time. Turn "Show when I am online" off in Settings to hide yours (and you stop seeing theirs).
import {doc, getDoc, setDoc, onSnapshot, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const BEAT = 150000;        // 2.5 minutes between "still here" writes (keeps usage far below the free limit)
const FRESH = 330000;       // counted as online if the last write is newer than this
let db = null, me = null, hide = false, timer = 0, lastW = 0, on = false;

const ms = t => t && t.toMillis ? t.toMillis() : 0;
const write = (online, force) => {
  if (!db || !me) return;
  const now = Date.now();
  if (!force && now - lastW < 20000) return;
  lastW = now;
  setDoc(doc(db, 'presence', me.uid), {at: serverTimestamp(), on: hide ? false : online, hide}).catch(() => {});
};
const beat = () => write(!document.hidden);
const vis = () => { if (document.hidden) write(false); else beat(); };

export const iHide = () => hide;

export async function startPresence(ctx) {
  stopPresence();
  db = ctx.db; me = ctx.me;
  try { const s = await getDoc(doc(db, 'presence', me.uid)); hide = !!(s.exists() && s.data().hide); } catch (e) {}
  const box = document.getElementById('prshow');
  if (box) { box.checked = !hide; box.onchange = () => { hide = !box.checked; write(!document.hidden, true); }; }
  write(!document.hidden, true);
  timer = setInterval(beat, BEAT);
  document.addEventListener('visibilitychange', vis);
  window.addEventListener('pagehide', pageHide);
  on = true;
}
const pageHide = () => write(false, true);

export function stopPresence() {
  if (!on) return;
  write(false, true);
  clearInterval(timer); timer = 0; on = false;
  document.removeEventListener('visibilitychange', vis);
  window.removeEventListener('pagehide', pageHide);
  db = null; me = null;
}

// "online", "last seen today at 14:05", ... or '' when it is hidden or unknown
export function presenceText(p) {
  if (hide || !p || p.hide) return '';
  const at = ms(p.at); if (!at) return '';
  if (p.on === true && Date.now() - at < FRESH) return 'online';
  const d = new Date(at), n = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 864e5), t = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  return 'last seen ' + (diff <= 0 ? 'today at ' + t : diff === 1 ? 'yesterday at ' + t : d.toLocaleDateString([], {day: 'numeric', month: 'short'}) + ' at ' + t);
}

// live updates for one person (used by the open private chat); returns a stop function
export function watchPresence(uid, cb) {
  if (!db) return () => {};
  return onSnapshot(doc(db, 'presence', uid), s => cb(s.exists() ? s.data({serverTimestamps: 'estimate'}) : null), () => cb(null));
}

// one-time lookup for several people (used by the member list)
export async function lookPresence(uids) {
  const out = {};
  if (!db) return out;
  await Promise.all(uids.map(async u => { try { const s = await getDoc(doc(db, 'presence', u)); out[u] = s.exists() ? s.data({serverTimestamps: 'estimate'}) : null; } catch (e) { out[u] = null; } }));
  return out;
}
