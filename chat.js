// "Seen by" for the group chat, private chats, message selection (reply, copy, forward, delete), the person sheet, photos, voice notes and documents.
import * as CFG from './firebase-config.js';
import {notifyChat, playSend, playReceive, pushOut} from './notify.js';
import {watchPresence, presenceText} from './presence.js';
import {doc, collection, setDoc, updateDoc, addDoc, deleteDoc, deleteField, writeBatch, serverTimestamp, query, where, orderBy, limitToLast, onSnapshot} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// A missing element (for example an old index.html) gets a harmless stand-in, so one missing piece can never blank the whole app.
const NOEL = new Proxy(function () {}, {
  get: (t, p) => p === Symbol.toPrimitive ? () => '' : p === 'children' ? [] : p === 'classList' ? {add() {}, remove() {}, toggle() {}, contains() { return false; }} : (p === 'dataset' || p === 'style') ? {} : (p === 'value' || p === 'textContent' || p === 'innerHTML') ? '' : p === 'hidden' ? true : NOEL,
  set: () => true, apply: () => NOEL});
const $ = id => document.getElementById(id) || NOEL;
// esc has a safe default so this file can load before startChat() hands in the app's own version
const escDef = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
let db, me, gid, members = [], say, esc = escDef, self = {name: '', phone: ''};
let people = {};                        // uid -> {name, phone} from the group's people list (always the newest number)
let extra = {};                         // people outside my group (saved contacts and private chats): uid -> {name, phone}
let onList = () => {};
export const onChange = f => { onList = f; };
export const setPeople = m => { extra = m || {}; };
const okName = n => { n = String(n || '').trim(); return n && n.toLowerCase() !== 'someone' ? n : ''; };   // "Someone" is only a stand-in, never a real name
const myName = () => okName(self.name) || okName((members.find(x => x.uid === me.uid) || {}).name) || okName(me && me.displayName) || okName(String((me && me.email) || '').split('@')[0]);
export const nameFor = uid => okName((who(uid) || {}).name);
const who = uid => {
  const m = members.find(x => x.uid === uid) || extra[uid], p = people[uid];
  return m && p && p.phone ? {...m, phone: p.phone} : m;
};
export function listData() {
  const now = Date.now(), live = {};
  Object.entries(last).forEach(([k, m]) => { if (!(m && m.exp && +m.exp <= now)) live[k] = m; });   // messages that disappeared are left out
  return {chats, last: live, reads, gid, me};
}
let subs = [], dmSub = null, other = null;
let presSub = null, presT = 0, pres = null;   // online / last seen of the person in the open private chat
let reads = {}, chats = {}, last = {}, marked = 0;
let pins = [], pinAt = 0, found = [], fi = -1, newCount = 0;
let stars = new Map(), typingG = {}, tAt = {g: 0, d: 0}, tTimer = 0;   // starred messages, who is typing in the group
let rec = null;                        // the voice note being recorded
let sel = new Set(), selBox = null;   // selected message ids, and the chat box they are in
let gDis = 0, gLead = null, isAdm = false;   // group disappearing time, the group leader, am I an admin
let DR = null, dmData = {};           // the private message I am replying to, and the private messages shown
const swept = new Set();              // expired messages already deleted from the database

const ms = t => t ? t.toMillis() : 0;
const pid = uid => [me.uid, uid].sort().join('_');
const clock = t => t ? t.toDate().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
let dmEv = {};                        // time of the last reaction in each private chat
let dmAt = null;                      // time of the last message in each private chat, so only new ones notify
const watching = () => !document.hidden && !$('tab-group').hidden && $('ginfo').hidden && $('dm').hidden;
const icons = () => { if (window.lucide) lucide.createIcons(); };
const FWD = '<div class="fwd"><i data-lucide="forward"></i>Forwarded</div>';
export const picHtml = m => (m.img && /^data:image\//.test(m.img))
  ? `<img class="pic" src="${esc(m.img)}" data-w="${+m.w || 0}" data-h="${+m.h || 0}" style="aspect-ratio:${+m.w || 4}/${+m.h || 3}" alt="Photo">` : '';
const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
export const audHtml = m => (m.aud && /^data:audio\//.test(m.aud))
  ? `<div class="vn" data-dur="${+m.dur || 0}"><button type="button" class="vplay" aria-label="Play voice note">▶</button><div class="vbar"><i></i></div><span>${fmt(+m.dur || 0)}</span><audio preload="none" src="${esc(m.aud)}"></audio></div>` : '';
const DOCS = {pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', csv: 'text/csv', rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation', zip: 'application/zip'};
const extOf = n => (String(n).split('.').pop() || '').toLowerCase();
const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
export const docHtml = m => (m.doc && /^data:/.test(m.doc) && m.dn)
  ? `<div class="doc" role="button" tabindex="0" data-src="${esc(m.doc)}" data-name="${esc(m.dn)}" data-size="${+m.ds || 0}"><span class="di"><i data-lucide="file-text"></i></span><span class="dt"><span class="dn">${esc(m.dn)}</span><span class="ds">${esc(extOf(m.dn).toUpperCase() || 'FILE')} · ${kb(+m.ds || 0)}</span></span><i data-lucide="download"></i></div>` : '';

// ---- day headers ("Today", "Yesterday"), reactions, "edited" ----
// ---- link previews: first link in a text message. Title and picture come from the free microlink.io service and are remembered on this phone. ----
const URLRE = /https?:\/\/[^\s<]*[^\s<.,;:!?)\]]/;
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u.slice(0, 40); } };
// ---- *bold*, _italic_ and ~strike~ (like WhatsApp), plus clickable links. Links are never formatted. ----
const FMT = [['*', 'b'], ['_', 'i'], ['~', 's']].map(([ch, tag]) => {
  const x = '\\' + ch;
  return [new RegExp('(^|[\\s(>])' + x + '([^\\s' + x + '](?:[^\\n' + x + ']*[^\\s' + x + '])?)' + x + '(?=$|[\\s.,;:!?)<])', 'g'), tag];
});
const URLALL = /(https?:\/\/[^\s<]*[^\s<.,;:!?)\]])/g;
const fmtText = h => FMT.reduce((s, [re, t]) => s.replace(re, (m, a, b) => a + '<' + t + '>' + b + '</' + t + '>'), h);
export const rich = text => esc(String(text == null ? '' : text).replace(/\s*\u27E6[qnt](?::[A-Za-z0-9]{10,40})?\u27E7\s*$/, '')).split(URLALL).map((p, i) => i % 2 ? `<a href="${p}" target="_blank" rel="noopener">${p}</a>` : fmtText(p)).join('');
export const lpHtml = m => { const u = m.text && (String(m.text).match(URLRE) || [])[0]; return u ? `<div class="lp" data-u="${esc(u)}"><span class="lh">${esc(hostOf(u))}</span></div>` : ''; };
let lpc = {}; try { lpc = JSON.parse(localStorage.getItem('sg-lp') || '{}'); } catch (e) {}
const lpBusy = new Set();
const fillLp = (el, d) => {
  const h = hostOf(el.dataset.u);
  el.innerHTML = (d.img ? `<img src="${esc(d.img)}" alt="" loading="lazy">` : '') + (d.title ? `<span class="lt">${esc(d.title)}</span>` : '') + (d.desc ? `<span class="ld">${esc(d.desc)}</span>` : '') + `<span class="lh">${esc(h)}</span>`;
};
export function hydrateLinks(root) {
  root.querySelectorAll('.lp[data-u]').forEach(el => {
    const u = el.dataset.u;
    if (lpc[u]) return fillLp(el, lpc[u]);
    if (lpBusy.has(u)) return; lpBusy.add(u);
    fetch('https://api.microlink.io/?url=' + encodeURIComponent(u)).then(r => r.json()).then(j => {
      const d = (j && j.data) || {};
      lpc[u] = {title: String(d.title || '').slice(0, 100), desc: String(d.description || '').slice(0, 140), img: d.image && /^https:\/\//.test(d.image.url || '') ? d.image.url : ''};
      const k = Object.keys(lpc); if (k.length > 150) k.slice(0, k.length - 150).forEach(x => delete lpc[x]);
      try { localStorage.setItem('sg-lp', JSON.stringify(lpc)); } catch (e) {}
      document.querySelectorAll('.lp[data-u]').forEach(x => { if (x.dataset.u === u) fillLp(x, lpc[u]); });
    }).catch(() => {});
  });
}
document.addEventListener('click', e => { const c = e.target.closest('.lp'); if (c && !sel.size) window.open(c.dataset.u, '_blank', 'noopener'); });

export const stkHtml = m => (typeof m.stk === 'string' && m.stk) ? (([e, t]) => `<div class="stk" data-s="${esc(m.stk)}"><span>${esc(e)}</span>${t ? `<em>${esc(t)}</em>` : ''}</div>`)(m.stk.split('|')) : '';
// ---- @mentions: "@Full Name" of a group member is highlighted (yours stands out) ----
export const mentionHtml = html => {
  if (html.indexOf('@') < 0) return html;
  html = html.replace(/(^|\s)(@everyone)(?=$|[\s.,;:!?])/gi, (x, sp, tag) => sp + '<span class="mn me">' + tag + '</span>');
  const mine = ((members.find(m => m.uid === (me && me.uid)) || {}).name || '').trim();
  [...new Set(members.map(m => String(m.name || '').trim()).filter(Boolean))].sort((a, b) => b.length - a.length).forEach(n => {
    const e = esc(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    html = html.replace(new RegExp('(^|\\s)(@' + e + ')(?=$|[\\s.,;:!?])', 'g'), (x, sp, tag) => sp + '<span class="mn' + (n === mine ? ' me' : '') + '">' + tag + '</span>');
  });
  return html;
};
const dayName = t => {
  const d = new Date(t), n = new Date(), k = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), diff = Math.round((k(n) - k(d)) / 864e5);
  return diff <= 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString([], {weekday: 'long', day: 'numeric', month: 'short'});
};
export const dayHtml = (prev, cur) => !cur || (prev && new Date(prev).toDateString() === new Date(cur).toDateString()) ? '' : `<div class="day"><span>${esc(dayName(cur))}</span></div>`;
const rxCache = {};                     // message id -> {uid: emoji}
export const rxHtml = (id, m) => {
  const r = rxCache[id] = (m.rx && typeof m.rx === 'object') ? m.rx : {}, by = {};
  Object.values(r).forEach(e => { if (typeof e === 'string' && e) by[e] = (by[e] || 0) + 1; });
  const list = Object.entries(by); if (!list.length) return '';
  return `<div class="rx">${list.map(([e, n]) => `<span class="rxc${r[me.uid] === e ? ' mine' : ''}" data-id="${esc(id)}" data-e="${esc(e)}">${esc(e)}${n > 1 ? `<i>${n}</i>` : ''}</span>`).join('')}</div>`;
};
const waUrl = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '233' + d.slice(1); return 'https://wa.me/' + d; };

