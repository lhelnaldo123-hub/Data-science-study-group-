// Chats home screen (like WhatsApp): your group, your private chats and saved contacts, with last message and unread badge.
// The "+" button saves a contact (name + number) and opens a private chat when they are on the app.
import {doc, getDoc, setDoc, updateDoc, deleteDoc, collection, onSnapshot, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {onChange, setPeople, listData, openDm, typingOf, nameFor} from './chat.js';
import {iconHtml} from './gedit.js';
import {cardText} from './board.js';
import './picview.js';
import './wallpaper.js';

const $ = id => document.getElementById(id);
const key = p => String(p || '').replace(/\D/g, '').slice(-9);
const waUrl = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '233' + d.slice(1); return 'https://wa.me/' + d; };
const ms = t => t && t.toMillis ? t.toMillis() : 0;

let ctx = null, contacts = [], unsub = null, unsubA = null, arch = new Set(), showArch = false;

// ---- pinned chats: kept on this phone (up to 3), shown at the top of the list ----
const MAXPIN = 3;
const pinKey = () => 'sg-pinchats-' + (ctx ? ctx.me.uid : '');
const readPins = () => { try { return JSON.parse(localStorage.getItem(pinKey()) || '[]').filter(x => typeof x === 'string'); } catch (e) { return []; } };
const writePins = a => { try { localStorage.setItem(pinKey(), JSON.stringify(a.slice(0, MAXPIN))); } catch (e) {} };

export function initList(c) {
  stopList(); ctx = c;
  unsub = onSnapshot(collection(c.db, 'users', c.me.uid, 'contacts'), s => {
    contacts = s.docs.map(d => ({id: d.id, ...d.data({serverTimestamps: 'estimate'})}));
    paintList();
  }, e => c.say(e.message, 1));
  unsubA = onSnapshot(collection(c.db, 'users', c.me.uid, 'archive'), s => { arch = new Set(s.docs.map(d => d.id)); paintList(); }, () => {});
}
export function stopList() { if (unsub) unsub(); if (unsubA) unsubA(); unsub = unsubA = null; contacts = []; arch = new Set(); showArch = false; ctx = null; $('clist').innerHTML = ''; }

const when = t => {
  const n = ms(t); if (!n) return '';
  const d = new Date(n), now = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 864e5);
  if (diff <= 0) return d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString([], {day: 'numeric', month: 'short'});
};
const label = m => m.deleted === true ? '🚫 This message was deleted' : cardText(m.text) || (m.stk ? '🙂 Sticker' : m.img ? '📷 Photo' : m.aud ? '🎤 Voice message' : m.doc ? '📄 ' + (m.dn || 'Document') : m.poll ? '📊 ' + (m.poll.q || 'Poll') : '');

