// Two small features: announcements (admin -> everyone) and next-meeting attendance (per group).
import {doc, setDoc, deleteDoc, addDoc, collection, query, orderBy, limitToLast, onSnapshot, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
let subA = null, subM = null, subR = null, A = null, M = null, tick = 0;

// ---------- announcements ----------
const seen = () => { try { return localStorage.getItem('sg-ann') || ''; } catch (e) { return ''; } };
const mark = id => { try { localStorage.setItem('sg-ann', id); } catch (e) {} };

export function startAnnouncements(ctx) {
  stopAnnouncements(); A = ctx;
  if ($('annbox')) $('annbox').hidden = !ctx.isAdmin;
  subA = onSnapshot(query(collection(ctx.db, 'announcements'), orderBy('createdAt'), limitToLast(10)), snap => {
    const list = snap.docs.map(d => ({id: d.id, ...d.data({serverTimestamps: 'estimate'})})).reverse();
    paintBanner(list); paintAdminList(list);
  }, () => {});
}
export function stopAnnouncements() {
  if (subA) subA(); subA = null; A = null;
  if ($('annbar')) { $('annbar').hidden = true; $('annbar').innerHTML = ''; }
}
function paintBanner(list) {
  const bar = $('annbar'); if (!bar || !A) return;
  const a = list[0];
  if (!a || a.id === seen()) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.dataset.id = a.id; bar.hidden = false;
  bar.innerHTML = `<i data-lucide="megaphone"></i><div class="grow"><b>Announcement</b><span>${A.esc(a.text || '')}</span></div><button type="button" class="ic" id="annx" aria-label="Dismiss"><i data-lucide="x"></i></button>`;
  if (window.lucide) lucide.createIcons();
}
function paintAdminList(list) {
  const el = $('annlist'); if (!el || !A || !A.isAdmin) return;
  el.innerHTML = list.map(a => `<div class="card row"><span class="grow">${A.esc(a.text || '')}</span><button class="alt" data-delann="${A.esc(a.id)}">Delete</button></div>`).join('');
}
document.addEventListener('click', async e => {
  if (!A) return;
  if (e.target.closest('#annx')) { mark($('annbar').dataset.id); $('annbar').hidden = true; return; }
  const del = e.target.closest('[data-delann]');
  if (del) { try { await deleteDoc(doc(A.db, 'announcements', del.dataset.delann)); } catch (err) { A.say(err.message, 1); } }
});
if ($('annsend')) $('annsend').onclick = async () => {
  if (!A || !A.isAdmin) return;
  const t = $('anntext').value.trim(); if (!t) return A.say('Write the announcement first.', 1);
  try { await addDoc(collection(A.db, 'announcements'), {text: t.slice(0, 500), createdAt: serverTimestamp(), by: A.me.uid}); $('anntext').value = ''; A.say('Sent to everyone.'); }
  catch (err) { A.say(err.message, 1); }
};

// ---------- next meeting + attendance ----------
export function stopMeeting() {
  if (subM) subM(); if (subR) subR(); subM = subR = null; M = null; clearInterval(tick); tick = 0;
  if ($('mtg')) $('mtg').innerHTML = '';
  if ($('mbar')) { $('mbar').hidden = true; $('mbar').innerHTML = ''; }
}
export function showMeeting(ctx) {
  stopMeeting(); if (!$('mtg')) return;
  M = {...ctx, meet: null, rsvp: {}};
  tick = setInterval(paintReminder, 60000);
  const {db, gid} = ctx;
  subM = onSnapshot(doc(db, 'groups', gid, 'meet', 'next'), s => { M.meet = s.exists() ? s.data() : null; paintMeeting(); }, () => { paintMeeting(); });
  subR = onSnapshot(collection(db, 'groups', gid, 'rsvp'), s => { M.rsvp = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); paintMeeting(); }, () => {});
}
const fmt = t => new Date(t).toLocaleString([], {weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});
function paintMeeting() {
  const el = $('mtg'); if (!el || !M) return;
  const {esc, me, canEdit, meet} = M;
  let h = '';
  if (meet && meet.at) {
    const mine = M.rsvp[me.uid], mineGoing = mine && mine.for === meet.at ? mine.going : null;
    const yes = [], no = [];
    Object.values(M.rsvp).forEach(r => { if (r && r.for === meet.at) (r.going ? yes : no).push(r.name || 'Someone'); });
    const past = meet.at < Date.now() - 3 * 36e5;
    h += `<div class="card"><b>${esc(fmt(meet.at))}</b>${past ? ' <span class="tag">Passed</span>' : ''}${meet.note ? `<br>${esc(meet.note)}` : ''}
      ${past ? '' : `<div class="row"><button type="button" data-rsvp="1" class="${mineGoing === true ? '' : 'alt'}">I'm coming</button><button type="button" data-rsvp="0" class="${mineGoing === false ? '' : 'alt'}">Can't come</button></div>
      <div class="row"><button type="button" id="mics" class="alt">Add to my calendar</button>${'Notification' in window && Notification.permission === 'default' ? '<button type="button" id="mnotif" class="alt">Remind me</button>' : ''}</div>`}
      <p class="hint">Coming (${yes.length}): ${yes.length ? esc(yes.join(', ')) : 'nobody yet'}<br>Can't come (${no.length}): ${no.length ? esc(no.join(', ')) : 'nobody'}</p></div>`;
  } else h += '<p class="hint">No meeting set yet.</p>';
  if (canEdit) {
    h += `<label>Date and time<input id="mdate" type="datetime-local"></label>
      <label>Note (optional)<input id="mnote" maxlength="120" autocomplete="off" placeholder="Topic or what to bring"></label>
      <div class="row"><button type="button" id="msave">${meet && meet.at ? 'Change meeting' : 'Set meeting'}</button>${meet && meet.at ? '<button type="button" id="mclear" class="alt">Clear</button>' : ''}</div>`;
  }
  const keep = $('mdate') ? $('mdate').value : '';
  el.innerHTML = h;
  if ($('mdate') && keep) $('mdate').value = keep;
  paintReminder();
}
document.addEventListener('click', async e => {
  if (!M) return;
  const {db, gid, me, say, name} = M;
  try {
    const r = e.target.closest('[data-rsvp]');
    if (r && M.meet) { await setDoc(doc(db, 'groups', gid, 'rsvp', me.uid), {going: r.dataset.rsvp === '1', for: M.meet.at, name: name || '', at: Date.now()}); return; }
    if (e.target.closest('#msave')) {
      const v = $('mdate').value, t = v ? new Date(v).getTime() : NaN;
      if (!(t > 0)) return say('Choose the date and time first.', 1);
      await setDoc(doc(db, 'groups', gid, 'meet', 'next'), {at: t, note: $('mnote').value.trim().slice(0, 120), by: me.uid}); say('Meeting saved.'); return;
    }
    if (e.target.closest('#mics') && M.meet) { downloadIcs(); return; }
    if (e.target.closest('#mnotif')) { await Notification.requestPermission(); paintMeeting(); paintReminder(); return; }
    if (e.target.closest('#mbar')) { document.dispatchEvent(new Event('open-group')); return; }
    if (e.target.closest('#mclear')) { await deleteDoc(doc(db, 'groups', gid, 'meet', 'next')); say('Meeting cleared.'); }
  } catch (err) { say(err.message, 1); }
});