export function stopChat() {
  subs.forEach(f => f()); subs = []; closeDm(); cancelRec();
  stars = new Map(); typingG = {}; clearTimeout(tTimer);
  reads = {}; chats = {}; last = {}; marked = 0; pins = []; pinAt = 0; newCount = 0; gDis = 0; gLead = null; closeSearch(); paintPins(); paintDown();
}

export function startChat(ctx) {
  stopChat();
  ({db, me, gid, members, say, esc} = ctx); isAdm = !!ctx.isAdmin;
  self = ctx.self || self; people = ctx.people || {};
  if (gid) {
    subs.push(onSnapshot(collection(db, 'groups', gid, 'reads'), s => {
      reads = Object.fromEntries(s.docs.map(d => [d.id, ms(d.data({serverTimestamps: 'estimate'}).at)]));
      paintSeen(); onList();
    }, e => say(e.message, 1)));
    subs.push(onSnapshot(collection(db, 'groups', gid, 'pins'), s => {
      pins = s.docs.map(d => ({id: d.id, ...d.data({serverTimestamps: 'estimate'})})).sort((a, b) => ms(a.at) - ms(b.at));
      pinAt = pins.length - 1; paintPins(); paintSel();
    }, e => say(e.message, 1)));
  }
  subs.push(onSnapshot(collection(db, 'users', me.uid, 'stars'), s => {
    stars = new Map(s.docs.map(d => [d.id, d.data({serverTimestamps: 'estimate'})]));
    paintStars(); paintStarView();
  }, e => say(e.message, 1)));
  if (gid) subs.push(onSnapshot(collection(db, 'groups', gid, 'typing'), s => {
    typingG = Object.fromEntries(s.docs.map(d => [d.id, d.data({serverTimestamps: 'estimate'}).at]));
    paintTyping();
  }, () => {}));
  if (gid) subs.push(onSnapshot(doc(db, 'groups', gid), s => { const d = s.data() || {}; gDis = +d.disap || 0; gLead = d.leaderUid || null; paintDis(); }, () => {}));
  subs.push(onSnapshot(query(collection(db, 'dms'), where('members', 'array-contains', me.uid)), s => {
    chats = Object.fromEntries(s.docs.map(d => [d.id, d.data({serverTimestamps: 'estimate'})]));
    const atOf = v => v && v.at && v.at.toMillis ? v.at.toMillis() : 0;
    const evOf = v => v && v.ev && v.ev.at && v.ev.at.toMillis ? v.ev.at.toMillis() : 0;
    if (dmAt) s.docChanges().forEach(c => {          // a new private message from someone else: notify when you are not looking at that chat
      const d = chats[c.doc.id];
      if (!d) return;
      const nm = nameFor(d.by) || okName((d.nm || {})[d.by]) || 'New message';
      if (d.by && d.by !== me.uid && atOf(d) > (dmAt[c.doc.id] || 0)) {
        if (!(other && c.doc.id === pid(other) && watching())) notifyChat(nm, d.lt || 'New message', 'dm-' + c.doc.id);
        else playReceive();
      }
      const ev = d.ev;    // somebody reacted to one of my messages
      if (ev && ev.by && ev.by !== me.uid && ev.to === me.uid && ev.e && evOf(d) > (dmEv[c.doc.id] || 0)) {
        const en = nameFor(ev.by) || okName((d.nm || {})[ev.by]) || 'Someone';
        if (!(other && c.doc.id === pid(other) && watching())) notifyChat(en, 'Reacted ' + ev.e + ' to your message' + (ev.t ? ': ' + ev.t : ''), 'rx-' + c.doc.id);
        else playReceive();
      }
    });
    dmAt = Object.fromEntries(Object.entries(chats).map(([k, v]) => [k, atOf(v)]));
    dmEv = Object.fromEntries(Object.entries(chats).map(([k, v]) => [k, evOf(v)]));
    paintDots(); paintDmSeen(); markDm(); paintTyping(); paintDmHead();
  }, e => say(e.message, 1)));
}

// ---- "deleted for me" is remembered on this phone ----
const hidKey = () => 'sg-hidden-' + (me ? me.uid : '');
const hidden = () => { try { return new Set(JSON.parse(localStorage.getItem(hidKey()) || '[]')); } catch (e) { return new Set(); } };
const hide = ids => { const h = hidden(); ids.forEach(i => h.add(i)); try { localStorage.setItem(hidKey(), JSON.stringify([...h].slice(-2000))); } catch (e) {} };
function applyHidden(box) {
  const h = hidden(); if (!h.size) return;
  box.querySelectorAll('.m[data-id]').forEach(el => { if (h.has(el.dataset.id)) el.remove(); });
}

// ---- group "Seen by" ----
export function groupMessages(map) {
  last = map; applyHidden($('msgs')); sweep(); paintSel(); hydrateLinks($('msgs')); paintStars(); icons(); markRead(); paintSeen(); paintPins(); paintDown(); if (!$('sbar').hidden) runSearch(true); onList();
}

export function markRead() {
  if (!gid || !watching()) return;
  const newest = Math.max(0, ...Object.values(last).filter(m => m.uid !== me.uid).map(m => ms(m.createdAt)));
  if (newest <= marked) return;   // only write when there is something new
  marked = newest;
  setDoc(doc(db, 'groups', gid, 'reads', me.uid), {at: serverTimestamp()}).catch(e => say(e.message, 1));
}

const seenBy = m => members.filter(x => x.uid !== me.uid && (reads[x.uid] || 0) >= ms(m.createdAt)).map(x => x.name);

function paintSeen() {
  document.querySelectorAll('#msgs .m.me').forEach(el => {
    const m = last[el.dataset.id]; if (!m) return;
    const names = seenBy(m);
    let s = el.querySelector('.seen');
    if (!s) { s = document.createElement('span'); s.className = 'seen'; el.querySelector('small').append(s); }
    s.textContent = names.length ? ' ✓✓ Seen by ' + names.length : ' ✓';
    s.dataset.names = names.join(', ');
  });
}

// ---- private chats ----
const unread = c => c && c.by !== me.uid && ms(c.at) > ms((c.seen || {})[me.uid]);

export function paintDots() {
  let any = false;
  document.querySelectorAll('[data-dm]').forEach(b => {
    const u = unread(chats[pid(b.dataset.dm)]);
    b.classList.toggle('new', !!u); any = any || u;
  });
  $('ghead').classList.toggle('new', any);
  document.querySelector('#nav [data-tab=chats]').classList.toggle('new', any);
  onList();
}

export function openDm(uid, info) {
  const isSelf = !!me && uid === me.uid;   // "You (notes)": a private chat with yourself
  if (!isSelf && !who(uid) && info) extra[uid] = info;
  const w = isSelf ? {name: 'You (notes)', phone: ''} : who(uid); if (!w) return;
  closeDm(); other = uid;
  $('dmname').textContent = w.name; paintDmHead(); $('dm').hidden = false; $('dmmsgs').innerHTML = ''; syncMic();
  paintTyping();
  if (!isSelf) { presSub = watchPresence(uid, p => { pres = p; paintDmHead(); }); presT = setInterval(paintDmHead, 30000); }
  dmSub = onSnapshot(query(collection(db, 'dms', pid(uid), 'messages'), orderBy('createdAt'), limitToLast(100)), s => {
    let prev = 0;
    dmData = Object.fromEntries(s.docs.map(d => [d.id, d.data({serverTimestamps: 'estimate'})]));
    $('dmmsgs').innerHTML = s.docs.map(d => {
      const m = d.data({serverTimestamps: 'estimate'}), mine = m.uid === me.uid, t = ms(m.createdAt), day = dayHtml(prev, t); if (t) prev = t;
      if (m.deleted === true) return day + `<div class="m ${mine ? 'me' : ''} del" data-id="${d.id}" data-uid="${esc(m.uid)}" data-at="${t}"><span class="gone">🚫 This message was deleted</span><small>${clock(m.createdAt)}<span class="seen"></span></small></div>`;
      return day + `<div class="m ${mine ? 'me' : ''}${m.stk ? ' st' : ''}" data-id="${d.id}" data-uid="${esc(m.uid)}" data-at="${t}" data-exp="${+m.exp || ''}">${m.fwd ? FWD : ''}${dq(m)}${stkHtml(m)}${picHtml(m)}${audHtml(m)}${docHtml(m)}${m.text ? `<p>${rich(m.text)}</p>` : ''}${lpHtml(m)}${rxHtml(d.id, m)}<small>${m.exp ? '⏳ ' : ''}${m.edited === true ? 'edited · ' : ''}${clock(m.createdAt)}<span class="seen"></span></small></div>`;
    }).join('');
    applyHidden($('dmmsgs')); sweep(); paintSel(); hydrateLinks($('dmmsgs')); paintStars(); icons();
    paintDmSeen(); markDm(); $('dmmsgs').scrollTop = 1e9;
  }, e => say(e.message, 1));
}

const dq = m => m.replyTo && m.replyTo.mid ? `<div class="q" data-to="${esc(m.replyTo.mid)}"><b>${esc(m.replyTo.name)}</b><span>${esc(m.replyTo.text)}</span></div>` : '';
function closeDm() { cancelRec(); clearSel(); DR = null; $('drbar').hidden = true; dmData = {}; if (dmSub) dmSub(); dmSub = null; if (presSub) presSub(); presSub = null; clearInterval(presT); presT = 0; pres = null; other = null; $('dm').hidden = true; }

