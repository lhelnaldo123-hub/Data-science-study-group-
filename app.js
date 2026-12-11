import {firebaseConfig as cfg, ADMIN_EMAIL, MIN_SIZE, MAX_SIZE} from './firebase-config.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs, writeBatch, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const app = initializeApp(cfg), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
const DAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const TIMES = ['Morning','Afternoon','Evening','Late night'];
const LEVELS = {'Beginner':0, 'Some experience':1, 'Comfortable':2};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const say = (t, bad) => { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; };
const boxes = (id, list) => $(id).insertAdjacentHTML('beforeend', list.map(x => `<label class="chip"><input type="checkbox" value="${x}">${x}</label>`).join(''));
const picked = id => [...$(id).querySelectorAll('input:checked')].map(i => i.value);
const setPicked = (id, v = []) => $(id).querySelectorAll('input').forEach(i => i.checked = v.includes(i.value));
const slotsOf = u => u.days.flatMap(d => u.times.map(t => d + ' ' + t));
boxes('days', DAYS); boxes('times', TIMES);

let me = null, profile = null;

// ---- sign in / out ----
const cred = fn => async () => {
  try { await fn(auth, $('email').value.trim(), $('pass').value); }
  catch (e) { say(e.code.replace('auth/', '').replace(/-/g, ' '), 1); }
};
$('signin').onclick = cred(signInWithEmailAndPassword);
$('signup').onclick = cred(createUserWithEmailAndPassword);
$('out').onclick = () => signOut(auth);

onAuthStateChanged(auth, async u => {
  me = u; $('auth').hidden = !!u; $('app').hidden = !u; $('out').hidden = !u; say('');
  if (!u) return;
  await loadProfile();
  $('admin').hidden = u.email.toLowerCase() !== ADMIN_EMAIL.toLowerCase();
  if (!$('admin').hidden) loadAdmin();
});

// ---- preferences ----
async function loadProfile() {
  const s = await getDoc(doc(db, 'users', me.uid));
  profile = s.exists() ? s.data() : null;
  const p = profile || {};
  $('name').value = p.name || ''; $('phone').value = p.phone || '';
  $('level').value = p.level || 'Beginner'; $('lead').value = p.canLead || 'Maybe';
  setPicked('days', p.days); setPicked('times', p.times);
  showGroup();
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
    say('Preferences saved. You will see your group here once groups are formed.');
    await loadProfile();
  } catch (err) { say(err.message, 1); }
};

// ---- my group ----
const linkBox = (id, l) => `<div class="row"><input data-link="${id}" placeholder="Paste Meet or Zoom link" value="${esc(l)}"><button data-save="${id}">Save link</button></div>`;
async function showGroup() {
  const el = $('group');
  if (!profile) { el.innerHTML = ''; return; }
  if (!profile.groupId) { el.innerHTML = '<h2>Waiting for a group</h2><p>Your preferences are saved. Your group appears here once groups are formed.</p>'; return; }
  const g = (await getDoc(doc(db, 'groups', profile.groupId))).data();
  const lead = g.members.find(m => m.uid === g.leaderUid);
  el.innerHTML = `<h2>${esc(g.name)}</h2><p class="slot">${esc(g.slot)}</p>
    <p>Leader: ${esc(lead ? lead.name : 'not set')}</p><p>${g.members.map(m => esc(m.name)).join(', ')}</p>`
    + (g.meetLink ? `<a class="btn" href="${esc(g.meetLink)}" target="_blank" rel="noopener">Join meeting</a>` : '<p>The meeting link has not been added yet.</p>')
    + (g.leaderUid === me.uid ? linkBox(profile.groupId, g.meetLink) : '');
}
document.addEventListener('click', async e => {
  const id = e.target.dataset.save; if (!id) return;
  const v = document.querySelector(`[data-link="${id}"]`).value.trim();
  if (v && !/^https:\/\//.test(v)) return say('The link must start with https://', 1);
  try {
    await updateDoc(doc(db, 'groups', id), {meetLink: v}); say('Link saved.');
    if (!$('admin').hidden) loadAdmin();
    showGroup();
  } catch (err) { say(err.message, 1); }
});

// ---- admin ----
async function loadAdmin() {
  const us = (await getDocs(collection(db, 'users'))).docs.map(d => d.data());
  const gs = (await getDocs(collection(db, 'groups'))).docs.map(d => ({id: d.id, ...d.data()}));
  $('stats').textContent = `${us.length} signed up, ${us.filter(u => !u.groupId).length} waiting, ${gs.length} groups.`;
  $('glist').innerHTML = gs.map(g => `<div class="card"><b>${esc(g.name)}</b><br>${esc(g.slot)}, ${g.members.length} people${linkBox(g.id, g.meetLink)}</div>`).join('');
}

$('form').onclick = async () => {
  try {
    const us = (await getDocs(collection(db, 'users'))).docs.map(d => ({id: d.id, ...d.data()}));
    const gs = (await getDocs(collection(db, 'groups'))).docs.map(d => ({id: d.id, ...d.data()}));
    let pool = us.filter(u => !u.groupId && u.days?.length && u.times?.length);
    const ops = [], touched = new Set();
    const put = (g, u) => {
      g.members.push({uid: u.id, name: u.name}); g.memberIds.push(u.id); u.groupId = g.id;
      ops.push(b => b.update(doc(db, 'users', u.id), {groupId: g.id}));
      pool = pool.filter(x => x !== u);
    };
    // 1. fill existing groups that still have space and share the slot
    for (const g of gs) for (const u of [...pool])
      if (g.members.length < MAX_SIZE && slotsOf(u).includes(g.slot)) { put(g, u); touched.add(g); }
    touched.forEach(g => ops.push(b => b.update(doc(db, 'groups', g.id), {members: g.members, memberIds: g.memberIds})));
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
