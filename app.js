import {firebaseConfig as cfg, ADMIN_EMAIL, MIN_SIZE, MAX_SIZE} from './firebase-config.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth, initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, GoogleAuthProvider, signInWithPopup, sendEmailVerification} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, writeBatch, serverTimestamp, query, orderBy, limitToLast, onSnapshot, arrayUnion, increment} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

import {openDm, startChat, stopChat, groupMessages, markRead, paintDots, bumpUnread, picHtml, audHtml, docHtml, rxHtml, dayHtml, stkHtml, lpHtml, mentionHtml, pollHtml, expField, rich} from './chat.js';
import {startPresence, stopPresence, presenceText, lookPresence} from './presence.js';
import {accordion} from './accordion.js';
import {notifyChat, describe, setSound, soundEnabled, playSend, pushOut, setPushAuth} from './notify.js';
import {startPush, stopPush} from './push.js';

import {loginName, askNewPassword, createLogins, paintLogins} from './logins.js';

import {initList, stopList, paintList} from './chatlist.js';

import {startStatus, stopStatus} from './status.js';
import {showGroupKit, stopGroupKit} from './groupkit.js';
import {paintMoveTools} from './people.js';
import {paintWaiting} from './newgroup.js';
import {paintDashboard} from './dash.js';
import {paintGroupEdit, iconHtml, adminEditHtml, wireAdminEdit} from './gedit.js';
import {startAnnouncements, stopAnnouncements, showMeeting, stopMeeting} from './extras.js';
import {startBoard, stopBoard, cardHtml, cardText} from './board.js';

const app = initializeApp(cfg);
// In the Android app there is no Google pop-up login, so skip loading Google's helper script (it was the "api.js did not load" message).
const isNativeApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
let auth;
try { auth = isNativeApp ? initializeAuth(app, {persistence: [indexedDBLocalPersistence, browserLocalPersistence]}) : getAuth(app); }
catch (e) { auth = getAuth(app); }
// Keep a copy of messages on the phone: reopening the app then only reads what is new (far fewer reads, saves the free limit).
let db;
try { db = initializeFirestore(app, {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})}); }
catch (e) { db = getFirestore(app); }
const $ = id => document.getElementById(id);
const DAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const TIMES = ['Morning','Afternoon','Evening','Late night'];
const LEVELS = {'Beginner':0, 'Some experience':1, 'Comfortable':2};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const boxes = (id, list) => $(id).insertAdjacentHTML('beforeend', list.map(x => `<label class="chip"><input type="checkbox" value="${x}">${x}</label>`).join(''));
const picked = id => [...$(id).querySelectorAll('input:checked')].map(i => i.value);
const setPicked = (id, v = []) => $(id).querySelectorAll('input').forEach(i => i.checked = v.includes(i.value));
const slotsOf = u => u.days.flatMap(d => u.times.map(t => d + ' ' + t));
const key = p => String(p || '').replace(/\D/g, '').slice(-9);
let U = {}, Gs = [];
boxes('days', DAYS); boxes('times', TIMES);

let me = null, profile = null, isAdmin = false, unsub = null, t0;
const SUPER = ADMIN_EMAIL.toLowerCase();
const say = (t, bad) => { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; clearTimeout(t0); t0 = setTimeout(() => $('msg').textContent = '', 4000); };
const go = t => { $('ginfo').hidden = true; ['chats','group','prof','admin'].forEach(x => $('tab-' + x).hidden = x !== t); document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === (t === 'group' ? 'chats' : t))); $('msgs').scrollTop = 1e9; markRead(); if (t === 'chats') paintList(); };
$('cback').onclick = () => go('chats');
document.addEventListener('open-group', () => go('group'));
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => go(b.dataset.tab));

// ---- sign in / out ----
const AUTH_HELP = {
  'auth/invalid-credential': 'Wrong details. Sign in the way you joined: form = WhatsApp number, email = that email, Google = Continue with Google.',
  'auth/email-already-in-use': 'You already have an account. Tap Sign in.',
  'auth/invalid-email': 'Type a full email address or WhatsApp number.',
  'auth/weak-password': 'Use a password of 6 or more characters.'
};
const authError = e => AUTH_HELP[e.code] || String(e.code || e.message).replace('auth/', '').replace(/-/g, ' ');
const isPhoneLogin = email => String(email || '').endsWith('@phone.studygroup.app');
const cred = fn => async () => {
  try {
    const r = await fn(auth, loginName($('email').value.trim()), $('pass').value);   // a number works for both buttons
    if (fn === createUserWithEmailAndPassword && r && r.user && !isPhoneLogin(r.user.email)) sendEmailVerification(r.user).catch(() => {});
  } catch (e) { say(authError(e), 1); }
};
$('signin').onclick = cred(signInWithEmailAndPassword);
$('signup').onclick = cred(createUserWithEmailAndPassword);
if (isNativeApp && $('google')) $('google').hidden = true;
$('google').onclick = async () => { try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) { say(e.code.replace('auth/', '').replace(/-/g, ' '), 1); } };
$('out').onclick = async () => { try { await stopPush(); } catch (e) {} signOut(auth); };
if ($('sndon')) { $('sndon').checked = soundEnabled(); $('sndon').onchange = () => setSound($('sndon').checked); }