function paintDmSeen() {
  if (!other || other === me.uid) return;
  const at = ms(((chats[pid(other)] || {}).seen || {})[other]);
  document.querySelectorAll('#dmmsgs .m.me').forEach(el => { const s = el.querySelector('.seen'); if (s) s.textContent = at >= +el.dataset.at ? ' ✓✓ Seen' : ' ✓'; });
}

function markDm() {
  if (!other || document.hidden || !unread(chats[pid(other)])) return;
  updateDoc(doc(db, 'dms', pid(other)), {['seen.' + me.uid]: serverTimestamp()}).catch(e => say(e.message, 1));
}

// one place that writes a private message, and one for the group
async function putDm(uid, data) {
  const id = pid(uid), b = writeBatch(db);
  const ex = expField(uid), lt = ex.exp ? '⏳ Disappearing message' : String(data.text || (data.stk ? '🙂 Sticker' : data.img ? '📷 Photo' : data.aud ? '🎤 Voice message' : data.doc ? '📄 ' + data.dn : '')).slice(0, 80);
  b.set(doc(db, 'dms', id), {members: id.split('_'), by: me.uid, at: serverTimestamp(), lt, nm: {[me.uid]: myName() || 'Someone'}, ph: {[me.uid]: self.phone || ''}}, {merge: true});
  playSend();
  b.set(doc(collection(db, 'dms', id, 'messages')), {uid: me.uid, createdAt: serverTimestamp(), ...ex, ...data});
  await b.commit();
  if (uid !== me.uid) pushOut({k: 'msg', t: 'dm', to: uid, text: lt});
}
const snip = d => String(d.text || (d.stk ? '🙂 Sticker' : d.img ? '📷 Photo' : d.aud ? '🎤 Voice message' : d.doc ? '📄 ' + (d.dn || 'Document') : d.poll ? '📊 ' + (d.poll.q || 'Poll') : 'New message')).slice(0, 100);
function putGroup(data) {
  playSend();
  const mine = members.find(m => m.uid === me.uid);
  const ex = expField('group');
  const p = addDoc(collection(db, 'groups', gid, 'messages'), {uid: me.uid, name: mine ? mine.name : 'Me', createdAt: serverTimestamp(), ...ex, ...data});
  p.then(() => pushOut({k: 'msg', t: 'group', gid, text: ex.exp ? '⏳ Disappearing message' : snip(data), reply: data.replyTo ? data.replyTo.mid : ''})).catch(() => {});
  return p;
}

$('dmsend').onsubmit = async e => {
  e.preventDefault();
  const text = $('dmtext').value.trim(); if (!text || !other) return;
  $('dmtext').value = '';
  const data = {text: text.slice(0, 1000)};
  if (DR) { data.replyTo = DR; stopDmReply(); }
  try { await putDm(other, data); } catch (err) { say(err.message, 1); }
};
$('dmback').onclick = () => { closeDm(); markRead(); };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-dm]'); if (b) return openDm(b.dataset.dm);
  const s = e.target.closest('#msgs .seen'); if (s && s.dataset.names) say('Seen by ' + s.dataset.names);
});
document.addEventListener('visibilitychange', () => { markRead(); markDm(); });

// ---- selecting messages (works in the group chat and in private chats) ----
const textOf = el => (el.querySelector('p') || {}).textContent || '';
const label = el => textOf(el) || (el.querySelector('.gone') ? '🚫 Deleted message' : el.querySelector('.stk') ? '🙂 Sticker' : el.querySelector('.vn') ? '🎤 Voice message' : el.querySelector('.doc') ? '📄 ' + el.querySelector('.doc').dataset.name : el.querySelector('.poll') ? '📊 ' + el.querySelector('.pq').textContent : '📷 Photo');
const ordered = () => selBox ? [...selBox.querySelectorAll('.m.sel')] : [];
const path = box => box.id === 'msgs' ? ['groups', gid, 'messages'] : ['dms', pid(other), 'messages'];

function paintSel() {
  if (selBox) {
    const live = new Set([...selBox.querySelectorAll('.m[data-id]')].map(e => e.dataset.id));
    [...sel].forEach(i => { if (!live.has(i)) sel.delete(i); });
  }
  document.querySelectorAll('.m.sel').forEach(el => el.classList.remove('sel'));
  if (selBox) sel.forEach(i => { const el = selBox.querySelector(`.m[data-id="${CSS.escape(i)}"]`); if (el) el.classList.add('sel'); });
  if (!sel.size) selBox = null;
  document.body.classList.toggle('selecting', sel.size > 0);
  $('selbar').hidden = !sel.size;
  $('selcount').textContent = sel.size;
  const one = sel.size === 1 && selBox && selBox.id === 'msgs', any1 = sel.size === 1 && !!selBox;
  const el1 = sel.size === 1 && selBox ? selBox.querySelector(`.m[data-id="${CSS.escape([...sel][0])}"]`) : null;
  const dead = !!(el1 && el1.classList.contains('del'));
  $('selreply').hidden = !any1 || dead; $('selpin').hidden = !one || dead;
  $('selreact').hidden = !el1 || dead; $('qr').hidden = !el1 || dead;
  $('selinfo').hidden = !(el1 && !dead && el1.classList.contains('me'));
  $('selstar').hidden = dead;
  if (sel.size) $('qr').style.top = ($('selbar').offsetHeight + 6) + 'px';
  if (sel.size !== 1) clearPart();
  $('seledit').hidden = !(el1 && el1.classList.contains('me') && el1.querySelector('p') && !el1.querySelector('img.pic, .vn, .doc'));
  if (one) { const was = pins.some(p => p.id === [...sel][0]); $('selpin').innerHTML = `<i data-lucide="${was ? 'pin-off' : 'pin'}"></i>`; $('selpin').setAttribute('aria-label', was ? 'Unpin message' : 'Pin message'); icons(); }
}
// ---- copy only part of a message: select the message, tap a word in its text, drag the handles ----
let part = '', partHint = false;
function clearPart() {
  part = '';
  document.querySelectorAll('.m p.txsel').forEach(p => p.classList.remove('txsel'));
  const g = window.getSelection && getSelection(); if (g && g.rangeCount) g.removeAllRanges();
}
function pointNode(x, y) {
  if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); return r ? {n: r.startContainer, o: r.startOffset} : null; }
  if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); return c ? {n: c.offsetNode, o: c.offset} : null; }
  return null;
}
function pickWord(p, x, y) {
  const c = pointNode(x, y); if (!c || c.n.nodeType !== 3 || !p.contains(c.n)) return false;
  const t = c.n.textContent, w = /[\p{L}\p{N}_'’-]/u;
  let s = Math.min(c.o, t.length), e = s;
  if (!w.test(t[s] || '') && w.test(t[s - 1] || '')) { s--; e--; }       // tapped just after a word
  while (s > 0 && w.test(t[s - 1])) s--;
  while (e < t.length && w.test(t[e])) e++;
  if (s === e) return false;
  const r = document.createRange(); r.setStart(c.n, s); r.setEnd(c.n, e);
  p.classList.add('txsel');
  const g = getSelection(); g.removeAllRanges(); g.addRange(r); part = g.toString();
  return true;
}
document.addEventListener('selectionchange', () => {
  if (sel.size !== 1) return;
  const el = ordered()[0], p = el && el.querySelector('p'), g = getSelection();
  if (p && g && !g.isCollapsed && p.contains(g.anchorNode) && p.contains(g.focusNode)) part = g.toString();
});
function clearSel() { sel.clear(); selBox = null; paintSel(); }
function pick(el, box) {
  if (selBox && selBox !== box) sel.clear();
  selBox = box;
  const id = el.dataset.id; sel.has(id) ? sel.delete(id) : sel.add(id);
  paintSel();
}

let lp = null, lpAt = 0;
const cancelLp = () => { if (lp) clearTimeout(lp.timer); lp = null; };
function wire(box) {
  // press and hold a message to select it
  box.addEventListener('touchstart', e => {
    const el = e.target.closest('.m[data-id]'); if (!el || part) return;
    const a = e.target.closest('a[href]');
    if (a && sel.size) return;
    const t = e.touches[0];
    cancelLp();
    lp = {x: t.clientX, y: t.clientY, timer: setTimeout(() => {
      lp = null; lpAt = Date.now();
      if (navigator.vibrate) navigator.vibrate(20);
      if (a) return openLink(a.href);
      if (!el.classList.contains('sel')) pick(el, box);
      if (!partHint && sel.size === 1 && textOf(el).length > 60) { partHint = true; say('Tap a word, then drag the handles to copy just part of it.'); }
    }, a ? 500 : 450)};
  }, {passive: true});
  box.addEventListener('touchmove', e => {
    if (!lp) return; const t = e.touches[0];
    if (Math.abs(t.clientX - lp.x) > 10 || Math.abs(t.clientY - lp.y) > 10) cancelLp();
  }, {passive: true});
  box.addEventListener('touchend', cancelLp); box.addEventListener('touchcancel', cancelLp);
  // right click on a computer, or the phone's own long press
  box.addEventListener('contextmenu', e => {
    const el = e.target.closest('.m[data-id]'); if (!el) return;
    e.preventDefault();
    const a = e.target.closest('a[href]');
    if (a && !sel.size) { if (Date.now() - lpAt > 800) openLink(a.href); lpAt = Date.now(); return; }
    if (Date.now() - lpAt > 800 && !el.classList.contains('sel')) pick(el, box);
  });
  // while selecting, a tap adds or removes a message; otherwise a tap on a name opens the person sheet
  box.addEventListener('click', e => {
    if (Date.now() - lpAt < 700) { e.preventDefault(); e.stopPropagation(); return; }
    const el = e.target.closest('.m[data-id]');
    if (sel.size) {
      if (el) {
        e.preventDefault(); e.stopPropagation();
        const p = e.target.closest('p');
        if (sel.size === 1 && el.classList.contains('sel') && p && p.parentNode === el && !e.target.closest('a') && pickWord(p, e.clientX, e.clientY)) return;
        pick(el, box);
      }
      return;
    }
    const who = e.target.closest('.who');
    if (who) { e.stopPropagation(); openPerson(who.dataset.uid); }
  }, true);
}
wire($('msgs')); wire($('dmmsgs'));

$('selx').onclick = clearSel;
$('selreply').onclick = () => {
  const id = [...sel][0], isG = !!selBox && selBox.id === 'msgs'; clearSel();
  if (isG) document.dispatchEvent(new CustomEvent('msg-reply', {detail: id})); else startDmReply(id);
};

// ---- long-press a link: copy it or open it in the browser ----
let lkUrl = '';
function openLink(u) {
  lkUrl = u; $('lkurl').textContent = u; $('lksheet').hidden = false;
}
$('lkopen').onclick = () => { $('lksheet').hidden = true; window.open(lkUrl, '_blank', 'noopener'); };
$('lkcopy').onclick = async () => { $('lksheet').hidden = true; await copyText(lkUrl); say('Link copied.'); };
$('lkno').onclick = () => { $('lksheet').hidden = true; };

// copy
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); }
  catch (e) {
    const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0';
    document.body.append(a); a.select(); try { document.execCommand('copy'); } catch (x) {} a.remove();
  }
}
$('selcopy').onclick = async () => {
  const els = ordered(); if (!els.length) return;
  if (els.length === 1 && part.trim()) { const t = part; await copyText(t); clearSel(); say('Copied.'); return; }
  const t = els.length === 1 ? label(els[0]) : els.map(el => {
    const w = el.classList.contains('me') ? 'You' : ((el.querySelector('.who') || {}).textContent || $('dmname').textContent);
    return w + ': ' + label(el);
  }).join('\n');
  await copyText(t); clearSel(); say('Copied.');
};

