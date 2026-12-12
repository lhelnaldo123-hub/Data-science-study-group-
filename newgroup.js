// Admin: see everyone who has no group (with their free times and preferences) and create a new group from the ones you tick.
import {collection, doc, writeBatch, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
const key = p => String(p || '').replace(/\D/g, '').slice(-9);
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const TIMES = ['Morning', 'Afternoon', 'Evening', 'Late night'];
const SLOTS = DAYS.flatMap(d => TIMES.map(t => d + ' ' + t));
const slotsOf = u => (u.days || []).flatMap(d => (u.times || []).map(t => d + ' ' + t));
let ctx = null, waiting = [];

const nextNum = gs => gs.reduce((n, g) => { const m = /^Group (\d+)$/.exec(String(g.name || '').trim()); return Math.max(n, m ? +m[1] : 0); }, 0) + 1;
const ticked = () => [...document.querySelectorAll('#wlist input[data-id]:checked')].map(i => waiting.find(w => w.id === i.dataset.id)).filter(Boolean);

function note() {
  const t = ticked(), el = $('ngnote');
  $('ngcount').textContent = t.length ? `${t.length} ticked` : 'Nobody ticked yet';
  if (!t.length) { el.textContent = ''; return; }
  // suggest the slot that most of the ticked people share
  const c = {}; t.forEach(w => slotsOf(w.u).forEach(s => c[s] = (c[s] || 0) + 1));
  const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  if (best && !$('ngslot').dataset.touched) $('ngslot').value = best[0];
  const here = c[$('ngslot').value] || 0;
  el.textContent = `${here} of ${t.length} ticked people are free at "${$('ngslot').value}".` + (best && best[0] !== $('ngslot').value ? ` Most shared: ${best[0]} (${best[1]}).` : '');
}

export function paintWaiting(c) {
  ctx = c;
  if (!$('wlist')) return;
  const {U, Gs, esc} = c;
  const inGroup = u => u.groupId && Gs.some(g => g.id === u.groupId);
  const real = new Set(Object.values(U).filter(u => u && typeof u === 'object' && !u.imported && u.phone).map(u => key(u.phone)));
  waiting = Object.entries(U)
    .filter(([, u]) => u && typeof u === 'object' && u.name && !inGroup(u) && !(u.imported && real.has(key(u.phone))))
    .map(([id, u]) => ({id, u}))
    .sort((a, b) => String(a.u.name).localeCompare(String(b.u.name)));
  $('wcount').textContent = waiting.length ? `${waiting.length} people are waiting for a group.` : 'Nobody is waiting. Everyone has a group.';
  const short = a => (a || []).map(x => x.slice(0, 3)).join(', ') || 'none given';
  $('wlist').innerHTML = waiting.map(({id, u}) => `<label class="card wp"><input type="checkbox" data-id="${esc(id)}"><span><b>${esc(u.name)}</b>${u.imported ? '<span class="tag">form</span>' : ''}<br>
    <small class="hint">${esc(u.phone || 'no number')} · ${esc(u.level || 'level not given')} · Would lead: ${esc(u.canLead || 'not given')}</small><br>
    <small>Days: ${esc(short(u.days))}<br>Times: ${esc((u.times || []).join(', ') || 'none given')}</small></span></label>`).join('');
  $('ngslot').innerHTML = SLOTS.map(s => `<option>${esc(s)}</option>`).join('');
  $('ngslot').dataset.touched = '';
  $('ngname').placeholder = 'Group ' + nextNum(Gs);
  $('ngbox').hidden = !waiting.length;
  note();
}

if ($('wlist')) {
  $('wlist').addEventListener('change', note);
  $('ngslot').addEventListener('change', () => { $('ngslot').dataset.touched = '1'; note(); });
  $('nggo').onclick = async () => {
    if (!ctx) return;
    const {db, say, Gs, MAX_SIZE, MIN_SIZE} = ctx, t = ticked();
    if (!t.length) return say('Tick at least one person first.', 1);
    const name = ($('ngname').value.trim() || 'Group ' + nextNum(Gs)).slice(0, 40), slot = $('ngslot').value;
    if (t.length < MIN_SIZE && !confirm(`Only ${t.length} people ticked (groups are usually ${MIN_SIZE} to ${MAX_SIZE}). Create "${name}" anyway?`)) return;
    if (t.length > MAX_SIZE && !confirm(`${t.length} people ticked, more than ${MAX_SIZE}. Create "${name}" anyway?`)) return;
    if (Gs.some(g => String(g.name).trim().toLowerCase() === name.toLowerCase()) && !confirm(`A group called "${name}" already exists. Use the same name?`)) return;
    $('nggo').disabled = true;
    try {
      const ref = doc(collection(db, 'groups')), ids = t.map(w => w.id), lead = t.find(w => w.u.canLead === 'Yes') || t[0];
      const b = writeBatch(db);
      b.set(ref, {name, slot, members: t.map(w => ({uid: w.id, name: w.u.name || '', phone: w.u.phone || ''})), memberIds: ids, leaderUid: lead.id, meetLink: '', createdAt: serverTimestamp()});
      t.forEach(w => b.set(doc(db, 'users', w.id), {groupId: ref.id}, {merge: true}));
      b.set(doc(db, 'open', ref.id), {slot, n: ids.length});
      await b.commit();
      $('ngname').value = '';
      say(`${name} created with ${t.length} people. Leader: ${lead.u.name}.`);
      await ctx.reload();
    } catch (e) { say(e.message, 1); } finally { $('nggo').disabled = false; }
  };
}