// ---- theme (Settings): auto follows the phone, or force light/dark ----
const applyTheme = v => { if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; };
try { $('theme').value = localStorage.getItem('sg-theme') || 'auto'; } catch (e) {}
applyTheme($('theme').value);
$('theme').onchange = () => { applyTheme($('theme').value); try { localStorage.setItem('sg-theme', $('theme').value); } catch (e) {} };

onAuthStateChanged(auth, async u => {
  me = u; $('auth').hidden = !!u; $('shell').hidden = !u;
  if (unsub) { unsub(); unsub = null; }
  stopPresence(); stopChat(); stopList(); stopStatus(); stopAnnouncements(); stopMeeting(); stopGroupKit(); stopBoard(); lastPhone = undefined;
  if (!u) { $('newpw').hidden = true; return; }
  const em = u.email.toLowerCase();
  let cand = em === SUPER;
  if (!cand) { try { cand = (await getDoc(doc(db, 'admins', em))).exists(); } catch (e) {} }
  isAdmin = cand && u.emailVerified;   // the rules also require a verified email
  if (cand && !u.emailVerified) {
    sendEmailVerification(u).catch(() => {});
    say('Admin needs a verified email. We sent you a link. Open it, then sign out and sign in again. Or use Sign in with Google.', 1);
  }
  document.querySelector('[data-tab=admin]').hidden = !isAdmin;
  $('addadm').hidden = em !== SUPER;
  let failed = null;
  try {
    await loadProfile();
    if (profile && pendingJoin()) { if (profile.groupId) clearJoin(); else if (profile.name && await joinInvite()) await loadProfile(); }
  } catch (e) { failed = e; console.error('load', e); }   // never leave a blank screen
  startPresence({db, me});
  setPushAuth(() => auth.currentUser.getIdToken());
  startPush({db, me, onOpen: d => { try { if (d.open === 'dm' && d.uid) { go('chats'); openDm(d.uid, {name: d.name || 'Chat', phone: ''}); } else if (d.open === 'group') go('group'); } catch (e) {} }});
  askNewPassword({db, auth, say}, profile);
  initList({db, me, say, esc, go, getProfile: () => profile});
  startAnnouncements({db, me, isAdmin, say, esc});
  go(failed || (profile && (profile.groupId || hasPrefs(profile))) ? 'chats' : 'prof');
  if (failed) say('Could not load your account: ' + (failed.code || failed.message) + '. Check your internet and reopen the app.', 1);
  if (isAdmin) loadAdmin();
});

// ---- settings: profile + private preferences ----
// Once saved, preferences are hidden (only admins read them from users/{uid}).
let editingPrefs = false;
const hasPrefs = p => !!(p && p.days && p.days.length && p.times && p.times.length);
function showPrefs() {
  const saved = hasPrefs(profile) && !editingPrefs;
  $('prefs').hidden = saved; $('prefstat').hidden = !saved;
  $('profsave').textContent = saved ? 'Save profile' : 'Save preferences';
}
// phones/{last 9 digits} -> {uid, name}: lets a saved contact be matched to their account (looked up one number at a time)
let lastPhone;
async function syncPhone(p) {
  const k = key(p.phone), old = lastPhone === undefined ? '' : key(lastPhone);
  if (lastPhone !== undefined && old === k) return;
  lastPhone = p.phone || '';
  try {
    if (old.length >= 9 && old !== k) await deleteDoc(doc(db, 'phones', old));
    if (k.length >= 9) await setDoc(doc(db, 'phones', k), {uid: me.uid, name: p.name || ''});
  } catch (e) { console.error('phone directory', e); }
}
async function loadProfile() {
  const s = await getDoc(doc(db, 'users', me.uid));
  profile = s.exists() ? s.data() : null;
  const p = profile || {};
  syncPhone(p);
  $('name').value = p.name || '';
  $('phone').value = p.phone || (isPhoneLogin(me.email) ? '0' + key(me.email.split('@')[0]) : '');
  editingPrefs = false;
  $('level').value = 'Beginner'; $('lead').value = 'Maybe'; setPicked('days'); setPicked('times');
  $('ptitle').textContent = hasPrefs(p) ? 'Settings' : 'Welcome! Tell us when you are free';
  showPrefs();
  await showGroup();
}
$('prefedit').onclick = () => { editingPrefs = true; showPrefs(); };
$('prof').onsubmit = async e => {
  e.preventDefault();
  const saving = !$('prefs').hidden;
  const days = picked('days'), times = picked('times');
  if (saving && (!days.length || !times.length)) return say('Pick at least one day and one time.', 1);
  const data = {name: $('name').value.trim(), phone: $('phone').value.trim(), email: me.email, updatedAt: serverTimestamp()};
  if (saving) Object.assign(data, {level: $('level').value, canLead: $('lead').value, days, times});
  try {
    await setDoc(doc(db, 'users', me.uid), data, {merge: true});
    say(saving ? 'Preferences saved.' : 'Profile saved.');
    await loadProfile();
    let joined = false;
    if (!profile.groupId && profile.name && pendingJoin()) { joined = await joinInvite(); if (joined) await loadProfile(); }
    if (!profile.groupId && hasPrefs(profile)) { await autoJoin(); await loadProfile(); joined = !!profile.groupId; }
    if (joined && profile.groupId) { say('Welcome! You are in your group.'); go('chats'); }
  } catch (err) { say(err.message, 1); }
};

