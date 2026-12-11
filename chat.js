// "Seen by" for the group chat, and one-to-one private chats.
import {doc, collection, setDoc, updateDoc, writeBatch, serverTimestamp, query, where, orderBy, limitToLast, onSnapshot} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
let db, me, gid, members = [], say, esc;
let subs = [], dmSub = null, other = null;
let reads = {}, chats = {}, last = {}, marked = 0;

const ms = t => t ? t.toMillis() : 0;
const pid = uid => [me.uid, uid].sort().join('_');
const clock = t => t ? t.toDate().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
const watching = () => !document.hidden && !$('tab-group').hidden && $('ginfo').hidden && $('dm').hidden;

export function stopChat() {
  subs.forEach(f => f()); subs = []; closeDm();
  reads = {}; chats = {}; last = {}; marked = 0;
}

export function startChat(ctx) {
  stopChat();
  ({db, me, gid, members, say, esc} = ctx);
  subs.push(onSnapshot(collection(db, 'groups', gid, 'reads'), s => {
    reads = Object.fromEntries(s.docs.map(d => [d.id, ms(d.data({serverTimestamps: 'estimate'}).at)]));
    paintSeen();
  }, e => say(e.message, 1)));
  subs.push(onSnapshot(query(collection(db, 'dms'), where('members', 'array-contains', me.uid)), s => {
    chats = Object.fromEntries(s.docs.map(d => [d.id, d.data({serverTimestamps: 'estimate'})]));
    paintDots(); paintDmSeen(); markDm();
  }, e => say(e.message, 1)));
}

// ---- group "Seen by" ----
export function groupMessages(map) { last = map; markRead(); paintSeen(); }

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
  document.querySelector('#nav [data-tab=group]').classList.toggle('new', any);
}

function openDm(uid) {
  const who = members.find(m => m.uid === uid); if (!who) return;
  closeDm(); other = uid;
  $('dmname').textContent = who.name; $('dm').hidden = false; $('dmmsgs').innerHTML = '';
  dmSub = onSnapshot(query(collection(db, 'dms', pid(uid), 'messages'), orderBy('createdAt'), limitToLast(100)), s => {
    $('dmmsgs').innerHTML = s.docs.map(d => {
      const m = d.data({serverTimestamps: 'estimate'}), mine = m.uid === me.uid;
      return `<div class="m ${mine ? 'me' : ''}" data-at="${ms(m.createdAt)}"><p>${esc(m.text)}</p><small>${clock(m.createdAt)}<span class="seen"></span></small></div>`;
    }).join('');
    paintDmSeen(); markDm(); $('dmmsgs').scrollTop = 1e9;
  }, e => say(e.message, 1));
}

function closeDm() { if (dmSub) dmSub(); dmSub = null; other = null; $('dm').hidden = true; }

function paintDmSeen() {
  if (!other) return;
  const at = ms(((chats[pid(other)] || {}).seen || {})[other]);
  document.querySelectorAll('#dmmsgs .m.me').forEach(el => el.querySelector('.seen').textContent = at >= +el.dataset.at ? ' ✓✓ Seen' : ' ✓');
}

function markDm() {
  if (!other || document.hidden || !unread(chats[pid(other)])) return;
  updateDoc(doc(db, 'dms', pid(other)), {['seen.' + me.uid]: serverTimestamp()}).catch(e => say(e.message, 1));
}

$('dmsend').onsubmit = async e => {
  e.preventDefault();
  const text = $('dmtext').value.trim(); if (!text || !other) return;
  $('dmtext').value = '';
  const id = pid(other), b = writeBatch(db);
  b.set(doc(db, 'dms', id), {members: id.split('_'), gid, by: me.uid, at: serverTimestamp()}, {merge: true});
  b.set(doc(collection(db, 'dms', id, 'messages')), {uid: me.uid, gid, text: text.slice(0, 1000), createdAt: serverTimestamp()});
  try { await b.commit(); } catch (err) { say(err.message, 1); }
};
$('dmback').onclick = () => { closeDm(); markRead(); };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-dm]'); if (b) return openDm(b.dataset.dm);
  const s = e.target.closest('#msgs .seen'); if (s && s.dataset.names) say('Seen by ' + s.dataset.names);
});
document.addEventListener('visibilitychange', () => { markRead(); markDm(); });
