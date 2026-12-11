// Per-group tools: timetable, progress tracker, quizzes, shared notes and links.
import {collection, addDoc, setDoc, updateDoc, deleteDoc, doc, query, orderBy, limit, onSnapshot, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const LETTERS = ['A', 'B', 'C', 'D'];
let K = null, subs = [], qsubs = {};
const PTS = {att: 5, quiz: 2, note: 1};   // points: attending a meeting, a correct quiz answer, sharing a note or link

export function stopGroupKit() {
  subs.forEach(f => f()); subs = [];
  Object.values(qsubs).forEach(f => f()); qsubs = {}; K = null;
  ['tt', 'prg', 'qz', 'lb', 'nts'].forEach(i => { if ($(i)) $(i).innerHTML = ''; });
}

export function showGroupKit(ctx) {
  stopGroupKit(); if (!$('tt') || !$('nts')) return;
  K = {...ctx, plan: [], topics: [], quizzes: [], ans: {}, notes: [], att: [], meet: null, lbp: 'week'};
  const {db, gid, canEdit} = ctx;
  $('tt').innerHTML = '<div id="ttlist"></div>' + (canEdit ? `<div class="row"><select id="ttday">${DAYS.map(d => `<option>${d}</option>`).join('')}</select><input id="tttime" type="time"></div>
    <input id="tttopic" maxlength="100" autocomplete="off" placeholder="Topic (optional)"><button type="button" id="ttadd" class="wide">Add to timetable</button>` : '');
  if ($('prg')) $('prg').innerHTML = '<div id="prglist"></div>' + (canEdit ? '<input id="prgtitle" maxlength="100" autocomplete="off" placeholder="Topic to cover, e.g. Python basics"><button type="button" id="prgadd" class="wide">Add topic</button>' : '');
  if ($('qz')) $('qz').innerHTML = '<div id="qzlist"></div>' + (canEdit ? `<details><summary>Post a quiz question</summary>
    <input id="qzq" maxlength="200" autocomplete="off" placeholder="Question">
    ${LETTERS.map(l => `<input id="qzo${l}" maxlength="100" autocomplete="off" placeholder="Option ${l}${l > 'B' ? ' (optional)' : ''}">`).join('')}
    <label>Correct answer<select id="qzc">${LETTERS.map(l => `<option>${l}</option>`).join('')}</select></label>
    <button type="button" id="qzadd" class="wide">Post quiz</button></details>` : '');
  if ($('lb')) $('lb').innerHTML = '<div id="lbtabs" class="row"><button type="button" data-lb="week">This week</button><button type="button" data-lb="all" class="alt">All time</button></div><div id="lblist"></div><div id="attbox"></div>';
  $('nts').innerHTML = `<input id="ntt" maxlength="80" autocomplete="off" placeholder="Title (optional)"><textarea id="ntx" maxlength="1000" rows="3" placeholder="Write a note or paste a link"></textarea>
    <button type="button" id="ntadd" class="wide">Add</button><div id="ntlist"></div>`;
  const base = ['groups', gid];
  subs.push(onSnapshot(collection(db, ...base, 'att'), s => { K.att = s.docs.map(d => d.data()); paintLb(); }, () => {}));
  subs.push(onSnapshot(doc(db, ...base, 'meet', 'next'), s => { K.meet = s.exists() ? s.data() : null; paintLb(); }, () => {}));
  subs.push(onSnapshot(collection(db, ...base, 'plan'), s => { K.plan = s.docs.map(d => ({id: d.id, ...d.data()})); paintPlan(); }, () => paintPlan()));
  subs.push(onSnapshot(collection(db, ...base, 'topics'), s => { K.topics = s.docs.map(d => ({id: d.id, ...d.data()})); paintTopics(); }, () => paintTopics()));
  subs.push(onSnapshot(query(collection(db, ...base, 'quizzes'), orderBy('at', 'desc'), limit(10)), s => {
    K.quizzes = s.docs.map(d => ({id: d.id, ...d.data()}));
    const ids = new Set(K.quizzes.map(q => q.id));
    Object.keys(qsubs).forEach(id => { if (!ids.has(id)) { qsubs[id](); delete qsubs[id]; delete K.ans[id]; } });
    K.quizzes.forEach(q => { if (!qsubs[q.id]) qsubs[q.id] = onSnapshot(collection(db, ...base, 'quizzes', q.id, 'answers'), a => { K.ans[q.id] = Object.fromEntries(a.docs.map(x => [x.id, x.data()])); paintQuizzes(); paintLb(); }, () => {}); });
    paintQuizzes();
  }, () => paintQuizzes()));
  subs.push(onSnapshot(query(collection(db, ...base, 'notes'), orderBy('createdAt', 'desc'), limit(50)),
    s => { K.notes = s.docs.map(d => ({id: d.id, ...d.data({serverTimestamps: 'estimate'})})); paintNotes(); paintLb(); }, () => paintNotes()));
  paintPlan(); paintTopics(); paintQuizzes(); paintNotes(); paintLb();
}

// ---- timetable ----
function paintPlan() {
  const el = $('ttlist'); if (!el || !K) return;
  const {esc, canEdit} = K;
  const list = [...K.plan].sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || String(a.time).localeCompare(String(b.time)));
  el.innerHTML = list.length ? list.map(p => `<div class="card row"><span class="grow"><b>${esc(p.day)} ${esc(p.time || '')}</b>${p.topic ? `<br>${esc(p.topic)}` : ''}</span>${canEdit ? `<button class="alt" data-delplan="${esc(p.id)}">Delete</button>` : ''}</div>`).join('')
    : `<p class="hint">No weekly timetable yet.${canEdit ? '' : ' Your leader can add one.'}</p>`;
}