// ---- invite link: opening ?join=<groupId> puts you in that group after you sign up ----
const JK = 'sg-join';
try {
  const j = new URLSearchParams(location.search).get('join');
  if (j && /^[A-Za-z0-9]{10,40}$/.test(j)) localStorage.setItem(JK, j);
  if (j) history.replaceState(null, '', location.pathname + location.hash);
} catch (e) {}
const pendingJoin = () => { try { return localStorage.getItem(JK) || ''; } catch (e) { return ''; } };
const clearJoin = () => { try { localStorage.removeItem(JK); } catch (e) {} };
async function joinInvite() {
  const gid = pendingJoin();
  if (!gid || !profile || profile.groupId || !profile.name) return false;
  try {
    const o = await getDoc(doc(db, 'open', gid));
    if (!o.exists()) { clearJoin(); say('That invite link is not valid any more.', 1); return false; }
    if ((o.data().n || 0) >= MAX_SIZE) { clearJoin(); say('That group is full, so we will find you another one.', 1); return false; }
    const m = {uid: me.uid, name: profile.name, phone: profile.phone || ''}, b = writeBatch(db);
    b.update(doc(db, 'groups', gid), {members: arrayUnion(m), memberIds: arrayUnion(me.uid)});
    b.update(doc(db, 'open', gid), {n: increment(1)});
    b.update(doc(db, 'users', me.uid), {groupId: gid});
    await b.commit(); clearJoin(); return true;
  } catch (err) { clearJoin(); say(err.message, 1); return false; }
}

// ---- instant group: join a group with space that shares a slot, or start one ----
async function autoJoin(retry = 1) {
  try {
    // "open" holds only each group's slot and size, so no names or numbers are exposed
    const open = (await getDocs(collection(db, 'open'))).docs.map(d => ({id: d.id, ...d.data()}));
    const mine = slotsOf(profile);
    const cand = retry && open.filter(g => g.n < MAX_SIZE && mine.includes(g.slot)).sort((a, b) => b.n - a.n)[0];
    const m = {uid: me.uid, name: profile.name, phone: profile.phone || ''}, b = writeBatch(db);
    let gid;
    if (cand) {
      gid = cand.id;
      b.update(doc(db, 'groups', gid), {members: arrayUnion(m), memberIds: arrayUnion(me.uid)});
      b.update(doc(db, 'open', gid), {n: increment(1)});
    } else {
      const ref = doc(collection(db, 'groups')); gid = ref.id;
      b.set(ref, {name: 'Group ' + (open.length + 1), slot: mine[0], members: [m], memberIds: [me.uid], leaderUid: me.uid, meetLink: '', createdAt: serverTimestamp()});
      b.set(doc(db, 'open', gid), {slot: mine[0], n: 1});
    }
    b.update(doc(db, 'users', me.uid), {groupId: gid});
    await b.commit();
  } catch (err) { if (retry) return autoJoin(0); say(err.message, 1); }
}