// forward
let fwdItems = [], fwdTo = new Set();
const itemOf = el => {
  const i = el.querySelector('img.pic'), a = el.querySelector('.vn audio'), d = el.querySelector('.doc'), k = el.querySelector('.stk');
  return {stk: k ? k.dataset.s : '', text: textOf(el), img: i ? i.src : '', w: i ? +i.dataset.w : 0, h: i ? +i.dataset.h : 0, aud: a ? a.getAttribute('src') : '', dur: a ? +a.closest('.vn').dataset.dur : 0,
    doc: d ? d.dataset.src : '', dn: d ? d.dataset.name : '', ds: d ? +d.dataset.size : 0};
};
const payOf = x => ({text: x.text.slice(0, 1000), fwd: true, ...(x.stk ? {stk: x.stk} : {}), ...(x.img ? {img: x.img, w: x.w || 4, h: x.h || 3} : {}), ...(x.aud ? {aud: x.aud, dur: x.dur || 1} : {}), ...(x.doc ? {doc: x.doc, dn: x.dn, ds: x.ds || 1} : {})});
$('selfwd').onclick = () => {
  fwdItems = ordered().map(itemOf).filter(x => x.text || x.img || x.aud || x.doc || x.stk); if (!fwdItems.length) return say('That message cannot be forwarded.', 1);
  fwdTo.clear();
  const t = gid ? [{id: 'group', name: $('gname').textContent || 'Group chat', sub: 'Group chat'}] : [];
  const seen = new Set();
  [...members, ...Object.entries(extra).map(([uid, v]) => ({uid, ...v}))].forEach(m => { if (m.uid !== me.uid && !String(m.uid).startsWith('imp_') && !seen.has(m.uid)) { seen.add(m.uid); t.push({id: m.uid, name: m.name, sub: 'Private chat'}); } });
  $('fwdlist').innerHTML = t.map(x => `<button type="button" class="pick" data-to="${esc(x.id)}"><span class="av">${x.id === 'group' ? '<i data-lucide="users"></i>' : esc((x.name || '?').trim().charAt(0).toUpperCase())}</span><span class="grow"><b>${esc(x.name)}</b><small>${x.sub}</small></span><span class="tick"><i data-lucide="check"></i></span></button>`).join('');
  $('fwdgo').disabled = true; $('fwd').hidden = false; icons();
};
$('fwdlist').onclick = e => {
  const b = e.target.closest('.pick'); if (!b) return;
  const id = b.dataset.to;
  if (fwdTo.has(id)) fwdTo.delete(id);
  else if (fwdTo.size < 5) fwdTo.add(id);
  else say('Pick up to 5 chats.', 1);
  b.classList.toggle('on', fwdTo.has(id)); $('fwdgo').disabled = !fwdTo.size;
};
$('fwdgo').onclick = async () => {
  const to = [...fwdTo], items = fwdItems.slice();
  $('fwd').hidden = true; clearSel();
  try {
    for (const t of to) for (const x of items) {
      if (t === 'group') await putGroup(payOf(x));
      else await putDm(t, payOf(x));
    }
    say(to.length > 1 ? 'Forwarded to ' + to.length + ' chats.' : 'Forwarded.');
  } catch (err) { say(err.message, 1); }
};

// delete
$('seldel').onclick = () => {
  const els = ordered(); if (!els.length) return;
  $('dlgtitle').textContent = els.length > 1 ? 'Delete ' + els.length + ' messages?' : 'Delete message?';
  $('dlgall').hidden = !els.every(el => el.classList.contains('me'));
  $('dlg').hidden = false;
};
$('dlgno').onclick = () => $('dlg').hidden = true;
$('dlgme').onclick = () => {
  const ids = [...sel], box = selBox; $('dlg').hidden = true; clearSel();
  hide(ids); applyHidden(box); say('Deleted for you.');
};
$('dlgall').onclick = async () => {
  const ids = [...sel], p = selBox ? path(selBox) : null; $('dlg').hidden = true; clearSel();
  if (!p) return;
  const gone = () => ({text: '', deleted: true, img: deleteField(), w: deleteField(), h: deleteField(), aud: deleteField(), dur: deleteField(), doc: deleteField(), dn: deleteField(), ds: deleteField(), stk: deleteField(), rx: deleteField(), replyTo: deleteField(), fwd: deleteField(), edited: deleteField(), poll: deleteField(), votes: deleteField()});
  try { await Promise.all(ids.map(i => updateDoc(doc(db, ...p, i), gone()))); say('Deleted for everyone.'); }
  catch (err) { say(err.message, 1); }
};

// ---- tap a person's name: message in the app, WhatsApp, or call ----
let pUid = null;
function openPerson(uid) {
  const m = who(uid); if (!m || uid === me.uid) return;
  pUid = uid;
  const ph = m.phone || '';
  $('pav').textContent = (m.name || '?').trim().charAt(0).toUpperCase();
  $('pname').textContent = m.name; $('pphone').textContent = ph || 'No phone number saved';
  $('pdm').hidden = String(uid).startsWith('imp_') || other === uid;
  $('pwa').hidden = !ph; $('pwa').href = ph ? waUrl(ph) : '#';
  $('pcall').hidden = !ph; $('pcall').href = ph ? 'tel:' + ph : '#';
  $('pdis').hidden = other !== uid;
  $('psheet').hidden = false; icons();
}
$('pdm').onclick = () => { $('psheet').hidden = true; openDm(pUid); };
$('pwa').onclick = $('pcall').onclick = () => setTimeout(() => $('psheet').hidden = true, 200);
$('dmhead').onclick = () => { if (other) openPerson(other); };
['fwd', 'dlg', 'psheet'].forEach(id => $(id).addEventListener('click', e => { if (e.target.id === id) $(id).hidden = true; }));

// ---- documents: pick a file and send it (kept inside the message, so files must be small) ----
const MAXDOC = 450 * 1024;
const fdoc = document.createElement('input');
fdoc.type = 'file'; fdoc.hidden = true; fdoc.accept = Object.keys(DOCS).map(x => '.' + x).join(',');
document.body.append(fdoc);

// ---- photos: attach menu, camera, gallery, preview, full-screen view ----
// Photos are shrunk on the phone and stored inside the message, so no Firebase Storage is needed.
export const shrink = file => new Promise((ok, no) => {
  const url = URL.createObjectURL(file), im = new Image();
  im.onerror = () => { URL.revokeObjectURL(url); no(new Error('bad image')); };
  im.onload = () => {
    URL.revokeObjectURL(url);
    const c = document.createElement('canvas'), x = c.getContext('2d');
    let s = Math.min(1, 960 / Math.max(im.naturalWidth, im.naturalHeight)), q = 0.6, out = '', w = 0, h = 0;
    for (let i = 0; i < 8; i++) {
      w = Math.max(1, Math.round(im.naturalWidth * s)); h = Math.max(1, Math.round(im.naturalHeight * s));
      c.width = w; c.height = h;
      x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(im, 0, 0, w, h);
      out = c.toDataURL('image/jpeg', q);
      if (out.length < 210000) break;      // about 150 KB of picture
      q = Math.max(0.4, q - 0.07); s *= 0.85;
    }
    out.length < 600000 ? ok({img: out, w, h}) : no(new Error('too big'));
  };
  im.src = url;
});

let att = null, attTo = 'group';           // the photo waiting in the preview, and who it is for
const openAttach = to => { if (to !== 'group' && !to) return; attTo = to; $('apoll').hidden = to !== 'group'; $('asheet').hidden = false; icons(); };
$('attach').onclick = () => openAttach('group');
$('dmattach').onclick = () => openAttach(other);
$('acam').onclick = () => { $('asheet').hidden = true; $('fcam').click(); };
$('agal').onclick = () => { $('asheet').hidden = true; $('fgal').click(); };
$('adoc').onclick = () => { $('asheet').hidden = true; fdoc.click(); };
[$('fcam'), $('fgal')].forEach(inp => inp.onchange = async () => {
  const f = inp.files[0]; inp.value = ''; if (!f) return;
  try {
    att = {to: attTo, ...(await shrink(f))};
    $('pvimg').src = att.img; $('pvcap').value = ''; $('pv').hidden = false; icons();
  } catch (err) { say('Could not use that photo. Try another one.', 1); }
});
$('pvno').onclick = () => { att = null; $('pv').hidden = true; };
$('pvsend').onclick = async () => {
  if (!att) return;
  const a = att, text = $('pvcap').value.trim().slice(0, 1000), data = {text, img: a.img, w: a.w, h: a.h};
  att = null; $('pv').hidden = true;
  try { a.to === 'group' ? await putGroup(data) : await putDm(a.to, data); }
  catch (err) { say(err.message, 1); }
};
$('pvcap').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('pvsend').click(); } });
document.addEventListener('click', e => {
  const i = e.target.closest('img.pic'); if (!i) return;
  $('vimg').src = i.src; $('viewer').hidden = false;
});
$('viewer').onclick = () => { $('viewer').hidden = true; $('vimg').removeAttribute('src'); };
['asheet', 'pv'].forEach(id => $(id).addEventListener('click', e => { if (e.target.id === id) { $(id).hidden = true; if (id === 'pv') att = null; } }));