// ---------- install the app (Settings) ----------
import('./firebase-config.js').then(m => { window.__repo = m.GITHUB_REPO || ''; paintInstall(); }).catch(() => {});
const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
function paintInstall() {
  const b = $('instbox'); if (!b) return;
  const Cap = window.Capacitor, isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  if (isNative || document.documentElement.classList.contains('native') || window.sgDesktop || /Electron/i.test(navigator.userAgent)) { b.hidden = true; return; }
  const inApp = standalone();
  $('insthint').hidden = inApp; $('instbtn').hidden = true;
  if (inApp) { b.hidden = false; paintDownloads(); return; }
  const ip = window.__ip, ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  b.hidden = false;
  $('insthint').textContent = ip ? 'Add Study Groups to your home screen so it opens like an app.'
    : ios ? 'On iPhone: tap the Share button, then Add to Home Screen.'
    : 'In Chrome: tap the menu (three dots), then Install app or Add to Home screen.';
  $('instbtn').hidden = !ip;
  paintDownloads();
}
function paintDownloads() {
  const box = $('dlbox'); if (!box) return;
  const repo = window.__repo || '', ok = /^[\w.-]+\/[\w.-]+$/.test(repo) && repo !== 'OWNER/REPO';
  box.hidden = false;
  const base = 'https://github.com/' + repo + '/releases/latest/download/';
  [['apk', 'StudyGroups.apk'], ['exe', 'StudyGroups-Setup.exe'], ['img', 'StudyGroups.AppImage'], ['deb', 'StudyGroups.deb']].forEach(([k, f]) => {
    const a = $('dl-' + k); a.href = ok ? base + f : '#'; a.classList.toggle('off', !ok);
    if (ok) a.setAttribute('download', f);
  });
  const ua = navigator.userAgent, mine = /android/i.test(ua) ? 'apk' : /windows/i.test(ua) ? 'exe' : /linux|x11/i.test(ua) ? 'img' : '';
  if (mine) { const a = $('dl-' + mine); a.classList.add('mine'); box.insertBefore(a, box.querySelector('.dl')); }
  $('dlnote').hidden = ok; $('dlnote').textContent = ok ? '' : 'Admin: set GITHUB_REPO in firebase-config.js so these buttons work.';
}
if ($('instbtn')) $('instbtn').onclick = async () => {
  const ip = window.__ip; if (!ip) return;
  try { ip.prompt(); await ip.userChoice; } catch (e) {}
  window.__ip = null; paintInstall();
};
document.addEventListener('ip-ready', paintInstall);
window.addEventListener('appinstalled', () => { window.__ip = null; paintInstall(); });
paintInstall();

