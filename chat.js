// "Seen by" for the group chat, private chats, message selection (reply, copy, forward, delete), the person sheet, photos, voice notes and documents.
import {doc, collection, setDoc, updateDoc, addDoc, deleteDoc, writeBatch, serverTimestamp, query, where, orderBy, limitToLast, onSnapshot} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
let db, me, gid, members = [], say, esc, self = {name: '', phone: ''};
let extra = {};                         // people outside my group (saved contacts and private chats): uid -> {name, phone}
let onList = () => {};
export const onChange = f => { onList = f; };
export const setPeople = m => { extra = m || {}; };
const who = uid => members.find(m => m.uid === uid) || extra[uid];
export function listData() { return {chats, last, reads, gid, me}; }
let subs = [], dmSub = null, other = null;
let reads = {}, chats = {}, last = {}, marked = 0;
let pins = [], pinAt = 0, found = [], fi = -1, newCount = 0;
let rec = null;                        // the voice note being recorded
let sel = new Set(), selBox = null;   // selected message ids, and the chat box they are in

const ms = t => t ? t.toMillis() : 0;
const pid = uid => [me.uid, uid].sort().join('_');
const clock = t => t ? t.toDate().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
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
const waUrl = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '233' + d.slice(1); return 'https://wa.me/' + d; };

export function stopChat() {
  subs.forEach(f => f()); subs = []; closeDm(); cancelRec();
  reads = {}; chats = {}; last = {}; marked = 0; pins = []; pinAt = 0; newCount = 0; closeSearch(); paintPins(); paintDown();
}

export function startChat(ctx) {
  stopChat();
  ({db, me, gid, members, say, esc} = ctx);
  self = ctx.self || self;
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
  last = map; applyHidden($('msgs')); paintSel(); icons(); markRead(); paintSeen(); paintPins(); paintDown(); if (!$('sbar').hidden) runSearch(true); onList();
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
  if (!who(uid) && info) extra[uid] = info;
  const w = who(uid); if (!w) return;
  closeDm(); other = uid;
  $('dmname').textContent = w.name; $('dmsub').textContent = (w.phone ? w.phone + ' · ' : '') + 'tap for options'; $('dm').hidden = false; $('dmmsgs').innerHTML = ''; syncMic();
  dmSub = onSnapshot(query(collection(db, 'dms', pid(uid), 'messages'), orderBy('createdAt'), limitToLast(100)), s => {
    $('dmmsgs').innerHTML = s.docs.map(d => {
      const m = d.data({serverTimestamps: 'estimate'}), mine = m.uid === me.uid;
      return `<div class="m ${mine ? 'me' : ''}" data-id="${d.id}" data-uid="${esc(m.uid)}" data-at="${ms(m.createdAt)}">${m.fwd ? FWD : ''}${picHtml(m)}${audHtml(m)}${docHtml(m)}${m.text ? `<p>${esc(m.text)}</p>` : ''}<small>${clock(m.createdAt)}<span class="seen"></span></small></div>`;
    }).join('');
    applyHidden($('dmmsgs')); paintSel(); icons();
    paintDmSeen(); markDm(); $('dmmsgs').scrollTop = 1e9;
  }, e => say(e.message, 1));
}

function closeDm() { cancelRec(); clearSel(); if (dmSub) dmSub(); dmSub = null; other = null; $('dm').hidden = true; }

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
  const lt = String(data.text || (data.img ? '📷 Photo' : data.aud ? '🎤 Voice message' : data.doc ? '📄 ' + data.dn : '')).slice(0, 80);
  b.set(doc(db, 'dms', id), {members: id.split('_'), by: me.uid, at: serverTimestamp(), lt, nm: {[me.uid]: self.name || 'Someone'}, ph: {[me.uid]: self.phone || ''}}, {merge: true});
  b.set(doc(collection(db, 'dms', id, 'messages')), {uid: me.uid, createdAt: serverTimestamp(), ...data});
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
const label = el => textOf(el) || (el.querySelector('.vn') ? '🎤 Voice message' : el.querySelector('.doc') ? '📄 ' + el.querySelector('.doc').dataset.name : '📷 Photo');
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
  const one = sel.size === 1 && selBox && selBox.id === 'msgs';
  $('selreply').hidden = !one; $('selpin').hidden = !one;
  if (one) { const was = pins.some(p => p.id === [...sel][0]); $('selpin').innerHTML = `<i data-lucide="${was ? 'pin-off' : 'pin'}"></i>`; $('selpin').setAttribute('aria-label', was ? 'Unpin message' : 'Pin message'); icons(); }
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
  const t = els.length === 1 ? label(els[0]) : els.map(el => {
    const w = el.classList.contains('me') ? 'You' : ((el.querySelector('.who') || {}).textContent || $('dmname').textContent);
    return w + ': ' + label(el);
  }).join('\n');
  await copyText(t); clearSel(); say('Copied.');
};

// forward
let fwdItems = [], fwdTo = new Set();
const itemOf = el => {
  const i = el.querySelector('img.pic'), a = el.querySelector('.vn audio'), d = el.querySelector('.doc');
  return {text: textOf(el), img: i ? i.src : '', w: i ? +i.dataset.w : 0, h: i ? +i.dataset.h : 0, aud: a ? a.getAttribute('src') : '', dur: a ? +a.closest('.vn').dataset.dur : 0,
    doc: d ? d.dataset.src : '', dn: d ? d.dataset.name : '', ds: d ? +d.dataset.size : 0};
};
const payOf = x => ({text: x.text.slice(0, 1000), fwd: true, ...(x.img ? {img: x.img, w: x.w || 4, h: x.h || 3} : {}), ...(x.aud ? {aud: x.aud, dur: x.dur || 1} : {}), ...(x.doc ? {doc: x.doc, dn: x.dn, ds: x.ds || 1} : {})});
$('selfwd').onclick = () => {
  fwdItems = ordered().map(itemOf).filter(x => x.text || x.img || x.aud || x.doc); if (!fwdItems.length) return;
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
  try { await Promise.all(ids.map(i => deleteDoc(doc(db, ...p, i)))); say('Deleted for everyone.'); }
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
  found = !q ? [] : [...gbox().querySelectorAll('.m')].filter(el => [el.querySelector('p'), el.querySelector('.dn'), el.querySelector('.who')]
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