// ---- voice notes: the mic shows when the box is empty, tap it to record ----
// A voice note is a small recording stored inside the message (like photos), so no Firebase Storage is needed.
const MAXSEC = 90;
const syncMic = () => [['send', 'text'], ['dmsend', 'dmtext']].forEach(([f, t]) => $(f).classList.toggle('nomsg', !$(t).value.trim()));
['text', 'dmtext'].forEach(id => $(id).addEventListener('input', syncMic));
['send', 'dmsend'].forEach(id => $(id).addEventListener('submit', () => setTimeout(syncMic, 0)));
syncMic();

async function startRec(form, to) {
  if (rec) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) return say('Voice notes do not work in this browser.', 1);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}}); }
  catch (e) { return say('Allow the microphone to record voice notes.', 1); }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported(t)) || '';
  let mr;
  try { mr = new MediaRecorder(stream, {...(type ? {mimeType: type} : {}), audioBitsPerSecond: 24000}); }
  catch (e) { stream.getTracks().forEach(t => t.stop()); return say('Could not start the recorder.', 1); }
  const r = rec = {mr, stream, chunks: [], t0: Date.now(), form, to, send: false, timer: 0};
  mr.ondataavailable = e => { if (e.data && e.data.size) r.chunks.push(e.data); };
  mr.onstop = () => finishRec(r);
  mr.start();
  form.classList.add('recording');
  const tick = () => {
    const s = Math.floor((Date.now() - r.t0) / 1000);
    form.querySelector('.rec time').textContent = fmt(s);
    if (s >= MAXSEC) stopRec(true);
  };
  tick(); r.timer = setInterval(tick, 250);
}

function stopRec(send) {
  if (!rec) return;
  rec.send = send; clearInterval(rec.timer);
  if (rec.mr.state !== 'inactive') rec.mr.stop(); else finishRec(rec);
}
function cancelRec() { stopRec(false); }

function finishRec(r) {
  if (rec !== r) return;
  rec = null; clearInterval(r.timer);
  r.stream.getTracks().forEach(t => t.stop());
  r.form.classList.remove('recording');
  const dur = Math.round((Date.now() - r.t0) / 1000);
  if (!r.send) return;
  if (dur < 1 || !r.chunks.length) return say('Hold on a little longer to record.', 1);
  const blob = new Blob(r.chunks, {type: (r.mr.mimeType || 'audio/webm').split(';')[0]});
  const fr = new FileReader();
  fr.onerror = () => say('Could not read the recording.', 1);
  fr.onload = async () => {
    const url = String(fr.result);
    if (url.length >= 650000) return say('That voice note is too long. Keep it under a minute.', 1);
    const data = {text: '', aud: url, dur: Math.min(300, Math.max(1, dur))};
    try { r.to === 'group' ? await putGroup(data) : await putDm(r.to, data); }
    catch (err) { say(err.message, 1); }
  };
  fr.readAsDataURL(blob);
}

$('send').querySelector('.mic').onclick = () => startRec($('send'), 'group');
$('dmsend').querySelector('.mic').onclick = () => { if (other) startRec($('dmsend'), other); };
['send', 'dmsend'].forEach(id => {
  $(id).querySelector('.rcancel').onclick = () => stopRec(false);
  $(id).querySelector('.rsend').onclick = () => stopRec(true);
});

// ---- playing voice notes ----
function paintVn(vn) {
  if (!vn) return;
  const a = vn.querySelector('audio'), d = +vn.dataset.dur || (isFinite(a.duration) ? a.duration : 0), cur = a.currentTime;
  vn.querySelector('.vbar i').style.width = d ? Math.min(100, cur / d * 100) + '%' : '0';
  vn.querySelector('.vplay').textContent = a.paused ? '▶' : '⏸';
  vn.querySelector('span').textContent = fmt(cur > 0 ? cur : d);
}
['timeupdate', 'play', 'pause', 'ended'].forEach(ev => document.addEventListener(ev, e => {
  const a = e.target; if (!a || a.tagName !== 'AUDIO') return;
  if (ev === 'ended') a.currentTime = 0;
  paintVn(a.closest('.vn'));
}, true));
document.addEventListener('click', e => {
  const p = e.target.closest('.vplay');
  if (p) {
    const a = p.closest('.vn').querySelector('audio');
    if (a.paused) {
      document.querySelectorAll('.vn audio').forEach(x => { if (x !== a) x.pause(); });
      a.play().catch(() => say('Could not play this voice note.', 1));
    } else a.pause();
    return;
  }
  const bar = e.target.closest('.vbar');
  if (bar) {
    const vn = bar.closest('.vn'), a = vn.querySelector('audio'), d = +vn.dataset.dur || a.duration;
    if (d && isFinite(d)) { const r = bar.getBoundingClientRect(); a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d; paintVn(vn); }
  }
});

// ---- documents: send and open ----
fdoc.onchange = async () => {
  const f = fdoc.files[0], to = attTo; fdoc.value = ''; if (!f) return;
  if (!DOCS[extOf(f.name)]) return say('That file type is not allowed. Use PDF, Word, Excel, PowerPoint, text, CSV or ZIP.', 1);
  if (f.size > MAXDOC) return say('That file is too big. The limit is 450 KB.', 1);
  const fr = new FileReader();
  fr.onerror = () => say('Could not read that file.', 1);
  fr.onload = async () => {
    const url = String(fr.result);
    if (url.length >= 650000) return say('That file is too big. The limit is 450 KB.', 1);
    const data = {text: '', doc: url, dn: f.name.slice(0, 120), ds: Math.max(1, f.size)};
    try { to === 'group' ? await putGroup(data) : await putDm(to, data); }
    catch (err) { say(err.message, 1); }
  };
  fr.readAsDataURL(f);
};
async function openDoc(d) {
  const name = d.dataset.name, type = DOCS[extOf(name)];   // the type comes from the name, never from the sender
  if (!type) return say('This file type is not allowed.', 1);
  try {
    const b = new Blob([await (await fetch(d.dataset.src)).blob()], {type}), u = URL.createObjectURL(b);
    const a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  } catch (err) { say('Could not open that file.', 1); }
}
document.addEventListener('click', e => { const d = e.target.closest('.doc'); if (d) openDoc(d); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('doc')) openDoc(e.target); });


// ---- step 2: pinned messages, search, scroll-down arrow (group chat) ----
const gbox = () => $('msgs');

// pins: stored at groups/{gid}/pins/{messageId}
function paintPins() {
  const p = pins[pinAt];
  $('pinbar').hidden = !p;
  if (p) { $('pintext').textContent = (p.name ? p.name + ': ' : '') + p.text; $('pincount').textContent = pins.length > 1 ? (pinAt + 1) + '/' + pins.length : ''; }
  gbox().querySelectorAll('.m').forEach(el => el.classList.toggle('pinned', pins.some(x => x.id === el.dataset.id)));
}
$('pinbar').onclick = () => {
  const p = pins[pinAt]; if (!p) return;
  const el = gbox().querySelector(`.m[data-id="${CSS.escape(p.id)}"]`);
  if (el) { el.scrollIntoView({block: 'center', behavior: 'smooth'}); el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 1300); }
  else say('That message is older than the messages loaded here.');
  pinAt = (pinAt - 1 + pins.length) % pins.length; paintPins();
};
$('selpin').onclick = async () => {
  const els = ordered(); if (els.length !== 1 || !gid) return;
  const el = els[0], id = el.dataset.id, ref = doc(db, 'groups', gid, 'pins', id);
  const who = el.classList.contains('me') ? 'You' : ((el.querySelector('.who') || {}).textContent || '');
  const was = pins.some(p => p.id === id);
  clearSel();
  try {
    if (was) { await deleteDoc(ref); say('Unpinned.'); }
    else { await setDoc(ref, {mid: id, name: who === 'You' ? (members.find(m => m.uid === me.uid) || {}).name || 'You' : who, text: label(el).slice(0, 120), by: me.uid, at: serverTimestamp()}); say('Pinned.'); }
  } catch (e) { say(e.message, 1); }
};

// search the messages that are loaded in the chat
function runSearch(keep) {
  const q = $('sq').value.trim().toLowerCase();
  gbox().querySelectorAll('.m.found').forEach(e => e.classList.remove('found', 'cur'));
  found = !q ? [] : [...gbox().querySelectorAll('.m')].filter(el => [el.querySelector('p'), el.querySelector('.dn'), el.querySelector('.who'), el.querySelector('.pq')]
    .some(n => n && n.textContent.toLowerCase().includes(q)));
  if (!(keep && fi >= 0 && fi < found.length)) fi = found.length - 1;
  found.forEach(e => e.classList.add('found'));
  showFound(q, !keep);
}
function showFound(q, scroll) {
  found.forEach(e => e.classList.remove('cur'));
  const el = found[fi];
  if (el) { el.classList.add('cur'); if (scroll) el.scrollIntoView({block: 'center', behavior: 'smooth'}); }
  $('scount').textContent = found.length ? (fi + 1) + '/' + found.length : (q ? '0' : '');
}
function stepFound(d) {
  if (!found.length) return;
  fi = (fi + d + found.length) % found.length; showFound($('sq').value, true);
}
function closeSearch() {
  if ($('sbar').hidden) return;
  $('sbar').hidden = true; $('sq').value = ''; runSearch(false);
}
$('gsearch').onclick = () => {
  if (!$('sbar').hidden) return closeSearch();
  $('sbar').hidden = false; $('sq').focus();
};
$('sx').onclick = closeSearch;
$('sq').oninput = () => runSearch(false);
$('sq').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); stepFound(-1); } };
$('sup').onclick = () => stepFound(-1);
$('sdn').onclick = () => stepFound(1);

