// Status: a photo or colored text post that your group can see for 24 hours (like WhatsApp Status).
// Stored at groups/{gid}/status/{id}. Photos are shrunk on the phone and kept inside the post.
import {collection, addDoc, deleteDoc, doc, query, where, orderBy, onSnapshot, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {shrink} from './chat.js';

const $ = id => document.getElementById(id);
const COLORS = ['#075e54', '#7b4bd6', '#e0457b', '#2f80ed', '#c0732b', '#37474f'];
const DAY = 864e5, SHOW = 5000;
const ms = t => t && t.toMillis ? t.toMillis() : 0;
let ctx = null, unsub = null, list = [], view = null, timer = 0, bg = COLORS[0], photo = null;

const seenKey = () => 'sg-st-' + (ctx ? ctx.me.uid : '');
const seen = () => { try { return new Set(JSON.parse(localStorage.getItem(seenKey()) || '[]')); } catch (e) { return new Set(); } };
const markSeen = id => { const s = seen(); s.add(id); try { localStorage.setItem(seenKey(), JSON.stringify([...s].slice(-300))); } catch (e) {} };
const color = c => COLORS.includes(c) ? c : COLORS[0];
const alive = s => Date.now() - ms(s.createdAt) < DAY;

export function startStatus(c) {
  stopStatus(); ctx = c;
  if (!c.gid) return paint();
  unsub = onSnapshot(query(collection(c.db, 'groups', c.gid, 'status'), where('createdAt', '>', new Date(Date.now() - DAY)), orderBy('createdAt')), s => {
    list = s.docs.map(d => ({id: d.id, ...d.data({serverTimestamps: 'estimate'})})); paint();
  }, e => c.say(e.message, 1));
  paint();
}
export function stopStatus() {
  if (unsub) unsub(); unsub = null; list = []; closeView(); ctx = null;
  $('stbar').innerHTML = ''; $('stbar').hidden = true;
}

function paint() {
  const bar = $('stbar');
  if (!ctx || !ctx.gid) { bar.hidden = true; return; }
  const {me, esc} = ctx, sn = seen(), by = {};
  list.filter(alive).forEach(s => (by[s.uid] = by[s.uid] || []).push(s));
  const ring = a => a.every(s => sn.has(s.id)) ? 'seen' : 'new';
  const mine = by[me.uid] || []; delete by[me.uid];
  const bub = (uid, name, a, label) => `<button type="button" class="stb ${ring(a)}" data-uid="${esc(uid)}"><span class="av">${esc((name || '?').trim().charAt(0).toUpperCase())}</span><small>${esc(label)}</small></button>`;
  bar.innerHTML = `<button type="button" class="stb add" data-add="1"><span class="av"><i data-lucide="plus"></i></span><small>Add status</small></button>`
    + (mine.length ? bub(me.uid, ctx.name, mine, 'My status') : '')
    + Object.entries(by).map(([uid, a]) => bub(uid, a[0].name, a, String(a[0].name || '').split(' ')[0])).join('');
  bar.hidden = false; if (window.lucide) lucide.createIcons();
}
$('stbar').addEventListener('click', e => {
  const b = e.target.closest('.stb'); if (!b || !ctx) return;
  if (b.dataset.add) return openComposer();
  openView(b.dataset.uid);
});

// ---- viewer: tap the right side for next, the left for back; it moves on by itself ----
function openView(uid) {
  const a = list.filter(s => s.uid === uid && alive(s)); if (!a.length) return;
  const sn = seen(), first = a.findIndex(s => !sn.has(s.id));
  view = {a, i: first < 0 ? 0 : first}; $('sview').hidden = false; show();
}
function show() {
  clearTimeout(timer);
  const {a, i} = view, s = a[i], {esc} = ctx;
  markSeen(s.id);
  $('svbars').innerHTML = a.map((_, k) => `<i class="${k < i ? 'done' : k === i ? 'on' : ''}"></i>`).join('');
  $('svname').textContent = s.uid === ctx.me.uid ? 'My status' : s.name;
  $('svtime').textContent = s.createdAt ? new Date(ms(s.createdAt)).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
  const photoOk = s.img && /^data:image\//.test(s.img);
  $('svbody').style.background = photoOk ? '#000' : color(s.bg);
  $('svbody').innerHTML = (photoOk ? `<img src="${esc(s.img)}" alt="Status photo">` : '') + (s.text ? `<p class="${photoOk ? 'cap' : ''}">${esc(s.text)}</p>` : '');
  $('svdel').hidden = s.uid !== ctx.me.uid;
  timer = setTimeout(next, SHOW);
}
const next = () => { if (!view) return; if (view.i < view.a.length - 1) { view.i++; show(); } else closeView(); };
const back = () => { if (view && view.i > 0) { view.i--; show(); } };
function closeView() { clearTimeout(timer); view = null; $('sview').hidden = true; $('svbody').innerHTML = ''; if (ctx) paint(); }
$('svbody').onclick = e => (e.clientX < innerWidth / 3 ? back() : next());
$('svx').onclick = closeView;
$('svdel').onclick = async () => {
  if (!view || !ctx) return;
  const s = view.a[view.i]; closeView();
  try { await deleteDoc(doc(ctx.db, 'groups', ctx.gid, 'status', s.id)); ctx.say('Status deleted.'); }
  catch (err) { ctx.say(err.message, 1); }
};
document.addEventListener('keydown', e => { if (view && e.key === 'Escape') closeView(); });

// ---- composer ----
const paintComposer = () => {
  $('scprev').style.background = photo ? '#000' : bg;
  $('scimg').hidden = !photo; if (photo) $('scimg').src = photo.img;
  $('sccolors').hidden = !!photo;
  $('sccolors').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === bg));
};
$('sccolors').innerHTML = COLORS.map(c => `<button type="button" data-c="${c}" style="background:${c}" aria-label="Color"></button>`).join('');
$('sccolors').onclick = e => { const b = e.target.closest('button'); if (b) { bg = b.dataset.c; paintComposer(); } };
function openComposer() { photo = null; $('sctext').value = ''; bg = COLORS[0]; paintComposer(); $('scomp').hidden = false; setTimeout(() => $('sctext').focus(), 50); }
$('scphoto').onclick = () => $('scfile').click();
$('scfile').onchange = async () => {
  const f = $('scfile').files[0]; $('scfile').value = ''; if (!f) return;
  try { photo = await shrink(f); paintComposer(); } catch (e) { ctx && ctx.say('Could not use that photo. Try another one.', 1); }
};
$('scomp').addEventListener('click', e => { if (e.target.id === 'scomp') $('scomp').hidden = true; });
$('scpost').onclick = async () => {
  if (!ctx || !ctx.gid) return;
  const text = $('sctext').value.trim().slice(0, 300);
  if (!text && !photo) return ctx.say('Write something or add a photo.', 1);
  $('scpost').disabled = true;
  try {
    await addDoc(collection(ctx.db, 'groups', ctx.gid, 'status'), {uid: ctx.me.uid, name: ctx.name || 'Me', text, bg, createdAt: serverTimestamp(), exp: new Date(Date.now() + DAY), ...(photo ? {img: photo.img, w: photo.w, h: photo.h} : {})});
    $('scomp').hidden = true; photo = null; ctx.say('Status posted. Your group can see it for 24 hours.');
  } catch (err) { ctx.say(err.message, 1); }
  $('scpost').disabled = false;
};