// ---- my group and chat ----
const M = {};            // message id -> data, used for replies
let R = null;            // message being replied to
const link = s => esc(s).replace(/(https?:\/\/[^\s<]*[^\s<.,;:!?)\]])/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const waUrl = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '233' + d.slice(1); return 'https://wa.me/' + d; };
const msgHtml = (id, m) => {
  const mine = m.uid === me.uid, d = m.createdAt && m.createdAt.toDate();
  if (m.deleted === true) return `<div class="m ${mine ? 'me' : ''} del" data-id="${id}" data-uid="${esc(m.uid)}">${mine ? '' : `<b class="who" data-uid="${esc(m.uid)}">${esc(m.name)}</b>`}<span class="gone">🚫 This message was deleted</span><small>${d ? d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''}</small></div>`;
  const q = m.replyTo ? `<div class="q" data-to="${esc(m.replyTo.mid)}"><b>${esc(m.replyTo.name)}</b><span>${esc(m.replyTo.text)}</span></div>` : '';
  const f = m.fwd ? '<div class="fwd"><i data-lucide="forward"></i>Forwarded</div>' : '';
  return `<div class="m ${mine ? 'me' : ''}${m.stk ? ' st' : ''}" data-id="${id}" data-uid="${esc(m.uid)}" data-exp="${+m.exp || ''}">${mine ? '' : `<b class="who" data-uid="${esc(m.uid)}">${esc(m.name)}</b>`}${f}${q}${stkHtml(m)}${pollHtml(id, m)}${picHtml(m)}${audHtml(m)}${docHtml(m)}${cardHtml(m.text, esc) || (m.text ? `<p>${mentionHtml(rich(m.text))}</p>` : '')}${lpHtml(m)}${rxHtml(id, m)}<small>${m.exp ? '⏳ ' : ''}${m.edited === true ? 'edited · ' : ''}${d ? d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''}</small></div>`;
};
function startReply(id) {
  const m = M[id]; if (!m) return;
  R = {mid: id, name: m.name, text: String(cardText(m.text) || (m.stk ? '🙂 Sticker' : m.img ? '📷 Photo' : m.aud ? '🎤 Voice message' : m.doc ? '📄 ' + m.dn : m.poll ? '📊 ' + m.poll.q : '')).slice(0, 120)};
  $('rname').textContent = m.uid === me.uid ? 'You' : m.name; $('rtext').textContent = R.text;
  $('rbar').hidden = false; $('text').focus();
}
const stopReply = () => { R = null; $('rbar').hidden = true; };
document.addEventListener('msg-reply', e => startReply(e.detail));
$('rx').onclick = stopReply;
// swipe a message to the right to reply (double click works on a computer)
let sw = null;
const box = $('msgs');
box.addEventListener('touchstart', e => { if (document.body.classList.contains('selecting')) return; const el = e.target.closest('.m'); if (!el || e.target.closest('a')) return; const t = e.touches[0]; sw = {el, x: t.clientX, y: t.clientY, dx: 0, lock: null}; }, {passive: true});
box.addEventListener('touchmove', e => {
  if (!sw) return; const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
  if (sw.lock === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) sw.lock = dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.5 ? 'x' : 'y';
  if (sw.lock === 'x') { sw.dx = Math.min(dx, 80); sw.el.style.transition = 'none'; sw.el.style.transform = `translateX(${sw.dx}px)`; }
}, {passive: true});
const endSwipe = () => {
  if (!sw) return;
  sw.el.style.transition = 'transform .15s'; sw.el.style.transform = '';
  if (sw.lock === 'x' && sw.dx > 50) { startReply(sw.el.dataset.id); if (navigator.vibrate) navigator.vibrate(15); }
  sw = null;
};
box.addEventListener('touchend', endSwipe); box.addEventListener('touchcancel', endSwipe);
box.addEventListener('dblclick', e => { if (document.body.classList.contains('selecting')) return; const el = e.target.closest('.m'); if (el) startReply(el.dataset.id); });
box.addEventListener('click', e => {
  const q = e.target.closest('.q'); if (!q) return;
  const el = box.querySelector(`.m[data-id="${CSS.escape(q.dataset.to)}"]`);
  if (el) { el.scrollIntoView({block: 'center', behavior: 'smooth'}); el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 1300); }
});