// ---- progress tracker ----
function paintTopics() {
  const el = $('prglist'); if (!el || !K) return;
  const {esc, canEdit} = K, list = [...K.topics].sort((a, b) => (a.at || 0) - (b.at || 0));
  if (!list.length) { el.innerHTML = `<p class="hint">No topics yet.${canEdit ? '' : ' Your leader can list what the group will cover.'}</p>`; return; }
  const done = list.filter(t => t.done).length, pct = Math.round(done / list.length * 100);
  el.innerHTML = `<p class="hint">${done} of ${list.length} topics done (${pct}%)</p><div class="pbar"><i style="width:${pct}%"></i></div>` +
    list.map(t => `<div class="card row"><label class="grow"><input type="checkbox" data-topic="${esc(t.id)}" ${t.done ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> <span class="${t.done ? 'tdone' : ''}">${esc(t.title)}</span></label>${canEdit ? `<button class="alt" data-deltopic="${esc(t.id)}">Delete</button>` : ''}</div>`).join('');
}

// ---- quizzes ----
function paintQuizzes() {
  const el = $('qzlist'); if (!el || !K) return;
  const {esc, canEdit, me} = K;
  el.innerHTML = K.quizzes.length ? K.quizzes.map(q => {
    const A = K.ans[q.id] || {}, mine = A[me.uid], total = Object.keys(A).length, show = !!mine || canEdit;
    const count = i => Object.values(A).filter(a => a.pick === i).length;
    const right = Object.values(A).filter(a => a.pick === q.correct).length;
    const opts = (q.opts || []).map((o, i) => {
      const mark = !show ? '' : i === q.correct ? ' ✓' : mine && mine.pick === i ? ' ✗' : '';
      return `<button type="button" class="opt qo${show && i === q.correct ? ' ok' : ''}${mine && mine.pick === i && i !== q.correct ? ' bad' : ''}" data-qz="${esc(q.id)}" data-pick="${i}" ${mine ? 'disabled' : ''}>${LETTERS[i]}. ${esc(o)}${mark}${show ? `<span class="qn">${count(i)}</span>` : ''}</button>`;
    }).join('');
    return `<div class="card qz"><b>${esc(q.q)}</b>${opts}<p class="hint">${total} answered${show && total ? `, ${right} correct` : ''}${mine ? (mine.pick === q.correct ? ' · You got it right' : ' · Not this time') : ''}</p>${canEdit ? `<button class="alt" data-delqz="${esc(q.id)}">Delete quiz</button>` : ''}</div>`;
  }).join('') : '<p class="hint">No quizzes yet.</p>';
}

