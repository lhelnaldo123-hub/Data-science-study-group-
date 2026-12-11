// "Seen by" for the group chat, private chats, message selection (reply, copy, forward, delete), the person sheet and photos.
import {doc, collection, setDoc, updateDoc, addDoc, deleteDoc, writeBatch, serverTimestamp, query, where, orderBy, limitToLast, onSnapshot} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
let db, me, gid, members = [], say, esc;
let subs = [], dmSub = null, other = null;
let reads = {}, chats = {}, last = {}, marked = 0;
let sel = new Set(), selBox = null;   // selected message ids, and the chat box they are in

const ms = t => t ? t.toMillis() : 0;
const pid = uid => [me.uid, uid].sort().join('_');
const clock = t => t ? t.toDate().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
const watching = () => !document.hidden && !$('tab-group').hidden && $('ginfo').hidden && $('dm').hidden;
const icons = () => { if (window.lucide) lucide.createIcons(); };
const FWD = '<div class="fwd"><i data-lucide="forward"></i>Forwarded</div>';
export const picHtml = m => (m.img && /^data:image\//.test(m.img))
  ? `<img class="pic" src="${esc(m.img)}" data-w="${+m.w || 0}" data-h="${+m.h || 0}" style="aspect-ratio:${+m.w || 4}/${+m.h || 3}" alt="Photo">` : '';
const waUrl = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '233' + d.slice(1); return 'https://wa.me/' + d; };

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
  last = map; applyHidden($('msgs')); paintSel(); icons(); markRead(); paintSeen();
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
  document.querySelector('#nav [data-tab=group]').classList.toggle('new', any);
}

function openDm(uid) {
  const who = members.find(m => m.uid === uid); if (!who) return;
  closeDm(); other = uid;
  $('dmname').textContent = who.name; $('dm').hidden = false; $('dmmsgs').innerHTML = '';
  dmSub = onSnapshot(query(collection(db, 'dms', pid(uid), 'messages'), orderBy('createdAt'), limitToLast(100)), s => {
    $('dmmsgs').innerHTML = s.docs.map(d => {
      const m = d.data({serverTimestamps: 'estimate'}), mine = m.uid === me.uid;
      return `<div class="m ${mine ? 'me' : ''}" data-id="${d.id}" data-uid="${esc(m.uid)}" data-at="${ms(m.createdAt)}">${m.fwd ? FWD : ''}${picHtml(m)}${m.text ? `<p>${esc(m.text)}</p>` : ''}<small>${clock(m.createdAt)}<span class="seen"></span></small></div>`;
    }).join('');
    applyHidden($('dmmsgs')); paintSel(); icons();
    paintDmSeen(); markDm(); $('dmmsgs').scrollTop = 1e9;
  }, e => say(e.message, 1));
}

function closeDm() { clearSel(); if (dmSub) dmSub(); dmSub = null; other = null; $('dm').hidden = true; }

function paintDmSeen() {
  if (!other) return;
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
  b.set(doc(db, 'dms', id), {members: id.split('_'), gid, by: me.uid, at: serverTimestamp()}, {merge: true});
  b.set(doc(collection(db, 'dms', id, 'messages')), {uid: me.uid, gid, createdAt: serverTimestamp(), ...data});
  await b.commit();
}
function putGroup(data) {
  const mine = members.find(m => m.uid === me.uid);
  return addDoc(collection(db, 'groups', gid, 'messages'), {uid: me.uid, name: mine ? mine.name : 'Me', createdAt: serverTimestamp(), ...data});
}

$('dmsend').onsubmit = async e => {
  e.preventDefault();
  const text = $('dmtext').value.trim(); if (!text || !other) return;
  $('dmtext').value = '';
  try { await putDm(other, {text: text.slice(0, 1000)}); } catch (err) { say(err.message, 1); }
};
$('dmback').onclick = () => { closeDm(); markRead(); };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-dm]'); if (b) return openDm(b.dataset.dm);
  const s = e.target.closest('#msgs .seen'); if (s && s.dataset.names) say('Seen by ' + s.dataset.names);
});
document.addEventListener('visibilitychange', () => { markRead(); markDm(); });

// ---- selecting messages (works in the group chat and in private chats) ----
const textOf = el => (el.querySelector('p') || {}).textContent || '';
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
  $('selreply').hidden = !(sel.size === 1 && selBox && selBox.id === 'msgs');
}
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
    const el = e.target.closest('.m[data-id]'); if (!el || e.target.closest('a')) return;
    const t = e.touches[0];
    cancelLp();
    lp = {x: t.clientX, y: t.clientY, timer: setTimeout(() => {
      lp = null; lpAt = Date.now();
      if (!el.classList.contains('sel')) pick(el, box);
      if (navigator.vibrate) navigator.vibrate(20);
    }, 450)};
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
    if (Date.now() - lpAt > 800 && !el.classList.contains('sel')) pick(el, box);
  });
  // while selecting, a tap adds or removes a message; otherwise a tap on a name opens the person sheet
  box.addEventListener('click', e => {
    if (Date.now() - lpAt < 700) { e.preventDefault(); e.stopPropagation(); return; }
    const el = e.target.closest('.m[data-id]');
    if (sel.size) { if (el) { e.preventDefault(); e.stopPropagation(); pick(el, box); } return; }
    const who = e.target.closest('.who');
    if (who) { e.stopPropagation(); openPerson(who.dataset.uid); }
  }, true);
}
wire($('msgs')); wire($('dmmsgs'));

