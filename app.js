import {firebaseConfig as cfg, ADMIN_EMAIL, MIN_SIZE, MAX_SIZE} from './firebase-config.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, GoogleAuthProvider, signInWithPopup} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, writeBatch, serverTimestamp, query, orderBy, limitToLast, onSnapshot} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const app = initializeApp(cfg), auth = getAuth(app), db = getFirestore(app);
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
const go = t => { ['group','prof','admin'].forEach(x => $('tab-' + x).hidden = x !== t); document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); $('msgs').scrollTop = 1e9; };
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => go(b.dataset.tab));

// ---- sign in / out ----
const cred = fn => async () => {
  try { await fn(auth, $('email').value.trim(), $('pass').value); }
  catch (e) { say(e.code.replace('auth/', '').replace(/-/g, ' '), 1); }
};
$('signin').onclick = cred(signInWithEmailAndPassword);
$('signup').onclick = cred(createUserWithEmailAndPassword);
$('google').onclick = async () => { try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) { say(e.code.replace('auth/', '').replace(/-/g, ' '), 1); } };
$('out').onclick = () => signOut(auth);

onAuthStateChanged(auth, async u => {
  me = u; $('auth').hidden = !!u; $('shell').hidden = !u;
  if (unsub) { unsub(); unsub = null; }
  if (!u) return;
  const em = u.email.toLowerCase();
  isAdmin = em === SUPER || (await getDoc(doc(db, 'admins', em))).exists();
  document.querySelector('[data-tab=admin]').hidden = !isAdmin;
  $('addadm').hidden = em !== SUPER;
  await loadProfile();
  go(profile && profile.groupId ? 'group' : 'prof');
  if (isAdmin) loadAdmin();
});

// ---- preferences ----
async function loadProfile() {
  const s = await getDoc(doc(db, 'users', me.uid));
  profile = s.exists() ? s.data() : null;
  const p = profile || {};
  $('name').value = p.name || ''; $('phone').value = p.phone || '';
  $('level').value = p.level || 'Beginner'; $('lead').value = p.canLead || 'Maybe';
  setPicked('days', p.days); setPicked('times', p.times);
  $('ptitle').textContent = p.name ? 'Welcome, ' + p.name : 'Welcome! Tell us when you are free';
  await showGroup();
}
$('prof').onsubmit = async e => {
  e.preventDefault();
  const days = picked('days'), times = picked('times');
  if (!days.length || !times.length) return say('Pick at least one day and one time.', 1);
  try {
    await setDoc(doc(db, 'users', me.uid), {
      name: $('name').value.trim(), phone: $('phone').value.trim(), level: $('level').value,
      canLead: $('lead').value, days, times, email: me.email, updatedAt: serverTimestamp()
    }, {merge: true});
    say('Preferences saved.');
    await loadProfile();
    if (!profile.groupId) { await autoJoin(); await loadProfile(); say('Welcome! You are in your group.'); go('group'); }
  } catch (err) { say(err.message, 1); }
};

// ---- instant group: join a group with space that shares a slot, or start one ----
async function autoJoin(retry = 1) {
  try {
    const gs = (await getDocs(collection(db, 'groups'))).docs.map(d => ({id: d.id, ...d.data()}));
    const mine = DAYS.flatMap(d => TIMES.map(t => d + ' ' + t)).filter(s => slotsOf(profile).includes(s));
    const cand = gs.filter(g => g.memberIds.length < MAX_SIZE && mine.includes(g.slot)).sort((a, b) => b.memberIds.length - a.memberIds.length)[0];
    const m = {uid: me.uid, name: profile.name}, b = writeBatch(db);
    let gid;
    if (cand) { gid = cand.id; b.update(doc(db, 'groups', gid), {members: [...cand.members, m], memberIds: [...cand.memberIds, me.uid]}); }
    else {
      const ref = doc(collection(db, 'groups')); gid = ref.id;
      b.set(ref, {name: 'Group ' + (gs.length + 1), slot: mine[0], members: [m], memberIds: [me.uid], leaderUid: me.uid, meetLink: '', createdAt: serverTimestamp()});
    }
    b.update(doc(db, 'users', me.uid), {groupId: gid});
    await b.commit();
  } catch (err) { if (retry) return autoJoin(0); say(err.message, 1); }
}

