// Admin tools: move any person (including people with no group) into any group, and merge two groups.
import {doc, collection, getDocs, writeBatch} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
const key = p => String(p || '').replace(/\D/g, '').slice(-9);
let ctx = null;

export function paintMoveTools(c) {
  ctx = c;
  if (!$('mvwho')) return;
  const {U, Gs, esc, MAX_SIZE} = c;
  const inGroup = u => u.groupId && Gs.some(g => g.id === u.groupId);
  const real = new Set(Object.values(U).filter(u => u && typeof u === 'object' && !u.imported && u.phone).map(u => key(u.phone)));
  const people = Object.entries(U)
    .filter(([, u]) => u && typeof u === 'object' && u.name && !(u.imported && real.has(key(u.phone))))
    .map(([id, u]) => ({id, u}))
    .sort((a, b) => (!!inGroup(a.u) - !!inGroup(b.u)) || String(a.u.name).localeCompare(String(b.u.name)));
  const gname = id => { const g = Gs.find(x => x.id === id); return g ? g.name : ''; };
  const groups = [...Gs].sort((a, b) => (parseInt(String(a.name).replace(/\D/g, '')) || 0) - (parseInt(String(b.name).replace(/\D/g, '')) || 0));
  const gopts = groups.map(g => `<option value="${esc(g.id)}">${esc(g.name)} · ${esc(g.slot)} · ${g.members.length}/${MAX_SIZE}</option>`).join('');
  $('mvwho').innerHTML = people.map(p => `<option value="${esc(p.id)}">${esc(p.u.name)} · ${inGroup(p.u) ? esc(gname(p.u.groupId)) : 'no group'}</option>`).join('');
  $('mvto').innerHTML = gopts; $('mgfrom').innerHTML = gopts; $('mgto').innerHTML = gopts;
}

async function fresh() {
  const [us, gs] = await Promise.all([getDocs(collection(ctx.db, 'users')), getDocs(collection(ctx.db, 'groups'))]);
  return {users: Object.fromEntries(us.docs.map(d => [d.id, d.data()])), groups: Object.fromEntries(gs.docs.map(d => [d.id, {id: d.id, ...d.data()}]))};
}
const openDoc = (b, db, g) => b.set(doc(db, 'open', g.id), {slot: g.slot, n: g.memberIds.length});

// take a person out of the group they are in (in memory + in the batch)
function leave(b, db, groups, uid, u) {
  const g = u.groupId && groups[u.groupId]; if (!g) return;
  g.members = g.members.filter(m => m.uid !== uid); g.memberIds = g.memberIds.filter(x => x !== uid);
  if (g.leaderUid === uid) g.leaderUid = g.memberIds[0] || null;
  b.update(doc(db, 'groups', g.id), {members: g.members, memberIds: g.memberIds, leaderUid: g.leaderUid});
  openDoc(b, db, g);
}
function join(b, db, g, uid, u) {
  if (g.memberIds.includes(uid)) return;
  g.members = [...g.members, {uid, name: u.name || '', phone: u.phone || ''}]; g.memberIds = [...g.memberIds, uid];
  if (!g.leaderUid || !g.memberIds.includes(g.leaderUid)) g.leaderUid = uid;
  b.update(doc(db, 'groups', g.id), {members: g.members, memberIds: g.memberIds, leaderUid: g.leaderUid});
  openDoc(b, db, g);
  b.set(doc(db, 'users', uid), {groupId: g.id}, {merge: true});
}

if ($('mvgo')) $('mvgo').onclick = async () => {
  if (!ctx) return;
  const {db, say, MAX_SIZE} = ctx, uid = $('mvwho').value, to = $('mvto').value;
  if (!uid || !to) return say('Choose a person and a group.', 1);
  $('mvgo').disabled = true;
  try {
    const {users, groups} = await fresh(), u = users[uid], tg = groups[to];
    if (!u || !tg) return say('Could not find them. Reload the page and try again.', 1);
    if (u.groupId === to) return say(`${u.name} is already in ${tg.name}.`, 1);
    if (tg.memberIds.length >= MAX_SIZE && !confirm(`${tg.name} already has ${tg.memberIds.length} people. Add ${u.name} anyway?`)) return;
    const b = writeBatch(db);
    leave(b, db, groups, uid, u); join(b, db, tg, uid, u);
    await b.commit();
    say(`${u.name} is now in ${tg.name}.`); await ctx.reload();
  } catch (e) { say(e.message, 1); } finally { $('mvgo').disabled = false; }
};

if ($('mggo')) $('mggo').onclick = async () => {
  if (!ctx) return;
  const {db, say, MAX_SIZE} = ctx, from = $('mgfrom').value, to = $('mgto').value;
  if (!from || !to) return say('Choose both groups.', 1);
  if (from === to) return say('Choose two different groups.', 1);
  $('mggo').disabled = true;
  try {
    const {groups} = await fresh(), f = groups[from], t = groups[to];
    if (!f || !t) return say('Could not find the groups. Reload the page and try again.', 1);
    const extra = f.members.filter(m => !t.memberIds.includes(m.uid));
    if (t.memberIds.length + extra.length > MAX_SIZE && !confirm(`${t.name} would have ${t.memberIds.length + extra.length} people. Merge anyway?`)) return;
    if (!confirm(`Move everyone from ${f.name} into ${t.name} and delete ${f.name}? Its old chat messages will no longer be visible.`)) return;
    const b = writeBatch(db);
    t.members = [...t.members, ...extra]; t.memberIds = [...t.memberIds, ...extra.map(m => m.uid)];
    if (!t.leaderUid || !t.memberIds.includes(t.leaderUid)) t.leaderUid = t.memberIds[0] || null;
    b.update(doc(db, 'groups', t.id), {members: t.members, memberIds: t.memberIds, leaderUid: t.leaderUid});
    openDoc(b, db, t);
    extra.forEach(m => b.set(doc(db, 'users', m.uid), {groupId: t.id}, {merge: true}));
    b.delete(doc(db, 'groups', f.id)); b.delete(doc(db, 'open', f.id));
    await b.commit();
    say(`${f.name} merged into ${t.name}.`); await ctx.reload();
  } catch (e) { say(e.message, 1); } finally { $('mggo').disabled = false; }
};