// arrow that jumps to the newest message, with a count of new ones while you were scrolled up
const nearEnd = () => gbox().scrollHeight - gbox().scrollTop - gbox().clientHeight < 200;
function paintDown() {
  const far = !gbox().hidden && !nearEnd();
  if (!far) newCount = 0;
  $('down').hidden = !far; $('dn').textContent = newCount > 99 ? '99+' : newCount; $('dn').hidden = !newCount;
}
export function bumpUnread(n) { newCount += n; paintDown(); }
gbox().addEventListener('scroll', paintDown, {passive: true});
$('down').onclick = () => { newCount = 0; gbox().scrollTo({top: gbox().scrollHeight, behavior: 'smooth'}); };


// ---- reactions: select one message, tap the smile button, pick an emoji (tap your own emoji again to remove it) ----
const REACT = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
let rTarget = null;
$('rrow').innerHTML = REACT.map(e => `<button type="button" class="rpick">${e}</button>`).join('');
$('selreact').onclick = () => {
  const el = ordered()[0]; if (!el) return;
  rTarget = {id: el.dataset.id, box: selBox}; clearSel(); $('rsheet').hidden = false;
};
async function react(box, mid, e) {
  const mine = (rxCache[mid] || {})[me.uid];
  try {
    await updateDoc(doc(db, ...path(box), mid), {['rx.' + me.uid]: mine === e ? deleteField() : e});
    if (mine !== e) pushOut(box.id === 'msgs' ? {k: 'rx', t: 'group', gid, mid, e} : {k: 'rx', t: 'dm', to: other, mid, e});
    if (box.id === 'dmmsgs' && other && mine !== e) {       // tell the other person (private chats only; groups are watched live)
      const m = dmData[mid] || {};
      if (m.uid && m.uid !== me.uid) await updateDoc(doc(db, 'dms', pid(other)), {ev: {by: me.uid, to: m.uid, e, t: String(m.text || '').slice(0, 40), at: serverTimestamp()}}).catch(() => {});
    }
  }
  catch (err) { say(err.message, 1); }
}
$('rrow').onclick = e => {
  const b = e.target.closest('.rpick'); if (!b || !rTarget) return;
  const t = rTarget; rTarget = null; $('rsheet').hidden = true; react(t.box, t.id, b.textContent);
};
document.addEventListener('click', e => {
  const c = e.target.closest('.rxc'); if (!c || sel.size) return;
  const box = c.closest('#msgs, #dmmsgs'); if (box) react(box, c.dataset.id, c.dataset.e);
});

// ---- edit your own text message ----
let eTarget = null;
$('seledit').onclick = () => {
  const el = ordered()[0]; if (!el) return;
  eTarget = {id: el.dataset.id, box: selBox, old: textOf(el)}; clearSel();
  $('etext').value = eTarget.old; $('esheet').hidden = false; setTimeout(() => $('etext').focus(), 50);
};
$('ecancel').onclick = () => { eTarget = null; $('esheet').hidden = true; };
$('esave').onclick = async () => {
  if (!eTarget) return;
  const t = eTarget, text = $('etext').value.trim().slice(0, 1000);
  if (!text) return say('A message cannot be empty.', 1);
  eTarget = null; $('esheet').hidden = true;
  if (text === t.old) return;
  try { await updateDoc(doc(db, ...path(t.box), t.id), {text, edited: true}); say('Message edited.'); }
  catch (err) { say(err.message, 1); }
};
$('etext').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('esave').click(); } });

// ---- emoji, stickers and GIFs (one sheet with three tabs; stays open for emoji so you can pick several) ----
const EMOJI = ['😀','😃','😄','😁','😆','😅','😂','🤣','😊','🙂','😉','😍','🥰','😘','😋','😎','🤩','🥳','🤔','😐','😴','😢','😭','😤','😡','🤯','😱','🙄','👍','👎','👏','🙌','🙏','💪','👌','✌️','🤝','👋','🤞','❤️','💔','🔥','⭐','🎉','🎓','📚','💻','📊','📈','✅','❌','❓','💡','⏰','📅','☕','🍕','🙈'];
// stickers are sent as "emoji|caption" (no image file needed)
const STICKERS = [['🎓','Let\'s go!'],['👏','Well done'],['🔥','On fire'],['🤝','Deal'],['😴','Sleepy'],['🤯','Mind blown'],['🙏','Thank you'],['💡','Got it!'],['😅','Oops'],['📚','Study time'],['☕','Break?'],['⏰','Running late'],['😂','LOL'],['❤️','Love it'],['👍','Nice'],['🎉','Yay!'],['😭','Help'],['🤔','Hmm'],['🙌','Great job'],['💻','Coding'],['📊','Data!'],['✅','Done'],['🐍','Python'],['🚀','Launch']];
let emoTo = 'text', gifsLoaded = false, gifList = [];
$('egrid').innerHTML = EMOJI.map(e => `<button type="button">${e}</button>`).join('');
$('sgrid').innerHTML = STICKERS.map(([e, t]) => `<button type="button" class="sk" data-s="${esc(e + '|' + t)}"><span>${e}</span><em>${esc(t)}</em></button>`).join('');
const showTab = t => {
  document.querySelectorAll('#etabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $('egrid').hidden = t !== 'emoji'; $('sgrid').hidden = t !== 'stk'; $('ggrid').hidden = t !== 'gif';
  if (t !== 'stk' && typeof clearStk === 'function') clearStk();
  if (t === 'gif' && !gifsLoaded) loadGifs('');
};
$('etabs').onclick = e => { const b = e.target.closest('button'); if (b) showTab(b.dataset.t); };
const openEmo = id => { emoTo = id; $('epick').hidden = false; };
$('emo').onclick = () => openEmo('text');
$('dmemo').onclick = () => openEmo('dmtext');
$('egrid').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const i = $(emoTo), s = i.selectionStart ?? i.value.length, t = i.selectionEnd ?? s;
  i.value = i.value.slice(0, s) + b.textContent + i.value.slice(t);
  const p = s + b.textContent.length; try { i.setSelectionRange(p, p); } catch (x) {}
  i.dispatchEvent(new Event('input'));
};
async function sendEmo(data) {
  const to = emoTo === 'text' ? 'group' : other;
  if (to !== 'group' && !to) return;
  $('epick').hidden = true;
  try { to === 'group' ? await putGroup(data) : await putDm(to, data); }
  catch (err) { say(err.message, 1); }
}
let pickedStk = null;
const clearStk = () => { pickedStk = null; document.querySelectorAll('#sgrid .sk.sel').forEach(x => x.classList.remove('sel')); $('ssend').hidden = true; };
$('sgrid').onclick = e => {
  const b = e.target.closest('.sk'); if (!b) return;
  const was = b.classList.contains('sel'); clearStk();
  if (!was) { b.classList.add('sel'); pickedStk = b.dataset.s; $('ssend').hidden = false; }
};
$('ssend').onclick = () => { if (!pickedStk) return; const d = pickedStk; clearStk(); sendEmo({text: '', stk: d}); };

// GIFs: from your phone (small files only), or searched on Giphy when a key is set in firebase-config.js (GIPHY_KEY).
const MAXGIF = 450 * 1024, GKEY = CFG.GIPHY_KEY || '';
const asData = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('read')); r.readAsDataURL(blob); });
const dims = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok({w: i.naturalWidth, h: i.naturalHeight}); i.onerror = () => no(new Error('bad')); i.src = url; });
$('gfile').onclick = () => $('fgif').click();
$('fgif').onchange = async () => {
  const f = $('fgif').files[0]; $('fgif').value = ''; if (!f) return;
  if (f.type !== 'image/gif') return say('Choose a GIF file.', 1);
  if (f.size > MAXGIF) return say('That GIF is too big. The limit is 450 KB.', 1);
  try { const url = await asData(f), d = await dims(url); sendEmo({text: '', img: url, w: d.w, h: d.h}); }
  catch (err) { say('Could not use that GIF.', 1); }
};
async function loadGifs(q) {
  if (!GKEY) { $('gq').hidden = true; $('gnote').textContent = 'Send a GIF from your phone. (Admin: add a Giphy key to firebase-config.js to search GIFs here.)'; return; }
  $('gnote').textContent = 'Loading...';
  try {
    const u = `https://api.giphy.com/v1/gifs/${q ? 'search' : 'trending'}?api_key=${encodeURIComponent(GKEY)}&limit=24&rating=g${q ? '&q=' + encodeURIComponent(q) : ''}`;
    gifList = (await (await fetch(u)).json()).data || []; gifsLoaded = true;
    $('gres').innerHTML = gifList.map((g, i) => { const r = g.images.fixed_height_small || g.images.preview_gif; return r ? `<img src="${esc(r.url)}" data-i="${i}" alt="GIF">` : ''; }).join('');
    $('gnote').textContent = gifList.length ? '' : 'No GIFs found.';
  } catch (err) { $('gnote').textContent = 'Could not load GIFs.'; }
}
let gt = 0;
$('gq').oninput = () => { clearTimeout(gt); gt = setTimeout(() => loadGifs($('gq').value.trim()), 400); };
$('gres').onclick = async e => {
  const im = e.target.closest('img'); if (!im) return;
  const g = gifList[+im.dataset.i]; if (!g) return;
  const r = ['fixed_height', 'fixed_height_small', 'fixed_width_small', 'downsized_small'].map(k => g.images[k]).find(x => x && x.url && +x.size > 0 && +x.size <= MAXGIF);
  if (!r) return say('That GIF is too big to send. Try another.', 1);
  try {
    const url = await asData(await (await fetch(r.url)).blob());
    if (!/^data:image\/gif/.test(url) || url.length >= 650000) return say('That GIF is too big to send. Try another.', 1);
    sendEmo({text: '', img: url, w: parseInt(r.width) || 200, h: parseInt(r.height) || 200});
  } catch (err) { say('Could not load that GIF.', 1); }
};

// quick reactions: long-press a message, then tap a heart, a thumbs up, or + for more
$('qr').onclick = e => {
  const b = e.target.closest('button'), el = ordered()[0]; if (!b || !el) return;
  const t = {id: el.dataset.id, box: selBox}; clearSel();
  if (b.dataset.e === 'more') { rTarget = t; $('rsheet').hidden = false; } else react(t.box, t.id, b.dataset.e);
};
['rsheet', 'esheet', 'epick', 'lksheet'].forEach(id => $(id).addEventListener('click', e => { if (e.target.id === id) { $(id).hidden = true; if (id === 'rsheet') rTarget = null; if (id === 'esheet') eTarget = null; } }));