$('ghead').onclick = () => $('ginfo').hidden = false;
$('gback').onclick = () => { $('ginfo').hidden = true; markRead(); };
async function showGroup() {
  const has = !!(profile && profile.groupId);
  ['gbar', 'msgs', 'send'].forEach(i => $(i).hidden = !has);
  $('empty').hidden = has; $('linkrow').hidden = true; $('descrow').hidden = true; stopReply(); $('ginfo').hidden = true;
  if (unsub) { unsub(); unsub = null; }
  stopChat(); stopMeeting(); stopGroupKit(); stopBoard(); delete box.dataset.ready;
  const self = {name: (profile && profile.name) || '', phone: (profile && profile.phone) || ''};
  startStatus({db, me, gid: has ? profile.groupId : null, say, esc, name: self.name});
  if (!has) {
    startChat({db, me, gid: null, members: [], say, esc, self}); paintDots();
    $('empty').innerHTML = profile ? `<h2>Welcome, ${esc(profile.name)}</h2><p>Your preferences are saved. Your group chat appears here as soon as groups are formed.</p>`
      : '<h2>Welcome</h2><p>Open Settings (floating menu) and save your preferences to get a group.</p>';
    paintList();
    return;
  }
  const g = (await getDoc(doc(db, 'groups', profile.groupId))).data();
  const lead = g.members.find(m => m.uid === g.leaderUid);
  const room = 'https://meet.jit.si/StudyGroup-' + profile.groupId;
  $('gname').textContent = g.name; $('iname').textContent = g.name;
  $('gname').dataset.icon = g.icon || ''; $('gav').innerHTML = iconHtml(g.icon, esc);
  paintGroupEdit({db, gid: profile.groupId, g, canEdit: isAdmin || g.leaderUid === me.uid, say, esc, refresh: async () => { await showGroup(); $('ginfo').hidden = false; }});
  $('gsub').dataset.names = g.members.map(m => m.name).join(', '); $('gsub').textContent = $('gsub').dataset.names;
  $('islot').textContent = g.slot + ', leader: ' + (lead ? lead.name : 'not set');
  $('jitsi').href = room; $('video').href = room;
  $('join').hidden = !g.meetLink; $('join').href = g.meetLink || '#';
  $('linkbtn').hidden = g.leaderUid !== me.uid;
  $('link').value = g.meetLink || ''; $('savelink').dataset.save = profile.groupId;
  $('gdesc').textContent = g.desc || 'No description yet.';
  $('descbtn').hidden = !(isAdmin || g.leaderUid === me.uid); $('desc').value = g.desc || '';
  $('icount').textContent = g.members.length + ' members';
  const inv = location.origin + location.pathname + '?join=' + profile.groupId;
  $('invlink').value = inv;
  $('invwa').href = 'https://wa.me/?text=' + encodeURIComponent('Join our study group "' + g.name + '": ' + inv);
  $('invcopy').onclick = async () => { try { await navigator.clipboard.writeText(inv); say('Invite link copied.'); } catch (e) { $('invlink').select(); say('Press and hold the link to copy it.'); } };
  // each member keeps their current number in groups/{gid}/people/{uid}, so numbers are always visible to the group
  const P = {};
  try {
    if (profile.phone) await setDoc(doc(db, 'groups', profile.groupId, 'people', me.uid), {name: profile.name || '', phone: profile.phone});
    (await getDocs(collection(db, 'groups', profile.groupId, 'people'))).docs.forEach(d => P[d.id] = d.data());
  } catch (e) { console.error('people', e); }
  const people = Object.fromEntries(g.members.map(m => [m.uid, {name: m.name, phone: (P[m.uid] || {}).phone || m.phone || (U[m.uid] || {}).phone || ''}]));
  $('imembers').innerHTML = g.members.map(m => {
    const ph = people[m.uid].phone, who = m.uid === me.uid;
    return `<div class="mem"><div class="av">${esc((m.name || '?').trim().charAt(0).toUpperCase())}</div>
      <div class="grow"><b>${esc(m.name)}${who ? ' (you)' : ''}</b>${m.uid === g.leaderUid ? '<span class="tag">Leader</span>' : ''}<small>${ph ? esc(ph) : 'No number saved yet'}</small>${who || m.uid.startsWith('imp_') ? '' : `<small class="ps" data-pu="${esc(m.uid)}" hidden></small>`}</div>
      ${!who && !m.uid.startsWith('imp_') ? `<button class="ic" data-dm="${esc(m.uid)}" aria-label="Private chat"><i data-lucide="message-square"></i></button>` : ''}
      ${ph && !who ? `<a class="ic" href="tel:${esc(ph)}" aria-label="Call"><i data-lucide="phone"></i></a><a class="ic" href="${waUrl(ph)}" target="_blank" rel="noopener" aria-label="WhatsApp"><i data-lucide="message-circle"></i></a>` : ''}</div>`;
  }).join('');
  lookPresence(g.members.filter(m => m.uid !== me.uid && !m.uid.startsWith('imp_')).map(m => m.uid)).then(PR => {
    document.querySelectorAll('#imembers [data-pu]').forEach(el => { const t = presenceText(PR[el.dataset.pu]); el.textContent = t; el.hidden = !t; });
  });
  showMeeting({db, me, gid: profile.groupId, groupName: g.name, canEdit: isAdmin || g.leaderUid === me.uid, say, esc, name: profile.name});
  showGroupKit({db, me, gid: profile.groupId, members: g.members, canEdit: isAdmin || g.leaderUid === me.uid, say, esc, name: profile.name});
  startBoard({db, me, gid: profile.groupId, members: g.members, canEdit: isAdmin || g.leaderUid === me.uid, isAdmin, say, esc, name: profile.name, groupName: g.name, expiry: expField});
  lucide.createIcons();
  startChat({db, me, gid: profile.groupId, members: g.members, people, say, esc, self, isAdmin});
  paintDots();
  unsub = onSnapshot(query(collection(db, 'groups', profile.groupId, 'messages'), orderBy('createdAt'), limitToLast(100)), snap => {
    const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    const added = box.dataset.ready ? snap.docChanges().filter(c => c.type === 'added' && c.doc.data().uid !== me.uid).length : 0;
    if (box.dataset.ready) snap.docChanges().forEach(c => {
      const m = c.doc.data(), old = M[c.doc.id], gn = g.name || 'Group chat';
      if (c.type === 'added' && m.uid !== me.uid && m.deleted !== true) {
        const to = m.replyTo && M[m.replyTo.mid];     // somebody answered one of my messages
        const nm = m.name || 'Someone';
        notifyChat(gn, to && to.uid === me.uid ? '↩️ ' + nm + ' replied to you: ' + describe(m) : nm + ': ' + describe(m), 'group');
      } else if (c.type === 'modified' && old && m.uid === me.uid && m.deleted !== true) {   // somebody reacted to my message
        const before = old.rx || {}, now = m.rx || {};
        Object.keys(now).forEach(u => {
          if (u === me.uid || !now[u] || now[u] === before[u]) return;
          const p = g.members.find(x => x.uid === u);
          notifyChat(gn, ((p && p.name) || 'Someone') + ' reacted ' + now[u] + ' to your message' + (m.text ? ': ' + String(m.text).slice(0, 40) : ''), 'group-rx');
        });
      }
    });
    snap.docs.forEach(d => M[d.id] = d.data({serverTimestamps: 'estimate'}));
    let prev = 0;
    box.innerHTML = snap.docs.map(d => { const t = M[d.id].createdAt ? M[d.id].createdAt.toMillis() : 0, h = dayHtml(prev, t) + msgHtml(d.id, M[d.id]); if (t) prev = t; return h; }).join('');
    if (stick || !box.dataset.ready) { box.scrollTop = 1e9; box.dataset.ready = 1; }
    if (!stick && added) bumpUnread(added);
    groupMessages(M);
  }, err => say(err.message, 1));
}
$('descbtn').onclick = () => $('descrow').hidden = !$('descrow').hidden;
$('savedesc').onclick = async () => {
  try { await updateDoc(doc(db, 'groups', profile.groupId), {desc: $('desc').value.trim().slice(0, 500)}); say('Description saved.'); await showGroup(); $('ginfo').hidden = false; }
  catch (err) { say(err.message, 1); }
};
$('linkbtn').onclick = () => $('linkrow').hidden = !$('linkrow').hidden;
$('send').onsubmit = async e => {
  e.preventDefault();
  const t = $('text').value.trim(); if (!t) return;
  const data = {uid: me.uid, name: profile.name, text: t.slice(0, 1000), createdAt: serverTimestamp(), ...expField('group')};
  if (R) data.replyTo = R;
  const rid = R ? R.mid : '';
  $('text').value = ''; stopReply(); playSend();
  try { await addDoc(collection(db, 'groups', profile.groupId, 'messages'), data); box.scrollTop = 1e9; pushOut({k: 'msg', t: 'group', gid: profile.groupId, text: data.exp ? '⏳ Disappearing message' : t.slice(0, 100), reply: rid}); }
  catch (err) { say(err.message, 1); }
};