export function paintList() {
  if (!ctx) return;
  const {me, esc, getProfile} = ctx, {chats, last, reads, gid} = listData(), q = $('cq').value.trim().toLowerCase();
  const rows = [], byUid = {}, extra = {};
  contacts.forEach(c => { if (c.uid) byUid[c.uid] = c; });

  // private chats
  Object.entries(chats).forEach(([id, c]) => {
    const uid = (c.members || []).find(x => x !== me.uid); if (!uid) return;
    const sv = byUid[uid], real = n => { n = String(n || '').trim(); return n && n.toLowerCase() !== 'someone' ? n : ''; }, name = (sv && sv.name) || nameFor(uid) || real((c.nm || {})[uid]) || 'Someone', phone = (sv && sv.phone) || (c.ph || {})[uid] || '';
    extra[uid] = {name, phone};
    rows.push({open: 'dm:' + uid, name, phone, text: typingOf(uid) ? 'typing...' : (c.lt || ''), at: ms(c.at), unread: c.by !== me.uid && ms(c.at) > ms((c.seen || {})[me.uid]) ? 1 : 0});
  });
  // saved contacts that are on the app, so other screens can message them too
  contacts.forEach(c => { if (c.uid && !extra[c.uid]) extra[c.uid] = {name: c.name, phone: c.phone}; });
  setPeople(extra);

  // the group chat
  const msgs = Object.values(last).sort((a, b) => ms(a.createdAt) - ms(b.createdAt)), lm = msgs[msgs.length - 1];
  if (gid) {
    const mine = (reads || {})[me.uid] || 0, pn = ((getProfile && getProfile()) || {}).name || '';
    const ment = msgs.some(m => { const t = String(m.text || ''); return m.uid !== me.uid && ms(m.createdAt) > mine && (/@everyone(?![\w])/i.test(t) || (!!pn && t.includes('@' + pn))); });
    rows.push({open: 'group', group: 1, ment, name: $('gname').textContent || 'Group chat', phone: '',
      text: lm ? (lm.uid === me.uid ? 'You: ' : (lm.name || '') + ': ') + label(lm) : 'No messages yet',
      at: lm ? ms(lm.createdAt) : 0, unread: msgs.filter(m => m.uid !== me.uid && ms(m.createdAt) > mine).length});
  }
  rows.sort((a, b) => b.at - a.at);
  const aKey = r => r.open === 'group' ? 'group' : r.open.startsWith('dm:') ? r.open.slice(3) : null;
  const pins = readPins();
  rows.forEach(r => { r.pin = pins.includes(aKey(r)); });
  const active = rows.filter(r => !arch.has(aKey(r))).sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || b.at - a.at);
  const archived = rows.filter(r => arch.has(aKey(r)));

  // contacts with no chat yet
  const talking = new Set(rows.map(r => r.open)), cRows = [];
  contacts.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '')).forEach(c => {
    if (c.uid && talking.has('dm:' + c.uid)) return;
    cRows.push({open: 'c:' + c.id, name: c.name, phone: c.phone, text: c.uid ? 'Tap to start a chat' : 'Not on the app yet. Tap to invite', at: 0, unread: 0, quiet: 1});
  });

  const sc = chats[me.uid + '_' + me.uid] || {};   // message yourself: a chat where both people are you
  const selfRow = {open: 'dm:' + me.uid, self: 1, name: 'You (notes)', phone: '', text: sc.lt || 'Message yourself: notes, links, files', at: ms(sc.at), unread: 0};
  let all;
  if (showArch) all = [{open: 'archback', back: 1, name: 'Back to chats', phone: '', text: archived.length + ' archived', at: 0, unread: 0}, ...archived];
  else all = [selfRow, ...(archived.length ? [{open: 'arch', arch: 1, name: 'Archived', phone: '', text: archived.length + (archived.length === 1 ? ' chat' : ' chats'), at: 0, unread: archived.reduce((n, r) => n + r.unread, 0)}] : []), ...active, ...cRows];
  const list = all.filter(r => !q ? true : (!r.arch && !r.back && (r.name + ' ' + r.phone).toLowerCase().includes(q)));
  $('clist').innerHTML = list.length ? list.map(r => `<button type="button" class="crow${r.unread ? ' new' : ''}" data-open="${esc(r.open)}">
      <span class="av">${r.group ? iconHtml($('gname').dataset.icon || '', esc) : r.self ? '<i data-lucide="bookmark"></i>' : r.arch ? '<i data-lucide="archive"></i>' : r.back ? '<i data-lucide="arrow-left"></i>' : esc((r.name || '?').trim().charAt(0).toUpperCase())}</span>
      <span class="cmid"><b>${esc(r.name)}</b><small>${esc(r.text)}</small></span>
      <span class="cside"><time>${when(r.at ? {toMillis: () => r.at} : null)}</time><span class="bd">${r.pin ? '<i data-lucide="pin" class="cpin"></i>' : ''}${r.ment ? '<i class="cbadge at">@</i>' : ''}${r.unread ? `<i class="cbadge">${r.unread > 99 ? '99+' : r.unread}</i>` : ''}</span></span></button>`).join('')
    : `<p class="hint cempty">${q ? 'No chats match your search.' : 'No chats yet. Tap + to add a contact and start a private chat.'}</p>`;
  if (window.lucide) lucide.createIcons();
}
onChange(paintList);
$('cq').addEventListener('input', paintList);