// ---- starred messages (saved in your account, so they follow you to other phones) ----
function paintStars() {
  document.querySelectorAll('#msgs .m[data-id], #dmmsgs .m[data-id]').forEach(el => el.classList.toggle('starred', stars.has(el.dataset.id)));
}
$('selstar').onclick = async () => {
  const els = ordered(); if (!els.length || !selBox) return;
  const isG = selBox.id === 'msgs', to = other || '', all = els.every(el => stars.has(el.dataset.id));
  const ch = isG ? ($('gname').textContent || 'Group chat') : ((who(to) || {}).name || 'Chat');
  clearSel();
  try {
    await Promise.all(els.map(el => {
      const id = el.dataset.id, ref = doc(db, 'users', me.uid, 'stars', id);
      if (all) return deleteDoc(ref);
      const name = el.classList.contains('me') ? 'You' : ((el.querySelector('.who') || {}).textContent || ch);
      const at = isG ? ms((last[id] || {}).createdAt) : (+el.dataset.at || 0);
      return setDoc(ref, {t: label(el).slice(0, 200), by: name.slice(0, 80), ch: ch.slice(0, 80), kind: isG ? 'g' : 'd', to: isG ? '' : String(to).slice(0, 60), at, ca: serverTimestamp()});
    }));
    say(all ? 'Removed from starred.' : 'Starred.');
  } catch (err) { say(err.message, 1); }
};
function paintStarView() {
  if ($('starview').hidden) return;
  const a = [...stars.entries()].sort((x, y) => (y[1].at || 0) - (x[1].at || 0));
  $('starlist').innerHTML = a.length ? a.map(([id, v]) => `<div class="card star" data-k="${esc(v.kind)}" data-to="${esc(v.to || '')}" data-ch="${esc(v.ch)}"><div class="stt"><b>${esc(v.by)}</b><small>${esc(v.ch)}${v.at ? ' · ' + new Date(v.at).toLocaleDateString([], {day: 'numeric', month: 'short'}) : ''}</small></div><p>${esc(v.t)}</p><button type="button" class="alt" data-unstar="${esc(id)}">Remove star</button></div>`).join('')
    : '<p class="hint">No starred messages yet. Select a message and tap the star.</p>';
  icons();
}
$('starbtn').onclick = () => { $('starview').hidden = false; paintStarView(); };
$('starback').onclick = () => $('starview').hidden = true;
$('starlist').onclick = async e => {
  const u = e.target.closest('[data-unstar]');
  if (u) { try { await deleteDoc(doc(db, 'users', me.uid, 'stars', u.dataset.unstar)); } catch (err) { say(err.message, 1); } return; }
  const c = e.target.closest('.card.star'); if (!c) return;
  $('starview').hidden = true;
  if (c.dataset.k === 'g') document.dispatchEvent(new CustomEvent('open-group'));
  else if (c.dataset.to) openDm(c.dataset.to, {name: c.dataset.ch, phone: ''});
};

// ---- typing indicator: a small timestamp is written (at most every 3 seconds) while you type ----
const fresh = t => !!t && Date.now() - ms(t) < 8000;
const lastFrom = uid => Math.max(0, ...Object.values(last).filter(m => m.uid === uid).map(m => ms(m.createdAt)));
export function typingOf(uid) {
  const c = chats[pid(uid)] || {}, t = (c.typing || {})[uid];
  return fresh(t) && !(c.by === uid && ms(c.at) >= ms(t));
}
function paintTyping() {
  clearTimeout(tTimer); let again = false;
  if (gid && me) {
    const names = members.filter(m => m.uid !== me.uid && fresh(typingG[m.uid]) && lastFrom(m.uid) < ms(typingG[m.uid])).map(m => String(m.name || '').split(' ')[0]);
    again = names.length > 0;
    const g = $('gsub');
    g.textContent = names.length ? (names.length > 2 ? 'Several people are typing...' : names.join(' and ') + (names.length > 1 ? ' are' : ' is') + ' typing...') : (g.dataset.names || g.textContent);
  }
  if (other) {
    const on = typingOf(other); again = again || on;
    $('dmsub').textContent = on ? 'typing...' : ($('dmsub').dataset.base || '');
  }
  if (again) tTimer = setTimeout(paintTyping, 1500);
  onList();
}
function typed(kind) {
  const now = Date.now(); if (now - tAt[kind] < 5000) return;
  if (kind === 'g') {
    if (!gid) return; tAt.g = now;
    setDoc(doc(db, 'groups', gid, 'typing', me.uid), {at: serverTimestamp()}).catch(() => {});
  } else {
    if (!other || other === me.uid) return; const id = pid(other); if (!chats[id]) return; tAt.d = now;   // only in chats that already exist
    setDoc(doc(db, 'dms', id), {members: id.split('_'), typing: {[me.uid]: serverTimestamp()}}, {merge: true}).catch(() => {});
  }
}
$('text').addEventListener('input', () => { if ($('text').value) typed('g'); });
$('dmtext').addEventListener('input', () => { if ($('dmtext').value) typed('d'); });


// ---- type @ in the group box to pick a member ----
const mq = () => {
  const i = $('text').selectionStart ?? $('text').value.length, m = /(^|\s)@([^\s@]*)$/.exec($('text').value.slice(0, i));
  return m ? {q: m[2].toLowerCase(), from: i - m[2].length - 1, to: i} : null;
};
function paintMent() {
  const q = gid && mq();
  const list = q ? members.filter(m => m.uid !== me.uid && !String(m.uid).startsWith('imp_') && String(m.name || '').toLowerCase().includes(q.q)).slice(0, 6) : [];
  const ev = !!q && 'everyone'.startsWith(q.q);
  $('ment').hidden = !list.length && !ev;
  $('ment').innerHTML = (ev ? '<button type="button" data-n="everyone"><span class="av">👥</span>everyone</button>' : '') + list.map(m => `<button type="button" data-n="${esc(m.name)}"><span class="av">${esc((m.name || '?').trim().charAt(0).toUpperCase())}</span>${esc(m.name)}</button>`).join('');
}
$('text').addEventListener('input', paintMent);
$('text').addEventListener('click', paintMent);
$('send').addEventListener('submit', () => setTimeout(paintMent, 0));
$('ment').onclick = e => {
  const b = e.target.closest('button'), q = mq(); if (!b || !q) return;
  const t = $('text'), ins = '@' + b.dataset.n + ' ';
  t.value = t.value.slice(0, q.from) + ins + t.value.slice(q.to);
  const p = q.from + ins.length; t.focus(); try { t.setSelectionRange(p, p); } catch (x) {}
  t.dispatchEvent(new Event('input'));
};