// ---- notes and links ----
const safeUrl = u => /^https?:\/\/\S+$/i.test(u) ? u : '';
function paintNotes() {
  const el = $('ntlist'); if (!el || !K) return;
  const {esc, canEdit, me} = K;
  el.innerHTML = K.notes.length ? K.notes.map(n => {
    const url = n.kind === 'link' ? safeUrl(n.text) : '';
    const body = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>` : `<span class="nbody">${esc(n.text || '')}</span>`;
    return `<div class="card nt"><b>${esc(n.title || (url ? 'Link' : 'Note'))}</b><br>${body}<small class="hint">${esc(n.name || '')}</small>${canEdit || n.by === me.uid ? `<button class="alt" data-delnote="${esc(n.id)}">Delete</button>` : ''}</div>`;
  }).join('') : '<p class="hint">Nothing shared yet. Add notes, past questions or useful links.</p>';
}

// ---- leaderboard + attendance ----
function scores(since) {
  const S = {};
  (K.members || []).forEach(m => { S[m.uid] = {name: m.name || 'Member', att: 0, quiz: 0, note: 0}; });
  K.att.forEach(a => { if (S[a.uid] && (a.at || 0) >= since) S[a.uid].att++; });
  K.quizzes.forEach(q => Object.entries(K.ans[q.id] || {}).forEach(([uid, a]) => { if (S[uid] && a.pick === q.correct && (a.at || 0) >= since) S[uid].quiz++; }));
  K.notes.forEach(n => { const t = n.createdAt && n.createdAt.toMillis ? n.createdAt.toMillis() : 0; if (S[n.by] && t >= since) S[n.by].note++; });
  return Object.entries(S).map(([uid, s]) => ({uid, ...s, pts: s.att * PTS.att + s.quiz * PTS.quiz + s.note * PTS.note}))
    .sort((a, b) => b.pts - a.pts || String(a.name).localeCompare(String(b.name)));
}
function paintLb() {
  const el = $('lblist'); if (!el || !K) return;
  const {esc, me} = K, week = K.lbp === 'week';
  document.querySelectorAll('[data-lb]').forEach(b => b.classList.toggle('alt', b.dataset.lb !== K.lbp));
  const list = scores(week ? Date.now() - 7 * 864e5 : 0), medal = ['🥇', '🥈', '🥉'];
  el.innerHTML = `<p class="hint">Points: ${PTS.att} for attending a meeting, ${PTS.quiz} per correct quiz answer, ${PTS.note} per note or link shared.</p>` +
    list.map((s, i) => `<div class="card row${s.uid === me.uid ? ' me' : ''}"><span class="rk">${s.pts > 0 && i < 3 ? medal[i] : i + 1}</span><span class="grow"><b>${esc(s.name)}${s.uid === me.uid ? ' (you)' : ''}</b><br><small class="hint">${s.att} meetings · ${s.quiz} quiz · ${s.note} shared</small></span><b>${s.pts}</b></div>`).join('');
  // the leader marks who came, once the meeting has started
  const box = $('attbox'); if (!box) return;
  const m = K.meet;
  if (!K.canEdit || !m || !m.at || m.at > Date.now()) { box.innerHTML = ''; return; }
  const came = new Set(K.att.filter(a => a.at === m.at).map(a => a.uid));
  box.innerHTML = `<h4>Who came to the meeting on ${esc(new Date(m.at).toLocaleString([], {weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}))}?</h4><p class="hint">Tick everyone who attended. Do this before you set the next meeting.</p>` +
    (K.members || []).map(x => `<label class="chip"><input type="checkbox" data-att="${esc(x.uid)}" ${came.has(x.uid) ? 'checked' : ''}> ${esc(x.name || 'Member')}</label>`).join('');
}
document.addEventListener('change', async e => {
  const c = e.target.closest && e.target.closest('[data-att]'); if (!c || !K || !K.canEdit || !K.meet) return;
  const ref = doc(K.db, 'groups', K.gid, 'att', K.meet.at + '_' + c.dataset.att);
  try {
    if (c.checked) { const m = (K.members || []).find(x => x.uid === c.dataset.att); await setDoc(ref, {uid: c.dataset.att, name: m ? m.name : '', at: K.meet.at}); }
    else await deleteDoc(ref);
  } catch (err) { K.say(err.message, 1); }
});

document.addEventListener('change', async e => {
  const c = e.target.closest && e.target.closest('[data-topic]'); if (!c || !K || !K.canEdit) return;
  try { await updateDoc(doc(K.db, 'groups', K.gid, 'topics', c.dataset.topic), {done: c.checked, doneAt: c.checked ? Date.now() : 0}); }
  catch (err) { K.say(err.message, 1); }
});

document.addEventListener('click', async e => {
  if (!K) return;
  const {db, gid, me, say, name} = K, sub = (...p) => [db, 'groups', gid, ...p];
  try {
    const lbb = e.target.closest('[data-lb]');
    if (lbb) { K.lbp = lbb.dataset.lb; paintLb(); return; }
    if (e.target.closest('#ttadd')) {
      const t = $('tttime').value; if (!t) return say('Choose the time first.', 1);
      await addDoc(collection(...sub('plan')), {day: $('ttday').value, time: t, topic: $('tttopic').value.trim().slice(0, 100), by: me.uid});
      $('tttopic').value = ''; return;
    }
    const dp = e.target.closest('[data-delplan]');
    if (dp) { await deleteDoc(doc(...sub('plan', dp.dataset.delplan))); return; }
    if (e.target.closest('#prgadd')) {
      const t = $('prgtitle').value.trim(); if (!t) return say('Write the topic first.', 1);
      await addDoc(collection(...sub('topics')), {title: t.slice(0, 100), done: false, doneAt: 0, at: Date.now(), by: me.uid}); $('prgtitle').value = ''; return;
    }
    const dt = e.target.closest('[data-deltopic]');
    if (dt) { await deleteDoc(doc(...sub('topics', dt.dataset.deltopic))); return; }
    if (e.target.closest('#qzadd')) {
      const q = $('qzq').value.trim(), opts = LETTERS.map(l => $('qzo' + l).value.trim()), correct = LETTERS.indexOf($('qzc').value);
      if (!q) return say('Write the question first.', 1);
      const used = []; for (const o of opts) { if (!o) break; used.push(o); }   // options must be filled in order
      if (used.length < 2) return say('Give at least options A and B, filled in order.', 1);
      if (correct >= used.length) return say('The correct answer must be one of the options you filled in.', 1);
      await addDoc(collection(...sub('quizzes')), {q: q.slice(0, 200), opts: used, correct, at: Date.now(), by: me.uid});
      ['qzq', ...LETTERS.map(l => 'qzo' + l)].forEach(i => $(i).value = ''); say('Quiz posted.'); return;
    }
    const qb = e.target.closest('[data-qz]');
    if (qb) { await setDoc(doc(...sub('quizzes', qb.dataset.qz, 'answers', me.uid)), {pick: +qb.dataset.pick, name: name || '', at: Date.now()}); return; }
    const dq = e.target.closest('[data-delqz]');
    if (dq) { await deleteDoc(doc(...sub('quizzes', dq.dataset.delqz))); return; }
    if (e.target.closest('#ntadd')) {
      const text = $('ntx').value.trim(); if (!text) return say('Write a note or paste a link first.', 1);
      await addDoc(collection(...sub('notes')), {kind: safeUrl(text) ? 'link' : 'note', title: $('ntt').value.trim().slice(0, 80), text: text.slice(0, 1000), by: me.uid, name: name || '', createdAt: serverTimestamp()});
      $('ntt').value = ''; $('ntx').value = ''; return;
    }
    const dn = e.target.closest('[data-delnote]');
    if (dn) await deleteDoc(doc(...sub('notes', dn.dataset.delnote)));
  } catch (err) { say(err.message, 1); }
});