// ---- long-press (or right-click) a chat to archive it ----
let lpT = 0, lpAt = 0, lpS = null, rowK = null;
const rowOf = e => {
  const b = e.target.closest('.crow'); if (!b) return null;
  const o = b.dataset.open, k = o === 'group' ? 'group' : o.startsWith('dm:') ? o.slice(3) : null;
  return k && ctx && k !== ctx.me.uid ? {k, name: b.querySelector('b').textContent} : null;
};
function openRowSheet(r) {
  rowK = r.k; $('rowname').textContent = r.name;
  $('rowarch').querySelector('span').textContent = arch.has(r.k) ? 'Unarchive chat' : 'Archive chat';
  $('rowpin').hidden = arch.has(r.k);   // archived chats cannot be pinned
  $('rowpin').querySelector('span').textContent = readPins().includes(r.k) ? 'Unpin chat' : 'Pin chat';
  $('rowsheet').hidden = false; if (window.lucide) lucide.createIcons();
}
$('clist').addEventListener('pointerdown', e => {
  const r = rowOf(e); if (!r) return; lpS = {x: e.clientX, y: e.clientY};
  clearTimeout(lpT); lpT = setTimeout(() => { lpAt = Date.now(); openRowSheet(r); if (navigator.vibrate) navigator.vibrate(20); }, 550);
});
$('clist').addEventListener('pointermove', e => { if (lpS && Math.hypot(e.clientX - lpS.x, e.clientY - lpS.y) > 12) clearTimeout(lpT); });
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => $('clist').addEventListener(ev, () => clearTimeout(lpT)));
$('clist').addEventListener('contextmenu', e => { const r = rowOf(e); if (r) { e.preventDefault(); lpAt = Date.now(); openRowSheet(r); } });
$('rowarch').onclick = async () => {
  $('rowsheet').hidden = true; if (!ctx || !rowK) return;
  const ref = doc(ctx.db, 'users', ctx.me.uid, 'archive', rowK);
  try { if (arch.has(rowK)) { await deleteDoc(ref); ctx.say('Moved back to chats.'); } else { writePins(readPins().filter(x => x !== rowK)); await setDoc(ref, {at: Date.now()}); ctx.say('Chat archived.'); } }
  catch (err) { ctx.say(err.message, 1); }
};
$('rowpin').onclick = () => {
  $('rowsheet').hidden = true; if (!ctx || !rowK) return;
  const p = readPins();
  if (p.includes(rowK)) { writePins(p.filter(x => x !== rowK)); ctx.say('Chat unpinned.'); }
  else if (p.length >= MAXPIN) return ctx.say('You can pin up to ' + MAXPIN + ' chats. Unpin one first.', 1);
  else { writePins([rowK, ...p]); ctx.say('Chat pinned.'); }
  paintList();
};
$('rowno').onclick = () => $('rowsheet').hidden = true;
$('rowsheet').addEventListener('click', e => { if (e.target.id === 'rowsheet') $('rowsheet').hidden = true; });

// ---- open a row ----
$('clist').addEventListener('click', async e => {
  const b = e.target.closest('.crow'); if (!b || !ctx) return;
  if (Date.now() - lpAt < 700) return;
  if (b.dataset.open === 'arch') { showArch = true; return paintList(); }
  if (b.dataset.open === 'archback') { showArch = false; return paintList(); }
  const [kind, id] = [b.dataset.open.split(':')[0], b.dataset.open.slice(b.dataset.open.indexOf(':') + 1)];
  if (kind === 'group') return ctx.go('group');
  if (kind === 'dm') return openDm(id);
  const c = contacts.find(x => x.id === id); if (!c) return;
  if (c.uid) return openDm(c.uid, {name: c.name, phone: c.phone});
  try {   // they may have joined since you saved them
    const s = await getDoc(doc(ctx.db, 'phones', key(c.phone)));
    if (s.exists() && s.data().uid !== ctx.me.uid) {
      await updateDoc(doc(ctx.db, 'users', ctx.me.uid, 'contacts', c.id), {uid: s.data().uid});
      return openDm(s.data().uid, {name: c.name, phone: c.phone});
    }
    ctx.say(c.name + ' is not on the app yet. Opening WhatsApp to invite them.');
    window.open(waUrl(c.phone) + '?text=' + encodeURIComponent('Hi ' + c.name + ', join our Data Science study group: ' + location.origin + location.pathname), '_blank', 'noopener');
  } catch (err) { ctx.say(err.message, 1); }
});

// ---- the "+" button ----
$('cadd').onclick = () => { $('cform').reset(); $('csheet').hidden = false; setTimeout(() => $('cname').focus(), 50); };
$('ccancel').onclick = () => $('csheet').hidden = true;
$('csheet').addEventListener('click', e => { if (e.target.id === 'csheet') $('csheet').hidden = true; });
$('cform').onsubmit = async e => {
  e.preventDefault(); if (!ctx) return;
  const {db, me, say, getProfile} = ctx, name = $('cname').value.trim().slice(0, 60), phone = $('cphone').value.trim().slice(0, 25), k = key(phone);
  if (!name) return say('Type their name.', 1);
  if (k.length < 9) return say('Type their full WhatsApp number.', 1);
  const p = getProfile() || {};
  if (k === key(p.phone)) return say('That is your own number.', 1);
  $('csave').disabled = true;
  try {
    const s = await getDoc(doc(db, 'phones', k)), uid = s.exists() ? s.data().uid : null;
    await setDoc(doc(db, 'users', me.uid, 'contacts', k), {name, phone, createdAt: serverTimestamp(), ...(uid ? {uid} : {})});
    $('csheet').hidden = true;
    if (uid) openDm(uid, {name, phone});
    else { say(name + ' saved. They are not on the app yet, so tap their name to invite them on WhatsApp.'); }
  } catch (err) { say(err.message, 1); }
  $('csave').disabled = false;
};