// ---------- meeting reminders ----------
// A banner on the Chats tab from 24 hours before the meeting, a phone notification 1 hour before (only while the app is open),
// and a calendar file whose alarm fires 1 hour before even when the app is closed.
function when(ms) {
  const m = Math.round(ms / 60000);
  if (m <= 0) return 'is starting now';
  if (m < 60) return `starts in ${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.round(m / 60);
  return `starts in ${h} hour${h === 1 ? '' : 's'}`;
}
function paintReminder() {
  const bar = $('mbar'); if (!bar || !M) return;
  const at = M.meet && M.meet.at, left = at ? at - Date.now() : 0;
  if (!at || left > 24 * 36e5 || left < -30 * 6e4) { bar.hidden = true; bar.innerHTML = ''; return; }
  const note = M.meet.note ? ` · ${M.esc(M.meet.note)}` : '';
  bar.hidden = false;
  bar.innerHTML = `<i data-lucide="alarm-clock"></i><div class="grow"><b>Meeting reminder</b><span>${M.esc(M.groupName || 'Your group')} ${left < 0 ? 'has started' : when(left)} (${M.esc(fmt(at))})${note}</span></div>`;
  if (window.lucide) lucide.createIcons();
  const k = 'sg-notif-' + M.gid + '-' + at;
  try {
    if (left > 0 && left <= 36e5 && 'Notification' in window && Notification.permission === 'granted' && !localStorage.getItem(k)) {
      localStorage.setItem(k, '1');
      const opts = {body: `${M.groupName || 'Your group'} ${when(left)}`, icon: 'icon-192.png', tag: k};
      if (navigator.serviceWorker) navigator.serviceWorker.ready.then(r => r.showNotification('Study group meeting soon', opts)).catch(() => new Notification('Study group meeting soon', opts));
      else new Notification('Study group meeting soon', opts);
    }
  } catch (e) {}
}
function downloadIcs() {
  const at = M.meet.at, d = t => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), t = x => String(x || '').replace(/[\\;,]/g, '\\$&').replace(/\n/g, ' ');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Study Groups//EN', 'BEGIN:VEVENT', `UID:${M.gid}-${at}@studygroups`, `DTSTAMP:${d(Date.now())}`,
    `DTSTART:${d(at)}`, `DTEND:${d(at + 36e5)}`, `SUMMARY:${t((M.groupName || 'Study group') + ' meeting')}`, `DESCRIPTION:${t(M.meet.note || '')}`,
    'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'DESCRIPTION:Study group meeting soon', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], {type: 'text/calendar'}));
  a.download = 'study-group-meeting.ics'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}