// ---- message info: when it was sent, who has seen it, who reacted ----
const when = t => t ? new Date(t).toLocaleString([], {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
const infoRows = (title, rows) => rows.length ? `<h3>${title}</h3>` + rows.map(r => `<div class="mem"><div class="av">${esc((r.name || '?').trim().charAt(0).toUpperCase())}</div><div class="grow"><b>${esc(r.name)}</b><small>${esc(r.sub)}</small></div></div>`).join('') : '';
$('selinfo').onclick = () => {
  const el = ordered()[0]; if (!el || !selBox) return;
  const isG = selBox.id === 'msgs', id = el.dataset.id, at = isG ? ms((last[id] || {}).createdAt) : (+el.dataset.at || 0), o = other;
  clearSel();
  let h = `<p class="hint">Sent ${esc(when(at))}</p>`;
  if (isG) {
    const others = members.filter(m => m.uid !== me.uid && !String(m.uid).startsWith('imp_')), sn = others.filter(m => (reads[m.uid] || 0) >= at);
    h += infoRows('Seen by', sn.map(m => ({name: m.name, sub: 'Opened the chat ' + when(reads[m.uid])})));
    h += infoRows('Not seen yet', others.filter(m => !sn.includes(m)).map(m => ({name: m.name, sub: 'Delivered'})));
  } else if (o) {
    const t = ms(((chats[pid(o)] || {}).seen || {})[o]);
    h += t >= at && at ? infoRows('Seen', [{name: (who(o) || {}).name || 'Them', sub: 'Opened the chat ' + when(t)}]) : '<h3>Not seen yet</h3><p class="hint">Delivered</p>';
  }
  const pm = isG ? last[id] : null;
  if (pm && pm.poll) h += infoRows('Votes', Object.entries(pm.votes || {}).filter(([, a]) => Array.isArray(a) && a.length).map(([u, a]) => ({name: u === me.uid ? 'You' : ((who(u) || {}).name || 'Someone'), sub: a.map(i => pm.poll.o[i]).filter(Boolean).join(', ')})));
  const rx = Object.entries(rxCache[id] || {}).filter(([, e]) => e);
  h += infoRows('Reactions', rx.map(([u, e]) => ({name: u === me.uid ? 'You' : ((who(u) || {}).name || 'Someone'), sub: e})));
  $('ibody').innerHTML = h; $('isheet').hidden = false;
};
$('isheet').addEventListener('click', e => { if (e.target.id === 'isheet') $('isheet').hidden = true; });


// ======================================================================
// ---- polls (group chat): a question and 2-6 options, tap to vote, see who voted ----
// ======================================================================
const OPEN = new Set();   // polls that are showing who voted
export const pollHtml = (id, m) => {
  const p = m && m.poll; if (!p || !Array.isArray(p.o)) return '';
  const v = (m.votes && typeof m.votes === 'object') ? m.votes : {}, mine = Array.isArray(v[me.uid]) ? v[me.uid] : [];
  const voters = Object.keys(v).filter(u => Array.isArray(v[u]) && v[u].length), total = voters.length;
  const rows = p.o.map((t, i) => {
    const n = voters.filter(u => v[u].includes(i)).length, pc = total ? Math.round(n / total * 100) : 0, on = mine.includes(i);
    return `<button type="button" class="po${on ? ' on' : ''}" data-id="${esc(id)}" data-i="${i}"><span class="pb" style="width:${pc}%"></span><span class="pt">${on ? '✓ ' : ''}${esc(t)}</span><span class="pn">${n}</span></button>`;
  }).join('');
  const names = OPEN.has(id) ? '<div class="pv">' + p.o.map((t, i) => {
    const w = voters.filter(u => v[u].includes(i)).map(u => u === me.uid ? 'You' : ((who(u) || {}).name || 'Someone'));
    return `<div><b>${esc(t)}</b>: ${w.length ? esc(w.join(', ')) : '-'}</div>`;
  }).join('') + '</div>' : '';
  return `<div class="poll" data-id="${esc(id)}"><b class="pq">${esc(p.q)}</b><div class="ph">${p.multi ? 'Select one or more' : 'Select one'}</div>${rows}<div class="pf"><span>${total} ${total === 1 ? 'vote' : 'votes'}</span>${total ? `<button type="button" class="pw" data-id="${esc(id)}">${OPEN.has(id) ? 'Hide' : 'Who voted'}</button>` : ''}</div>${names}</div>`;
};
document.addEventListener('click', async e => {
  const w = e.target.closest('.pw');
  if (w && !sel.size) {
    const id = w.dataset.id, m = last[id], el = w.closest('.poll');
    OPEN.has(id) ? OPEN.delete(id) : OPEN.add(id);
    if (m && el) el.outerHTML = pollHtml(id, m);
    return;
  }
  const b = e.target.closest('.po'); if (!b || sel.size || !gid) return;
  const id = b.dataset.id, i = +b.dataset.i, m = last[id]; if (!m || !m.poll) return;
  const cur = Array.isArray((m.votes || {})[me.uid]) ? m.votes[me.uid] : [];
  const next = m.poll.multi ? (cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i].sort()) : (cur.includes(i) ? [] : [i]);
  try { await updateDoc(doc(db, 'groups', gid, 'messages', id), {['votes.' + me.uid]: next.length ? next : deleteField()}); }
  catch (err) { say(err.message, 1); }
});
const optRow = n => `<input maxlength="60" autocomplete="off" placeholder="Option ${n}">`;
function openPoll() {
  $('plq').value = ''; $('plopts').innerHTML = optRow(1) + optRow(2); $('plmulti').checked = false;
  $('pladd').hidden = false; $('plsheet').hidden = false; setTimeout(() => $('plq').focus(), 50);
}
$('apoll').onclick = () => { $('asheet').hidden = true; if (attTo === 'group' && gid) openPoll(); };
$('pladd').onclick = () => {
  const n = $('plopts').children.length; if (n >= 6) return;
  $('plopts').insertAdjacentHTML('beforeend', optRow(n + 1));
  if (n + 1 >= 6) $('pladd').hidden = true;
  $('plopts').lastElementChild.focus();
};
$('plcancel').onclick = () => $('plsheet').hidden = true;
$('plsend').onclick = async () => {
  const q = $('plq').value.trim().slice(0, 150);
  const o = [...new Set([...$('plopts').children].map(i => i.value.trim().slice(0, 60)).filter(Boolean))];
  if (!q) return say('Type the question.', 1);
  if (o.length < 2) return say('Add at least two different options.', 1);
  $('plsheet').hidden = true;
  try { await putGroup({text: '', poll: {q, o, multi: $('plmulti').checked}}); }
  catch (err) { say(err.message, 1); }
};
$('plsheet').addEventListener('click', e => { if (e.target.id === 'plsheet') $('plsheet').hidden = true; });

// ======================================================================
// ---- reply in private chats: select a message > reply, or swipe it to the right ----
// ======================================================================
const preview = m => String(m.text || (m.stk ? '🙂 Sticker' : m.img ? '📷 Photo' : m.aud ? '🎤 Voice message' : m.doc ? '📄 ' + m.dn : '')).slice(0, 120);
function startDmReply(id) {
  const m = dmData[id]; if (!m || m.deleted === true || !other) return;
  const name = m.uid === me.uid ? (self.name || 'You') : ((who(m.uid) || {}).name || 'Them');
  DR = {mid: id, name: String(name).slice(0, 80), text: preview(m)};
  $('drname').textContent = m.uid === me.uid ? 'You' : name; $('drtext').textContent = DR.text;
  $('drbar').hidden = false; $('dmtext').focus();
}
function stopDmReply() { DR = null; $('drbar').hidden = true; }
$('drx').onclick = stopDmReply;
let dsw = null;
const dbox = $('dmmsgs');
dbox.addEventListener('touchstart', e => {
  if (document.body.classList.contains('selecting')) return;
  const el = e.target.closest('.m'); if (!el || e.target.closest('a')) return;
  const t = e.touches[0]; dsw = {el, x: t.clientX, y: t.clientY, dx: 0, lock: null};
}, {passive: true});
dbox.addEventListener('touchmove', e => {
  if (!dsw) return; const t = e.touches[0], dx = t.clientX - dsw.x, dy = t.clientY - dsw.y;
  if (dsw.lock === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) dsw.lock = dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.5 ? 'x' : 'y';
  if (dsw.lock === 'x') { dsw.dx = Math.min(dx, 80); dsw.el.style.transition = 'none'; dsw.el.style.transform = `translateX(${dsw.dx}px)`; }
}, {passive: true});
const endDSwipe = () => {
  if (!dsw) return;
  dsw.el.style.transition = 'transform .15s'; dsw.el.style.transform = '';
  if (dsw.lock === 'x' && dsw.dx > 50) { startDmReply(dsw.el.dataset.id); if (navigator.vibrate) navigator.vibrate(15); }
  dsw = null;
};
dbox.addEventListener('touchend', endDSwipe); dbox.addEventListener('touchcancel', endDSwipe);
dbox.addEventListener('dblclick', e => { if (document.body.classList.contains('selecting')) return; const el = e.target.closest('.m'); if (el) startDmReply(el.dataset.id); });
dbox.addEventListener('click', e => {
  const q = e.target.closest('.q'); if (!q || sel.size) return;
  const el = dbox.querySelector(`.m[data-id="${CSS.escape(q.dataset.to)}"]`);
  if (el) { el.scrollIntoView({block: 'center', behavior: 'smooth'}); el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 1300); }
});

// ======================================================================
// ---- disappearing messages: new messages vanish after the time you pick ----
// Each new message gets an "exp" time. Everyone's phone hides it when the time is up, and the sender's phone then deletes it from the database.
// Group: the leader or an admin picks the time (group info). Private chat: either person (tap the name at the top).
// ======================================================================
const DOPTS = [[0, 'Off'], [36e5, '1 hour'], [864e5, '24 hours'], [6048e5, '7 days'], [7776e6, '90 days']];
const dLab = v => (DOPTS.find(o => o[0] === v) || DOPTS[0])[1];
const disapOf = to => to === 'group' ? gDis : +((chats[pid(to)] || {}).disap || 0);
export const expField = (to = 'group') => { const d = disapOf(to); return d > 0 ? {exp: Date.now() + d} : {}; };
function paintDis() { $('gdist').textContent = 'Disappearing messages: ' + dLab(gDis); }
function paintDmHead() {
  if (!other) return;
  const mineChat = other === me.uid, w = who(other) || {}, d = disapOf(other), pt = mineChat ? '' : presenceText(pres);
  const b = (pt ? pt + ' · ' : '') + (!mineChat && w.phone ? w.phone + ' · ' : '') + (d ? '⏳ ' + dLab(d) + ' · ' : '') + (mineChat ? 'Message yourself · only you can see this' : 'tap for options');
  $('dmsub').dataset.base = b; if (!typingOf(other)) $('dmsub').textContent = b;
}
let dTo = null;
function openDis(to) {
  dTo = to;
  const cur = disapOf(to), can = to !== 'group' || gLead === me.uid || isAdm;
  $('dopts').innerHTML = DOPTS.map(([v, t]) => `<button type="button" class="pick${v === cur ? ' on' : ''}" data-v="${v}"${can ? '' : ' disabled'}><span class="grow"><b>${t}</b></span><span class="tick"><i data-lucide="check"></i></span></button>`).join('');
  $('dnote').textContent = can ? 'New messages in this chat disappear after the time you pick. Messages already sent stay as they are.' : 'Only the group leader or an admin can change this.';
  $('dsheet').hidden = false; icons();
}
$('gdis').onclick = () => { if (gid) openDis('group'); };
$('pdis').onclick = () => { $('psheet').hidden = true; if (pUid) openDis(pUid); };
$('dclose').onclick = () => $('dsheet').hidden = true;
$('dsheet').addEventListener('click', e => { if (e.target.id === 'dsheet') $('dsheet').hidden = true; });
$('dopts').onclick = async e => {
  const b = e.target.closest('.pick'); if (!b || b.disabled || dTo === null) return;
  const v = +b.dataset.v, to = dTo; $('dsheet').hidden = true;
  try {
    if (to === 'group') await updateDoc(doc(db, 'groups', gid), {disap: v});
    else { const id = pid(to); await setDoc(doc(db, 'dms', id), {members: id.split('_'), disap: v}, {merge: true}); }
    say(v ? 'Disappearing messages: ' + dLab(v) + '.' : 'Disappearing messages are off.');
  } catch (err) { say(err.message, 1); }
};
// hide messages whose time is up; the sender's phone also deletes them from the database
function sweep() {
  const now = Date.now(); let any = false;
  document.querySelectorAll('#msgs .m[data-exp], #dmmsgs .m[data-exp]').forEach(el => {
    const t = +el.dataset.exp; if (!t || t > now) return;
    const id = el.dataset.id, box = el.closest('#msgs, #dmmsgs'), mine = el.classList.contains('me');
    el.remove(); any = true;
    if (mine && !swept.has(id) && ((box.id === 'msgs' && gid) || (box.id === 'dmmsgs' && other))) {
      swept.add(id); deleteDoc(doc(db, ...path(box), id)).catch(() => {});
    }
  });
  if (any) { paintSel(); onList(); }
}
setInterval(sweep, 15000);


// ---- message boxes: Enter makes a new line on phones/tablets, sends on computers (Shift+Enter = new line) ----
const touchOnly = () => matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
[['text', 'send'], ['dmtext', 'dmsend']].forEach(([t, f]) => {
  const box = $(t), form = $(f);
  const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 120) + 'px'; };
  box.addEventListener('input', grow);
  box.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || touchOnly()) return;
    e.preventDefault();
    if (box.value.trim()) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', {cancelable: true}));
  });
  form.addEventListener('submit', () => setTimeout(grow, 0));
  grow();
});