// ---- admin ----
const linkBox = (id, l) => `<div class="row"><input placeholder="Meet or Zoom link" value="${esc(l)}"><button data-save="${id}">Save</button></div>`;
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.save) {
      const v = b.closest('.row').querySelector('input').value.trim();
      if (v && !/^https:\/\//.test(v)) return say('The link must start with https://', 1);
      await updateDoc(doc(db, 'groups', b.dataset.save), {meetLink: v}); say('Link saved.');
      if (isAdmin) loadAdmin();
      showGroup();
    } else if (b.dataset.setleader) {
      const gid = b.dataset.setleader, g = Gs.find(x => x.id === gid), sel = b.closest('.row').querySelector('select'), uid = sel.value;
      if (!g || !uid) return;
      if (uid === g.leaderUid) return say('That person is already the leader.');
      const nm = (g.members.find(m => m.uid === uid) || {}).name || 'this person';
      if (!confirm('Make ' + nm + ' the leader of ' + g.name + '?')) return;
      await updateDoc(doc(db, 'groups', gid), {leaderUid: uid}); say(nm + ' is now the leader of ' + g.name + '.');
      loadAdmin(); if (profile && profile.groupId === gid) showGroup();
    } else if (b.dataset.rm) { await deleteDoc(doc(db, 'admins', b.dataset.rm)); loadAdmin(); }
  } catch (err) { say(err.message, 1); }
});
$('addbtn').onclick = async () => {
  const em = $('newadm').value.trim().toLowerCase(); if (!em) return;
  try { await setDoc(doc(db, 'admins', em), {addedBy: me.email, createdAt: serverTimestamp()}); $('newadm').value = ''; say('Admin added. They must sign up with that email.'); loadAdmin(); }
  catch (err) { say(err.message, 1); }
};
async function loadAdmin() {
  const ud = (await getDocs(collection(db, 'users'))).docs, us = ud.map(d => d.data());
  U = Object.fromEntries(ud.map(d => [d.id, d.data()]));
  const gs = Gs = (await getDocs(collection(db, 'groups'))).docs.map(d => ({id: d.id, ...d.data()}));
  for (let i = 0; i < gs.length; i += 400) {   // keep the public slot/size list up to date
    const b = writeBatch(db); gs.slice(i, i + 400).forEach(g => b.set(doc(db, 'open', g.id), {slot: g.slot, n: g.memberIds.length})); await b.commit();
  }
  $('stats').textContent = `${us.length} signed up, ${us.filter(u => !u.groupId).length} waiting, ${gs.length} groups.`;
  const phoneOf = m => (U[m.uid] || {}).phone || m.phone || '';
  const contact = p => p ? `<a href="tel:${esc(p)}">${esc(p)}</a> · <a href="${waUrl(p)}" target="_blank" rel="noopener">WhatsApp</a>` : '<span class="hint">no number saved</span>';
  $('glist').innerHTML = gs.map(g => {
    const lead = g.members.find(m => m.uid === g.leaderUid);
    return `<div class="card"><b>${esc(g.name)}</b> <small>${esc(g.slot)}</small>
      <p style="margin:.4em 0"><b>Leader:</b> ${lead ? esc(lead.name) + '<br>' + contact(phoneOf(lead)) : '<span class="hint">not set</span>'}</p>
      <details><summary>${g.members.length} people</summary>${g.members.map(m => `<div style="margin:.5em 0"><b>${esc(m.name)}</b>${m.uid === g.leaderUid ? ' <span class="tag">Leader</span>' : ''}<br>${contact(phoneOf(m))}</div>`).join('')}</details>
      <div class="row"><select data-ldr="${esc(g.id)}" aria-label="New leader">${g.members.map(m => `<option value="${esc(m.uid)}"${m.uid === g.leaderUid ? ' selected' : ''}${m.uid.startsWith('imp_') ? ' disabled' : ''}>${esc(m.name)}${m.uid.startsWith('imp_') ? ' (no account yet)' : ''}</option>`).join('')}</select><button data-setleader="${esc(g.id)}">Change leader</button></div>
      ${linkBox(g.id, g.meetLink)}${adminEditHtml(g, esc)}</div>`;
  }).join('');
  wireAdminEdit({db, say, reload: loadAdmin});
  await paintLogins({db, esc});
  paintMoveTools({db, say, esc, U, Gs, MAX_SIZE, reload: loadAdmin});
  paintWaiting({db, say, esc, U, Gs, MAX_SIZE, MIN_SIZE, reload: loadAdmin});
  paintDashboard({db, U, Gs, esc, MAX_SIZE, MIN_SIZE});
  if (me.email.toLowerCase() === SUPER) {
    const ad = (await getDocs(collection(db, 'admins'))).docs;
    $('alist').innerHTML = ad.map(d => `<div class="card row">${esc(d.id)}<button class="alt" data-rm="${esc(d.id)}">Remove</button></div>`).join('');
  }
}