// ---- my group and chat ----
const msgHtml = m => {
  const mine = m.uid === me.uid, d = m.createdAt && m.createdAt.toDate();
  return `<div class="m ${mine ? 'me' : ''}">${mine ? '' : `<b>${esc(m.name)}</b>`}<p>${esc(m.text)}</p><small>${d ? d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''}</small></div>`;
};
async function showGroup() {
  const has = !!(profile && profile.groupId);
  ['gbar', 'msgs', 'send'].forEach(i => $(i).hidden = !has);
  $('empty').hidden = has; $('linkrow').hidden = true;
  if (unsub) { unsub(); unsub = null; }
  if (!has) {
    $('empty').innerHTML = profile ? `<h2>Welcome, ${esc(profile.name)}</h2><p>Your preferences are saved. Your group chat appears here as soon as groups are formed.</p>`
      : '<h2>Welcome</h2><p>Open the profile tab (person icon) and save your preferences to get a group.</p>';
    return;
  }
  const g = (await getDoc(doc(db, 'groups', profile.groupId))).data();
  const lead = g.members.find(m => m.uid === g.leaderUid);
  $('gname').textContent = g.name;
  $('gsub').textContent = g.members.map(m => m.name).join(', ');
  $('slot').textContent = g.slot + ', leader: ' + (lead ? lead.name : 'not set');
  $('join').hidden = !g.meetLink; $('join').href = g.meetLink || '#';
  $('linkbtn').hidden = g.leaderUid !== me.uid;
  $('link').value = g.meetLink || ''; $('savelink').dataset.save = profile.groupId;
  unsub = onSnapshot(query(collection(db, 'groups', profile.groupId, 'messages'), orderBy('createdAt'), limitToLast(100)), snap => {
    $('msgs').innerHTML = snap.docs.map(d => msgHtml(d.data({serverTimestamps: 'estimate'}))).join('');
    $('msgs').scrollTop = 1e9;
  }, err => say(err.message, 1));
}
$('linkbtn').onclick = () => $('linkrow').hidden = !$('linkrow').hidden;
$('send').onsubmit = async e => {
  e.preventDefault();
  const t = $('text').value.trim(); if (!t) return;
  $('text').value = '';
  try { await addDoc(collection(db, 'groups', profile.groupId, 'messages'), {uid: me.uid, name: profile.name, text: t.slice(0, 1000), createdAt: serverTimestamp()}); }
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
  $('stats').textContent = `${us.length} signed up, ${us.filter(u => !u.groupId).length} waiting, ${gs.length} groups.`;
  $('glist').innerHTML = gs.map(g => `<div class="card"><b>${esc(g.name)}</b><br>${esc(g.slot)}<details><summary>${g.members.length} people</summary>${g.members.map(m => esc(m.name) + ' ' + esc((U[m.uid] || {}).phone || '')).join('<br>')}</details>${linkBox(g.id, g.meetLink)}</div>`).join('');
  if (me.email.toLowerCase() === SUPER) {
    const ad = (await getDocs(collection(db, 'admins'))).docs;
    $('alist').innerHTML = ad.map(d => `<div class="card row">${esc(d.id)}<button class="alt" data-rm="${esc(d.id)}">Remove</button></div>`).join('');
  }
}

$('form').onclick = async () => {
  try {
    const us = (await getDocs(collection(db, 'users'))).docs.map(d => ({id: d.id, ...d.data()}));
    const gs = (await getDocs(collection(db, 'groups'))).docs.map(d => ({id: d.id, ...d.data()}));
    const acct = new Set(us.filter(u => !u.imported && u.phone).map(u => key(u.phone)));
    let pool = us.filter(u => !u.groupId && u.days?.length && u.times?.length && !(u.imported && acct.has(key(u.phone))));
    const ops = [], touched = new Set();
    const put = (g, u) => {
      g.members.push({uid: u.id, name: u.name}); g.memberIds.push(u.id); u.groupId = g.id;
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
      g.members = g.members.map(x => x.uid === m.id ? {uid: u.id, name: u.name} : x);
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
        ops.push(b => b.set(g.ref, {name: 'Group ' + (gs.length + made), slot, members: g.members, memberIds: g.memberIds,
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
$('exp').onclick = () => {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const lines = [['Group', 'Slot', 'Role', 'Name', 'Phone', 'From'].map(q).join(',')];
  Gs.forEach(g => g.members.forEach(m => lines.push([g.name, g.slot, g.leaderUid === m.uid ? 'Leader' : '', m.name, (U[m.uid] || {}).phone, (U[m.uid] || {}).imported ? 'form' : 'site'].map(q).join(','))));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], {type: 'text/csv'})); a.download = 'groups.csv'; a.click();
};
lucide.createIcons();
