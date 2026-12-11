// Admin dashboard: people and group health at a glance.
import {collection, getDocs, query, orderBy, limit} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
const key = p => String(p || '').replace(/\D/g, '').slice(-9);
const cache = {};   // group id -> {t, last}  (remembered for 5 minutes so the dashboard stays cheap)
let run = 0;

const ago = ms => {
  if (!ms) return 'no messages yet';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 2) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24); return `${d} day${d === 1 ? '' : 's'} ago`;
};

export async function paintDashboard({db, U, Gs, esc, MAX_SIZE, MIN_SIZE}) {
  const el = $('dash'); if (!el) return;
  const me = ++run;
  const users = Object.values(U).filter(u => u && typeof u === 'object');
  const real = users.filter(u => !u.imported);
  const realKeys = new Set(real.filter(u => u.phone).map(u => key(u.phone)));
  const imported = users.filter(u => u.imported && !realKeys.has(key(u.phone)));
  const inGroup = u => u.groupId && Gs.some(g => g.id === u.groupId);
  const waiting = [...real, ...imported].filter(u => u.name && !inGroup(u));
  let firstPass = '…';
  try { firstPass = (await getDocs(collection(db, 'logins'))).size; } catch (e) { firstPass = '?'; }
  const card = (n, l) => `<div class="dc"><b>${n}</b><span>${l}</span></div>`;
  const top = `<div class="dgrid">${card(real.length, 'accounts')}${card(imported.length, 'imported, no login yet')}${card(firstPass, 'still on first password')}${card(waiting.length, 'waiting for a group')}${card(Gs.length, 'groups')}</div>`;
  el.innerHTML = top + '<p class="hint">Checking recent chat activity…</p>';

  const now = Date.now(), rows = [];
  for (const g of Gs) {
    let c = cache[g.id];
    if (!c || now - c.t > 3e5) {
      let last = 0;
      try {
        const s = await getDocs(query(collection(db, 'groups', g.id, 'messages'), orderBy('createdAt', 'desc'), limit(1)));
        const d = s.docs[0] && s.docs[0].data(); last = d && d.createdAt && d.createdAt.toMillis ? d.createdAt.toMillis() : 0;
      } catch (e) { last = -1; }
      c = cache[g.id] = {t: now, last};
    }
    rows.push({g, last: c.last});
    if (me !== run) return;   // a newer refresh started
  }
  const quiet = r => r.last >= 0 && (!r.last || now - r.last > 7 * 864e5);
  rows.sort((a, b) => (quiet(b) - quiet(a)) || (a.last - b.last));
  const nQuiet = rows.filter(quiet).length;
  el.innerHTML = top + `<h3>Group activity</h3><p class="hint">${nQuiet ? `${nQuiet} of ${rows.length} groups had no messages in the last 7 days.` : 'Every group had messages in the last 7 days.'}</p>` +
    rows.map(({g, last}) => {
      const n = g.members.length, tags = [quiet({last}) ? '<span class="tag warn">Quiet</span>' : '', n < MIN_SIZE ? '<span class="tag warn">Small</span>' : '', n >= MAX_SIZE ? '<span class="tag">Full</span>' : ''].join('');
      return `<div class="card"><b>${esc(g.name)}</b> ${tags}<br><small class="hint">${esc(g.slot)} · ${n}/${MAX_SIZE} people · last message: ${last < 0 ? 'unknown' : ago(last)}</small></div>`;
    }).join('') +
    (waiting.length ? `<h3>Waiting for a group (${waiting.length})</h3><p class="hint">${waiting.map(u => esc(u.name)).join(', ')}</p>` : '');
}