$('selx').onclick = clearSel;
$('selreply').onclick = () => { const id = [...sel][0]; clearSel(); document.dispatchEvent(new CustomEvent('msg-reply', {detail: id})); };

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
  const t = els.length === 1 ? (textOf(els[0]) || '📷 Photo') : els.map(el => {
    const w = el.classList.contains('me') ? 'You' : ((el.querySelector('.who') || {}).textContent || $('dmname').textContent);
    return w + ': ' + (textOf(el) || '📷 Photo');
  }).join('\n');
  await copyText(t); clearSel(); say('Copied.');
};

// forward
let fwdItems = [], fwdTo = new Set();
const itemOf = el => { const i = el.querySelector('img.pic'); return {text: textOf(el), img: i ? i.src : '', w: i ? +i.dataset.w : 0, h: i ? +i.dataset.h : 0}; };
const payOf = x => ({text: x.text.slice(0, 1000), fwd: true, ...(x.img ? {img: x.img, w: x.w || 4, h: x.h || 3} : {})});
$('selfwd').onclick = () => {
  fwdItems = ordered().map(itemOf).filter(x => x.text || x.img); if (!fwdItems.length) return;
  fwdTo.clear();
  const t = [{id: 'group', name: $('gname').textContent || 'Group chat', sub: 'Group chat'}];
  members.forEach(m => { if (m.uid !== me.uid && !String(m.uid).startsWith('imp_')) t.push({id: m.uid, name: m.name, sub: 'Private chat'}); });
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
  try { await Promise.all(ids.map(i => deleteDoc(doc(db, ...p, i)))); say('Deleted for everyone.'); }
  catch (err) { say(err.message, 1); }
};

// ---- tap a person's name: message in the app, WhatsApp, or call ----
let pUid = null;
function openPerson(uid) {
  const m = members.find(x => x.uid === uid); if (!m || uid === me.uid) return;
  pUid = uid;
  const ph = m.phone || '';
  $('pav').textContent = (m.name || '?').trim().charAt(0).toUpperCase();
  $('pname').textContent = m.name; $('pphone').textContent = ph || 'No phone number saved';
  $('pdm').hidden = String(uid).startsWith('imp_') || other === uid;
  $('pwa').hidden = !ph; $('pwa').href = ph ? waUrl(ph) : '#';
  $('pcall').hidden = !ph; $('pcall').href = ph ? 'tel:' + ph : '#';
  $('psheet').hidden = false; icons();
}
$('pdm').onclick = () => { $('psheet').hidden = true; openDm(pUid); };
$('pwa').onclick = $('pcall').onclick = () => setTimeout(() => $('psheet').hidden = true, 200);
$('dmhead').onclick = () => { if (other) openPerson(other); };
['fwd', 'dlg', 'psheet'].forEach(id => $(id).addEventListener('click', e => { if (e.target.id === id) $(id).hidden = true; }));

// ---- photos: attach menu, camera, gallery, preview, full-screen view ----
// Photos are shrunk on the phone and stored inside the message, so no Firebase Storage is needed.
const shrink = file => new Promise((ok, no) => {
  const url = URL.createObjectURL(file), im = new Image();
  im.onerror = () => { URL.revokeObjectURL(url); no(new Error('bad image')); };
  im.onload = () => {
    URL.revokeObjectURL(url);
    const c = document.createElement('canvas'), x = c.getContext('2d');
    let s = Math.min(1, 1280 / Math.max(im.naturalWidth, im.naturalHeight)), q = 0.72, out = '', w = 0, h = 0;
    for (let i = 0; i < 8; i++) {
      w = Math.max(1, Math.round(im.naturalWidth * s)); h = Math.max(1, Math.round(im.naturalHeight * s));
      c.width = w; c.height = h;
      x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(im, 0, 0, w, h);
      out = c.toDataURL('image/jpeg', q);
      if (out.length < 400000) break;      // about 300 KB of picture
      q = Math.max(0.45, q - 0.08); s *= 0.85;
    }
    out.length < 600000 ? ok({img: out, w, h}) : no(new Error('too big'));
  };
  im.src = url;
});

let att = null, attTo = 'group';           // the photo waiting in the preview, and who it is for
const openAttach = to => { if (to !== 'group' && !to) return; attTo = to; $('asheet').hidden = false; icons(); };
$('attach').onclick = () => openAttach('group');
$('dmattach').onclick = () => openAttach(other);
$('acam').onclick = () => { $('asheet').hidden = true; $('fcam').click(); };
$('agal').onclick = () => { $('asheet').hidden = true; $('fgal').click(); };
$('adoc').onclick = () => { $('asheet').hidden = true; say('Documents come in a later step.'); };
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