// next free group number: highest number already used, so names never repeat (even after groups are deleted)
const nextNum = gs => gs.reduce((n, g) => { const m = /^Group (\d+)$/.exec(String(g.name || '').trim()); return Math.max(n, m ? +m[1] : 0); }, 0) + 1;

$('form').onclick = async () => {
  try {
    const us = (await getDocs(collection(db, 'users'))).docs.map(d => ({id: d.id, ...d.data()}));
    const gs = (await getDocs(collection(db, 'groups'))).docs.map(d => ({id: d.id, ...d.data()}));
    const acct = new Set(us.filter(u => !u.imported && u.phone).map(u => key(u.phone)));
    let pool = us.filter(u => !u.groupId && u.days?.length && u.times?.length && !(u.imported && acct.has(key(u.phone))));
    const ops = [], touched = new Set();
    const put = (g, u) => {
      g.members.push({uid: u.id, name: u.name, phone: u.phone || ''}); g.memberIds.push(u.id); u.groupId = g.id;
      ops.push(b => b.update(doc(db, 'users', u.id), {groupId: g.id}));
      pool = pool.filter(x => x !== u);
    };
    // 0. people who signed up on the site take over their imported spot (matched by phone number)
    for (const u of us) {
      if (u.imported || !u.phone) continue;
      const m = us.find(i => i.imported && i.groupId && key(i.phone) === key(u.phone));
      const g = m && gs.find(x => x.id === m.groupId); if (!g) continue;
      const g0 = u.groupId && gs.find(x => x.id === u.groupId);
      if (g0) { g0.members = g0.members.filter(x => x.uid !== u.id); g0.memberIds = g0.memberIds.filter(x => x !== u.id); if (g0.leaderUid === u.id) g0.leaderUid = g0.memberIds[0] || null; touched.add(g0); }
      g.members = g.members.map(x => x.uid === m.id ? {uid: u.id, name: u.name, phone: u.phone || ''} : x);
      g.memberIds = g.memberIds.map(x => x === m.id ? u.id : x);
      if (g.leaderUid === m.id) g.leaderUid = u.id;
      touched.add(g); u.groupId = g.id; m.groupId = null;
      ops.push(b => b.update(doc(db, 'users', u.id), {groupId: g.id}));
      ops.push(b => b.delete(doc(db, 'users', m.id)));
    }
    // 1. fill existing groups that still have space and share the slot
    for (const g of gs) for (const u of [...pool])
      if (g.members.length < MAX_SIZE && slotsOf(u).includes(g.slot)) { put(g, u); touched.add(g); }
    touched.forEach(g => ops.push(b => b.update(doc(db, 'groups', g.id), {members: g.members, memberIds: g.memberIds, leaderUid: g.leaderUid})));
    // 2. make new groups from the most popular slot until too few people are left
    let made = 0;
    while (true) {
      const c = {}; pool.forEach(u => slotsOf(u).forEach(s => c[s] = (c[s] || 0) + 1));
      const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
      if (!best || best[1] < MIN_SIZE) break;
      const slot = best[0];
      const mem = pool.filter(u => slotsOf(u).includes(slot)).sort((a, b) => LEVELS[a.level] - LEVELS[b.level]);
      const k = Math.ceil(mem.length / MAX_SIZE);
      const ng = Array.from({length: k}, () => { const ref = doc(collection(db, 'groups')); return {id: ref.id, ref, slot, members: [], memberIds: []}; });
      mem.forEach((u, i) => put(ng[i % k], u)); // dealing by level mixes levels in each group
      ng.forEach(g => {
        const l = us.find(u => g.memberIds.includes(u.id) && u.canLead === 'Yes');
        made++;
        ops.push(b => b.set(g.ref, {name: 'Group ' + (nextNum(gs) + made - 1), slot, members: g.members, memberIds: g.memberIds,
          leaderUid: l ? l.id : g.memberIds[0], meetLink: '', createdAt: serverTimestamp()}));
      });
    }
    for (let i = 0; i < ops.length; i += 400) { const b = writeBatch(db); ops.slice(i, i + 400).forEach(f => f(b)); await b.commit(); }
    say(`Done. ${made} new groups, ${pool.length} people still waiting.`);
    loadAdmin();
  } catch (err) { say(err.message, 1); }
};
// ---- import from Google Form (CSV) ----
const parseCSV = t => {
  const rows = []; let r = [], c = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { r.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; r.push(c); c = ''; rows.push(r); r = []; }
    else c += ch;
  }
  if (c || r.length) { r.push(c); rows.push(r); }
  return rows.filter(x => x.some(v => v.trim()));
};
$('imp').onclick = async () => {
  const f = $('csv').files[0]; if (!f) return say('Choose the CSV file first.', 1);
  try {
    await loadAdmin();
    const rows = parseCSV(await f.text()), h = rows[0].map(x => x.toLowerCase());
    const col = re => h.findIndex(x => re.test(x));
    const C = {name: col(/name/), phone: col(/whatsapp|phone|number|contact/), level: col(/level/), days: col(/day/), times: col(/time(?!stamp)/), lead: col(/lead/), commit: col(/commit/), email: col(/email/)};
    if (C.name < 0 || C.phone < 0 || C.days < 0 || C.times < 0) return say('Could not find the name, number, days or times columns.', 1);
    const acct = new Set(Object.values(U).filter(u => !u.imported && u.phone).map(u => key(u.phone)));
    const ops = []; let added = 0, skipped = 0;
    for (const r of rows.slice(1)) {
      const v = i => i < 0 ? '' : (r[i] || '').trim();
      const name = v(C.name), phone = v(C.phone), k = key(phone), id = 'imp_' + k;
      const days = DAYS.filter(d => v(C.days).toLowerCase().includes(d.toLowerCase()));
      const times = TIMES.filter(t => v(C.times).toLowerCase().includes(t.toLowerCase()));
      if (!name || k.length < 9 || !days.length || !times.length || /not sure|^no/i.test(v(C.commit)) || U[id] || acct.has(k)) { skipped++; continue; }
      const lv = v(C.level).toLowerCase(), ld = v(C.lead);
      ops.push(b => b.set(doc(db, 'users', id), {name, phone, imported: true, email: v(C.email), days, times, updatedAt: serverTimestamp(),
        level: lv.includes('some') ? 'Some experience' : lv.includes('comfort') ? 'Comfortable' : 'Beginner',
        canLead: /yes/i.test(ld) ? 'Yes' : /no/i.test(ld) ? 'No' : 'Maybe'}));
      U[id] = 1; added++;
    }
    for (let i = 0; i < ops.length; i += 400) { const b = writeBatch(db); ops.slice(i, i + 400).forEach(fn => fn(b)); await b.commit(); }
    say(`Imported ${added} people, skipped ${skipped}. Now tap Form groups now.`);
    loadAdmin();
  } catch (err) { say(err.message, 1); }
};
// ---- admin: give every group its own number (Group 1, Group 2, ...) in the order they were made ----
$('fixnames').onclick = async () => {
  try {
    const gs = (await getDocs(collection(db, 'groups'))).docs.filter(d => /^Group \d+$/.test(String(d.data().name || '').trim())).map(d => ({ref: d.ref, id: d.id, t: d.data().createdAt && d.data().createdAt.toMillis ? d.data().createdAt.toMillis() : 0}));
    gs.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
    for (let i = 0; i < gs.length; i += 400) { const b = writeBatch(db); gs.slice(i, i + 400).forEach((g, j) => b.update(g.ref, {name: 'Group ' + (i + j + 1)})); await b.commit(); }
    say(`Renamed ${gs.length} groups (groups with your own names were left alone).`); loadAdmin();
  } catch (err) { say(err.message, 1); }
};

$('mklog').onclick = async () => {
  $('mklog').disabled = true;
  try { await createLogins({db, say}); await loadAdmin(); } catch (err) { say(err.message, 1); }
  $('mklog').disabled = false;
};
$('exp').onclick = () => {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const lines = [['Group', 'Slot', 'Role', 'Name', 'Phone', 'From'].map(q).join(',')];
  Gs.forEach(g => g.members.forEach(m => lines.push([g.name, g.slot, g.leaderUid === m.uid ? 'Leader' : '', m.name, (U[m.uid] || {}).phone, (U[m.uid] || {}).imported ? 'form' : 'site'].map(q).join(','))));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], {type: 'text/csv'})); a.download = 'groups.csv'; a.click();
};
lucide.createIcons();

// ---- sections open and close when you tap their heading ----
['#ginfo .pad', '#tab-admin', '#addadm'].forEach(q => accordion(document.querySelector(q)));
