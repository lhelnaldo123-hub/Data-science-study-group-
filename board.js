// The group board: a full-screen page for quizzes, notices and the timetable.
//  - Anyone in the group can open it, take quizzes, see results, share a result, and print.
//  - The leader (and anyone the leader allows) can create quizzes and notices. A quiz can be pasted from an AI.
//  - Items are posted in the group chat as tappable cards (a normal text message that ends with a small code), so they can be pinned.
import {collection, doc, addDoc, setDoc, getDoc, deleteDoc, onSnapshot, query, orderBy, limit, serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {parseQuiz, AI_PROMPT} from './quizparse.js';

const $ = id => document.getElementById(id);
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const L = 'ABCDEF';
const TOKEN = /\n?⟦([qnt])(?::([A-Za-z0-9]{10,40}))?⟧\s*$/;   // ⟦q:ID⟧ quiz, ⟦n:ID⟧ notice, ⟦t⟧ timetable

// ---------- chat cards (used by app.js and chatlist.js) ----------
export const cardText = t => { const s = String(t == null ? '' : t); return TOKEN.test(s) ? s.replace(TOKEN, '').split('\n')[0] : s; };
export function cardHtml(text, esc) {
  const s = String(text || ''), m = TOKEN.exec(s); if (!m || (m[1] !== 't' && !m[2])) return '';
  const lines = s.slice(0, m.index).split('\n').map(x => x.trim()).filter(Boolean);
  return `<p class="bcard" role="button" tabindex="0" data-bk="${m[1]}" data-bid="${esc(m[2] || '')}"><span class="bct">${esc(lines[0] || 'Open')}</span> ${lines.slice(1).map(l => `<span class="bcs">${esc(l)}</span> `).join('')}<span class="bco">Tap to open</span></p>`;
}

// ---------- state ----------
let B = null, built = false;
export function stopBoard() {
  if (B) { B.subs.forEach(f => f()); unsubPage(); }
  B = null; if ($('bpage')) $('bpage').hidden = true;
}
export function startBoard(ctx) {
  stopBoard();
  B = {...ctx, subs: [], psubs: [], rsub: null, items: [], loaded: false, extra: {}, plan: [], creators: [], results: {}, err: false, open: false,
    view: {v: 'list'}, tab: 'quiz', draft: null, paste: '', cur: null};
  B.subs.push(onSnapshot(doc(ctx.db, 'groups', ctx.gid, 'perm', 'creators'), s => { B.creators = s.exists() ? (s.data().uids || []) : []; if (B.open) render(); }, () => {}));
}
const canCreate = () => !!B && (B.canEdit || B.creators.includes(B.me.uid));
const canDel = it => !!B && !!it && (B.canEdit || it.by === B.me.uid);
const path = (...p) => [B.db, 'groups', B.gid, ...p];
const itemOf = id => B.items.find(x => x.id === id) || B.extra[id] || null;
const when = t => t ? new Date(t).toLocaleDateString([], {day: 'numeric', month: 'short'}) : '';
const icons = () => { try { window.lucide && lucide.createIcons(); } catch (e) {} };

function build() {
  if (built) return; built = true;
  const d = document.createElement('div');
  d.id = 'bpage'; d.hidden = true;
  d.innerHTML = '<header class="bar"><button type="button" id="bback" class="ic" aria-label="Back"><i data-lucide="arrow-left"></i></button><b id="btitle" class="grow"></b></header><div id="bbody" class="pad"></div>';
  const p = document.createElement('div'); p.id = 'bprint';
  document.body.append(d, p);
  $('bback').onclick = back;
  d.addEventListener('click', onClick); d.addEventListener('input', onInput); d.addEventListener('change', onChange);
}

// ---------- open / close / navigate ----------
function openBoard(view) {
  if (!B) return; build();
  if (!B.open) {
    B.open = true; B.err = false;
    B.psubs.push(onSnapshot(query(collection(...path('board')), orderBy('at', 'desc'), limit(60)), s => {
      B.items = s.docs.map(d => ({id: d.id, ...d.data()})); B.loaded = true; render();
    }, () => { B.err = true; B.loaded = true; render(); }));
    B.psubs.push(onSnapshot(collection(...path('plan')), s => { B.plan = s.docs.map(d => ({id: d.id, ...d.data()})); if (B.view.v === 'list' && B.tab === 'tt') render(); }, () => {}));
  }
  $('bpage').hidden = false; go(view || {v: 'list'});
}
function unsubPage() { B.psubs.forEach(f => f()); B.psubs = []; if (B.rsub) B.rsub(); B.rsub = null; B.open = false; }
function closeBoard() { if (!B) return; unsubPage(); $('bpage').hidden = true; }
function back() { if (!B) return; B.view.v === 'list' ? closeBoard() : go({v: 'list'}); }
function go(view) {
  if (B.rsub) { B.rsub(); B.rsub = null; } B.results = {};
  B.view = view; if (view.tab) B.tab = view.tab;
  if (view.v === 'quiz') {
    B.cur = {id: view.id, picks: [], practice: false, local: null, key: false};
    B.rsub = onSnapshot(collection(...path('board', view.id, 'results')), s => { B.results = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); render(); }, () => {});
  }
  if ((view.v === 'quiz' || view.v === 'notice') && !itemOf(view.id) && !B.extra.hasOwnProperty(view.id)) {
    getDoc(doc(...path('board', view.id))).then(s => { B.extra[view.id] = s.exists() ? {id: s.id, ...s.data()} : null; render(); }).catch(() => { B.extra[view.id] = null; render(); });
  }
  if (view.v === 'newquiz') { B.draft = {title: '', qs: [], post: true, pin: false}; B.paste = ''; }
  if (view.v === 'newnotice') B.draft = {title: '', body: '', post: true, pin: false};
  render(true);
}

// ---------- chat posting ----------
async function post(text, pinText) {
  const ref = await addDoc(collection(...path('messages')), {uid: B.me.uid, name: B.name || 'Me', text: text.slice(0, 1000), createdAt: serverTimestamp(), ...B.expiry('group')});
  if (pinText) await setDoc(doc(...path('pins', ref.id)), {mid: ref.id, name: B.name || '', text: pinText.slice(0, 120), by: B.me.uid, at: serverTimestamp()});
  return ref.id;
}

// ---------- render ----------
function render(top) {
  if (!B || !B.open) return;
  const body = $('bbody'), keep = body.scrollTop, v = B.view.v;
  const fn = {list: vList, quiz: vQuiz, newquiz: vNewQuiz, notice: vNotice, newnotice: vNewNotice, perms: vPerms}[v] || vList;
  const [title, html] = fn();
  $('btitle').textContent = title; body.innerHTML = html;
  body.scrollTop = top ? 0 : keep; icons();
}
const setupHint = () => B.err ? '<p class="hint bad">The board is not switched on yet. The admin must add the board rules once (see the setup note). Until then nothing can be saved or opened here.</p>' : '';

function vList() {
  const {esc} = B, tabs = [['quiz', 'Quizzes'], ['notice', 'Notices'], ['tt', 'Timetable']];
  let h = `<div class="btabs">${tabs.map(([k, t]) => `<button type="button" class="${B.tab === k ? '' : 'alt'}" data-btab="${k}">${t}</button>`).join('')}</div>` + setupHint();
  if (B.tab === 'tt') return ['Timetable', h + ttHtml()];
  const kind = B.tab, items = B.items.filter(x => x.kind === kind);
  if (canCreate()) h += `<button type="button" class="wide" data-bnew="${kind}"><i data-lucide="plus"></i>${kind === 'quiz' ? 'New quiz' : 'New notice'}</button>`;
  h += items.length ? items.map(x => `<button type="button" class="bitem" data-bopen="${esc(x.id)}" data-bkind="${esc(x.kind)}"><b>${esc(x.title)}</b><small>${x.kind === 'quiz' ? (x.qs || []).length + ' questions · ' : ''}${esc(x.name || '')} · ${esc(when(x.at))}</small></button>`).join('')
    : `<p class="hint">${B.loaded ? (kind === 'quiz' ? 'No quizzes yet.' : 'No notices yet.') : 'Loading...'}${canCreate() ? '' : ' Your leader can add some.'}</p>`;
  if (B.canEdit) h += '<button type="button" class="alt wide" data-bperms><i data-lucide="user-check"></i>Who can create quizzes and notices</button>';
  return ['Quizzes and notices', h];
}

function ttSorted() { return [...B.plan].sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || String(a.time).localeCompare(String(b.time))); }
function ttHtml() {
  const {esc} = B, list = ttSorted();
  let h = '';
  if (!list.length) h += `<p class="hint">No timetable yet.${B.canEdit ? '' : ' Your leader can add one.'}</p>`;
  DAYS.forEach(d => {
    const r = list.filter(p => p.day === d); if (!r.length) return;
    h += `<div class="card"><b>${d}</b>${r.map(p => `<div class="row"><span class="grow">${esc(p.time || '')}${p.topic ? ' · ' + esc(p.topic) : ''}</span>${B.canEdit ? `<button type="button" class="alt" data-bdelplan="${esc(p.id)}" aria-label="Delete">✕</button>` : ''}</div>`).join('')}</div>`;
  });
  if (B.canEdit) h += `<div class="card"><b>Add a slot</b><div class="row"><select id="bttday">${DAYS.map(d => `<option>${d}</option>`).join('')}</select><input id="btttime" type="time"></div><input id="bttopic" maxlength="100" autocomplete="off" placeholder="Topic (optional)"><button type="button" class="wide" data-bttadd>Add to timetable</button></div>`;
  if (list.length) h += '<div class="row"><button type="button" class="alt grow" data-bttshare><i data-lucide="send"></i>Share in chat</button><button type="button" class="alt grow" data-bprint="t"><i data-lucide="printer"></i>Print</button></div>';
  return h;
}

// ----- quiz view -----
const scoreOf = (qs, picks) => qs.reduce((n, q, i) => n + (picks[i] === q.c ? 1 : 0), 0);
function vQuiz() {
  const {esc} = B, it = itemOf(B.view.id);
  if (!it) return ['Quiz', `<p class="hint">${B.loaded && B.extra.hasOwnProperty(B.view.id) ? 'This quiz was deleted or is not available.' : 'Loading...'}</p>${setupHint()}`];
  const qs = it.qs || [], mine = B.results[B.me.uid], c = B.cur;
  const res = c.local || (mine && !c.practice ? mine : null);
  let h = `<p class="hint">${qs.length} questions · by ${esc(it.name || '')} · ${esc(when(it.at))}</p>`;
  if (c.key) {
    h += '<p class="hint">Answer key (only you can see this)</p>' + review(qs, null);
    h += '<button type="button" class="alt wide" data-bkeyoff>Close answer key</button>';
  } else if (res) {
    const sc = res.score != null ? res.score : scoreOf(qs, res.picks || []), n = qs.length, pc = n ? Math.round(sc / n * 100) : 0;
    h += `<div class="card bscore"><div class="bbig">${sc}/${n}</div><div>${pc}%${c.local && c.local.practice ? ' · practice (not saved)' : ''}</div><p class="hint">${pc >= 80 ? 'Excellent work! 🎉' : pc >= 50 ? 'Good effort. Check what you missed below.' : 'Keep going. Read the answers below and try again.'}</p></div>`;
    h += `<div class="row"><button type="button" class="grow" data-bshare><i data-lucide="send"></i>Share result</button><button type="button" class="alt grow" data-bprint="q"><i data-lucide="printer"></i>Print</button></div><button type="button" class="alt wide" data-bagain><i data-lucide="rotate-ccw"></i>Practice again</button>`;
    h += '<h3>Review</h3>' + review(qs, res.picks || []);
  } else {
    const done = c.picks.filter(x => x != null).length;
    h += `<p class="hint">${c.practice ? 'Practice round: your score will not be saved.' : 'Pick one answer for every question, then submit.'}</p>`;
    h += qs.map((q, i) => `<div class="card bq"><b>${i + 1}. ${esc(q.q)}</b>${q.o.map((o, j) => `<button type="button" class="bopt${c.picks[i] === j ? ' on' : ''}" data-bpick="${i}:${j}"><span>${L[j]}</span>${esc(o)}</button>`).join('')}</div>`).join('');
    h += `<button type="button" class="wide" data-bsubmit ${done < qs.length ? 'disabled' : ''}>Submit (${done}/${qs.length} answered)</button>`;
  }
  const rs = Object.values(B.results).sort((a, b) => b.score - a.score || a.at - b.at);
  if (rs.length) h += '<h3>Group results</h3>' + rs.map((r, i) => `<div class="card row${r.name && r === mine ? ' me' : ''}"><span class="rk">${i + 1}</span><span class="grow">${esc(r.name || 'Member')}</span><b>${r.score}/${r.total}</b></div>`).join('');
  if (!c.key && (B.canEdit || it.by === B.me.uid)) h += '<button type="button" class="alt wide" data-bkeyon><i data-lucide="key-round"></i>Show answer key</button>';
  if (!c.key && !res) h += '<div class="row"><button type="button" class="alt grow" data-bprint="q"><i data-lucide="printer"></i>Print</button></div>';
  if (canDel(it)) h += '<button type="button" class="alt wide bad" data-bdelitem><i data-lucide="trash-2"></i>Delete this quiz</button>';
  return [it.title, h];
}
function review(qs, picks) {
  const {esc} = B;
  return qs.map((q, i) => `<div class="card bq"><b>${i + 1}. ${esc(q.q)}</b>${q.o.map((o, j) => {
    const right = j === q.c, mineBad = picks && picks[i] === j && !right;
    return `<div class="bopt ${right ? 'ok' : mineBad ? 'no' : ''}"><span>${L[j]}</span>${esc(o)}${right ? ' ✓' : mineBad ? ' ✗' : ''}</div>`;
  }).join('')}${q.e ? `<p class="hint">💡 ${esc(q.e)}</p>` : ''}</div>`).join('');
}

// ----- new quiz (paste from AI, or type it) -----
function vNewQuiz() {
  const {esc} = B, d = B.draft;
  let h = setupHint() + `<label>Quiz title<input id="bqtitle" maxlength="80" autocomplete="off" placeholder="e.g. Python basics, week 3" value="${esc(d.title)}"></label>`;
  h += `<div class="card"><b>Paste a quiz from AI</b><p class="hint">Ask any AI to write the quiz, copy its answer, and paste it here. It becomes a quiz for you to check.</p>
    <textarea id="bpaste" rows="6" maxlength="30000" placeholder="Paste the quiz here...">${esc(B.paste)}</textarea>
    <button type="button" class="wide" data-bbuild><i data-lucide="wand-sparkles"></i>Build quiz from this text</button>
    <details><summary>Need a prompt to give the AI?</summary><textarea id="bprompt" rows="9" readonly>${esc(AI_PROMPT)}</textarea><button type="button" class="alt wide" data-bcopyprompt><i data-lucide="copy"></i>Copy prompt</button></details></div>`;
  h += `<h3>Questions (${d.qs.length})</h3>`;
  h += d.qs.length ? d.qs.map((q, i) => `<div class="card bq${q.c < 0 || !String(q.o[q.c] || '').trim() ? ' need' : ''}" data-qi="${i}">
      <div class="row"><b class="grow">Question ${i + 1}</b><button type="button" class="alt" data-bdq="${i}">Remove</button></div>
      <textarea data-bq="${i}" rows="2" maxlength="300" placeholder="Question">${esc(q.q)}</textarea>
      ${q.o.map((o, j) => `<div class="row bo"><input type="radio" name="bc${i}" data-bc="${i}:${j}" ${q.c === j ? 'checked' : ''} aria-label="Correct answer"><input data-bo="${i}:${j}" maxlength="150" autocomplete="off" placeholder="Option ${L[j]}" value="${esc(o)}"><button type="button" class="alt" data-bdo="${i}:${j}" aria-label="Remove option">✕</button></div>`).join('')}
      <p class="hint">${q.c < 0 ? 'Tap the circle next to the correct answer.' : 'The circle marks the correct answer.'}</p>
      ${q.o.length < 6 ? `<button type="button" class="alt" data-bao="${i}">+ Option</button>` : ''}
      <input data-be="${i}" maxlength="300" autocomplete="off" placeholder="Why is it right? (optional)" value="${esc(q.e || '')}"></div>`).join('')
    : '<p class="hint">No questions yet. Paste a quiz above or add one by hand.</p>';
  h += '<button type="button" class="alt wide" data-baq><i data-lucide="plus"></i>Add a question by hand</button>';
  h += `<label class="chk"><input type="checkbox" id="bpost" ${d.post ? 'checked' : ''}> Post it in the group chat</label><label class="chk"><input type="checkbox" id="bpin" ${d.pin ? 'checked' : ''}> Pin it in the chat</label>
    <button type="button" class="wide" data-bcreate><i data-lucide="check"></i>Create quiz</button>`;
  return ['New quiz', h];
}
function checkDraft() {
  const d = B.draft;
  if (!d.qs.length) return {msg: 'Add at least one question.'};
  for (let i = 0; i < d.qs.length; i++) {
    const q = d.qs[i], o = q.o.map(x => x.trim());
    if (!q.q.trim()) return {i, msg: 'Question ' + (i + 1) + ' has no text.'};
    if (o.filter(Boolean).length < 2) return {i, msg: 'Question ' + (i + 1) + ' needs at least two options.'};
    if (q.c < 0 || !o[q.c]) return {i, msg: 'Pick the correct answer for question ' + (i + 1) + '.'};
  }
  return null;
}
async function createQuiz() {
  const d = B.draft, bad = checkDraft();
  if (bad) { B.say(bad.msg, 1); const el = bad.i != null && document.querySelector(`[data-qi="${bad.i}"]`); if (el) el.scrollIntoView({block: 'center', behavior: 'smooth'}); return; }
  const qs = d.qs.map(q => { const o = q.o.map(x => x.trim()), right = o[q.c]; const f = o.filter(Boolean); return {q: q.q.trim(), o: f, c: f.indexOf(right), ...(q.e && q.e.trim() ? {e: q.e.trim()} : {})}; });
  const title = (d.title.trim() || 'Quiz').slice(0, 80);
  const btn = document.querySelector('[data-bcreate]'); if (btn) btn.disabled = true;
  try {
    const ref = await addDoc(collection(...path('board')), {kind: 'quiz', title, qs, by: B.me.uid, name: B.name || '', at: Date.now()});
    if (d.post) {
      try { await post(`📝 New quiz: ${title}\n${qs.length} questions\n⟦q:${ref.id}⟧`, d.pin ? '📝 Quiz: ' + title : ''); }
      catch (e) { B.say('Quiz saved, but it could not be posted in the chat: ' + e.message, 1); }
    }
    B.say('Quiz created.'); B.tab = 'quiz'; go({v: 'quiz', id: ref.id});
  } catch (e) { B.say(e.message, 1); if (btn) btn.disabled = false; }
}

// ----- notices -----
const linkify = s => B.esc(s).replace(/(https?:\/\/[^\s<]*[^\s<.,;:!?)\]])/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
function vNotice() {
  const {esc} = B, it = itemOf(B.view.id);
  if (!it) return ['Notice', `<p class="hint">${B.loaded && B.extra.hasOwnProperty(B.view.id) ? 'This notice was deleted or is not available.' : 'Loading...'}</p>${setupHint()}`];
  let h = `<p class="hint">${esc(it.name || '')} · ${esc(when(it.at))}</p><div class="card nbody">${linkify(it.body || '')}</div>`;
  h += '<div class="row"><button type="button" class="alt grow" data-bshare><i data-lucide="send"></i>Share in chat</button><button type="button" class="alt grow" data-bprint="n"><i data-lucide="printer"></i>Print</button></div>';
  if (canDel(it)) h += '<button type="button" class="alt wide bad" data-bdelitem><i data-lucide="trash-2"></i>Delete this notice</button>';
  return [it.title, h];
}
function vNewNotice() {
  const {esc} = B, d = B.draft;
  return ['New notice', setupHint() + `<label>Title<input id="bntitle" maxlength="80" autocomplete="off" placeholder="e.g. No meeting this Friday" value="${esc(d.title)}"></label>
    <label>Notice<textarea id="bnbody" rows="8" maxlength="1500" placeholder="Write the notice...">${esc(d.body)}</textarea></label>
    <label class="chk"><input type="checkbox" id="bpost" ${d.post ? 'checked' : ''}> Post it in the group chat</label><label class="chk"><input type="checkbox" id="bpin" ${d.pin ? 'checked' : ''}> Pin it in the chat</label>
    <button type="button" class="wide" data-bcreate><i data-lucide="check"></i>Post notice</button>`];
}
async function createNotice() {
  const d = B.draft, title = d.title.trim().slice(0, 80), body = d.body.trim();
  if (!title) return B.say('Give the notice a title.', 1);
  if (!body) return B.say('Write the notice first.', 1);
  const btn = document.querySelector('[data-bcreate]'); if (btn) btn.disabled = true;
  try {
    const ref = await addDoc(collection(...path('board')), {kind: 'notice', title, body: body.slice(0, 1500), by: B.me.uid, name: B.name || '', at: Date.now()});
    if (d.post) {
      try { await post(`📢 Notice: ${title}\n${body.replace(/\s+/g, ' ').slice(0, 110)}${body.length > 110 ? '...' : ''}\n⟦n:${ref.id}⟧`, d.pin ? '📢 Notice: ' + title : ''); }
      catch (e) { B.say('Notice saved, but it could not be posted in the chat: ' + e.message, 1); }
    }
    B.say('Notice posted.'); B.tab = 'notice'; go({v: 'notice', id: ref.id});
  } catch (e) { B.say(e.message, 1); if (btn) btn.disabled = false; }
}

// ----- who can create -----
function vPerms() {
  const {esc} = B, others = (B.members || []).filter(m => m.uid !== B.me.uid && !String(m.uid).startsWith('imp_'));
  return ['Who can create', `<p class="hint">You and the admins can always create quizzes and notices. Tick the people you also allow.</p>` + (others.length
    ? others.map(m => `<label class="chip bperm"><input type="checkbox" data-bperm="${esc(m.uid)}" ${B.creators.includes(m.uid) ? 'checked' : ''}> ${esc(m.name || 'Member')}</label>`).join('') : '<p class="hint">No other members yet.</p>')];
}

// ---------- print ----------
function printIt(kind) {
  const {esc} = B; let h = '';
  const head = t => `<h1>${esc(t)}</h1><p class="pm">${esc(B.groupName || 'Study group')} · ${esc(new Date().toLocaleDateString([], {day: 'numeric', month: 'long', year: 'numeric'}))}</p>`;
  if (kind === 'q') {
    const it = itemOf(B.view.id); if (!it) return;
    const qs = it.qs || [], showKey = canDel(it) || !!B.results[B.me.uid];
    h = head(it.title) + '<p>Name: ______________________</p>' + qs.map((q, i) => `<div class="pq"><b>${i + 1}. ${esc(q.q)}</b>${q.o.map((o, j) => `<div>☐ ${L[j]}. ${esc(o)}</div>`).join('')}</div>`).join('');
    if (showKey) h += `<div class="pk"><b>Answer key</b><p>${qs.map((q, i) => `${i + 1}-${L[q.c]}`).join(' &nbsp; ')}</p></div>`;
  } else if (kind === 'n') {
    const it = itemOf(B.view.id); if (!it) return;
    h = head(it.title) + `<p>${linkify(it.body || '').replace(/\n/g, '<br>')}</p>`;
  } else {
    h = head('Study timetable') + '<table>' + ttSorted().map(p => `<tr><td>${esc(p.day)}</td><td>${esc(p.time || '')}</td><td>${esc(p.topic || '')}</td></tr>`).join('') + '</table>';
  }
  $('bprint').innerHTML = h;
  setTimeout(() => window.print(), 50);
}

// ---------- events ----------
async function onClick(e) {
  if (!B) return;
  const t = e.target, q = s => t.closest(s), d = B.draft;
  try {
    let b;
    if ((b = q('[data-btab]'))) { B.tab = b.dataset.btab; return render(true); }
    if ((b = q('[data-bnew]'))) return go({v: b.dataset.bnew === 'quiz' ? 'newquiz' : 'newnotice'});
    if ((b = q('[data-bopen]'))) return go({v: b.dataset.bkind === 'quiz' ? 'quiz' : 'notice', id: b.dataset.bopen});
    if (q('[data-bperms]')) return go({v: 'perms'});
    if ((b = q('[data-bpick]'))) { const [i, j] = b.dataset.bpick.split(':').map(Number); B.cur.picks[i] = j; return render(); }
    if (q('[data-bsubmit]')) {
      const it = itemOf(B.view.id), qs = it.qs || [], picks = qs.map((_, i) => B.cur.picks[i]), score = scoreOf(qs, picks);
      if (B.cur.practice) { B.cur.local = {score, picks, practice: true}; return render(true); }
      const data = {score, total: qs.length, picks, name: B.name || '', at: Date.now()};
      await setDoc(doc(...path('board', it.id, 'results', B.me.uid)), data);
      B.cur.local = null; B.results[B.me.uid] = data; return render(true);
    }
    if (q('[data-bagain]')) { B.cur = {id: B.view.id, picks: [], practice: true, local: null, key: false}; return render(true); }
    if (q('[data-bkeyon]')) { B.cur.key = true; return render(true); }
    if (q('[data-bkeyoff]')) { B.cur.key = false; return render(true); }
    if (q('[data-bshare]')) {
      const it = itemOf(B.view.id); if (!it) return;
      if (it.kind === 'notice') await post(`📢 Notice: ${it.title}\n${String(it.body || '').replace(/\s+/g, ' ').slice(0, 110)}\n⟦n:${it.id}⟧`);
      else {
        const r = B.cur.local || B.results[B.me.uid]; if (!r) return;
        const n = (it.qs || []).length, sc = r.score != null ? r.score : scoreOf(it.qs, r.picks), pc = n ? Math.round(sc / n * 100) : 0;
        await post(`🏆 ${B.name || 'I'} scored ${sc}/${n} (${pc}%)\nQuiz: ${it.title}\n⟦q:${it.id}⟧`);
      }
      return B.say('Shared in the group chat.');
    }
    if (q('[data-bttshare]')) {
      const lines = ttSorted().slice(0, 14).map(p => `${p.day.slice(0, 3)} ${p.time || ''}${p.topic ? ' - ' + p.topic : ''}`);
      await post('🗓️ Study timetable\n' + lines.join('\n') + '\n⟦t⟧'); return B.say('Timetable shared in the group chat.');
    }
    if ((b = q('[data-bprint]'))) return printIt(b.dataset.bprint);
    if (q('[data-bdelitem]')) {
      const it = itemOf(B.view.id); if (!it || !confirm('Delete "' + it.title + '"? This cannot be undone.')) return;
      await deleteDoc(doc(...path('board', it.id))); delete B.extra[it.id]; B.say('Deleted.'); return go({v: 'list', tab: it.kind});
    }
    if (q('[data-bttadd]')) {
      const tm = $('btttime').value; if (!tm) return B.say('Choose the time first.', 1);
      await addDoc(collection(...path('plan')), {day: $('bttday').value, time: tm, topic: $('bttopic').value.trim().slice(0, 100), by: B.me.uid}); return;
    }
    if ((b = q('[data-bdelplan]'))) return void await deleteDoc(doc(...path('plan', b.dataset.bdelplan)));
    // quiz editor
    if (q('[data-bbuild]')) {
      const r = parseQuiz($('bpaste').value);
      if (!r.qs.length) return B.say('I could not find any questions in that text. Check that each question has options like A) B) C).', 1);
      d.qs.push(...r.qs); if (!d.title.trim()) d.title = r.title; B.paste = '';
      B.say(`${r.qs.length} question${r.qs.length === 1 ? '' : 's'} added.${r.missing ? ' ' + r.missing + ' need the correct answer picked.' : ''}${r.skipped ? ' ' + r.skipped + ' could not be read.' : ''}`, r.missing || r.skipped ? 1 : 0);
      render(); const h = document.querySelector('[data-qi]'); if (h) h.scrollIntoView({block: 'start', behavior: 'smooth'}); return;
    }
    if (q('[data-bcopyprompt]')) { try { await navigator.clipboard.writeText(AI_PROMPT); B.say('Prompt copied. Paste it into your AI.'); } catch (x) { $('bprompt').select(); B.say('Press and hold the text to copy it.'); } return; }
    if (q('[data-baq]')) { d.qs.push({q: '', o: ['', ''], c: -1, e: ''}); render(); const els = document.querySelectorAll('[data-qi]'); if (els.length) els[els.length - 1].scrollIntoView({block: 'center', behavior: 'smooth'}); return; }
    if ((b = q('[data-bdq]'))) { d.qs.splice(+b.dataset.bdq, 1); return render(); }
    if ((b = q('[data-bao]'))) { const x = d.qs[+b.dataset.bao]; if (x.o.length < 6) x.o.push(''); return render(); }
    if ((b = q('[data-bdo]'))) {
      const [i, j] = b.dataset.bdo.split(':').map(Number), x = d.qs[i]; if (x.o.length <= 2) return B.say('A question needs at least two options.', 1);
      x.o.splice(j, 1); x.c = x.c === j ? -1 : x.c > j ? x.c - 1 : x.c; return render();
    }
    if (q('[data-bcreate]')) return B.view.v === 'newquiz' ? await createQuiz() : await createNotice();
  } catch (err) { B.say(err.message || 'Something went wrong.', 1); }
}
function onInput(e) {
  if (!B || !B.draft) return;
  const t = e.target, d = B.draft;
  if (t.id === 'bqtitle' || t.id === 'bntitle') d.title = t.value;
  else if (t.id === 'bnbody') d.body = t.value;
  else if (t.id === 'bpaste') B.paste = t.value;
  else if (t.dataset.bq != null) d.qs[+t.dataset.bq].q = t.value;
  else if (t.dataset.bo != null) { const [i, j] = t.dataset.bo.split(':').map(Number); d.qs[i].o[j] = t.value; }
  else if (t.dataset.be != null) d.qs[+t.dataset.be].e = t.value;
}
async function onChange(e) {
  if (!B) return;
  const t = e.target, d = B.draft;
  if (t.dataset.bc != null && d) { const [i, j] = t.dataset.bc.split(':').map(Number); d.qs[i].c = j; const card = t.closest('.bq'); if (card) card.classList.remove('need'); return; }
  if (t.id === 'bpost' && d) d.post = t.checked;
  if (t.id === 'bpin' && d) d.pin = t.checked;
  if (t.dataset.bperm != null) {
    const set = new Set(B.creators); t.checked ? set.add(t.dataset.bperm) : set.delete(t.dataset.bperm);
    try { await setDoc(doc(...path('perm', 'creators')), {uids: [...set]}); B.say('Saved.'); } catch (err) { t.checked = !t.checked; B.say(err.message, 1); }
  }
}

// ---------- entry points: the chat header button, cards in the chat, and the "+" menu ----------
const cardOpen = el => {
  if (!B || document.body.classList.contains('selecting')) return;
  const k = el.dataset.bk, id = el.dataset.bid;
  openBoard(k === 't' ? {v: 'list', tab: 'tt'} : {v: k === 'q' ? 'quiz' : 'notice', id, tab: k === 'q' ? 'quiz' : 'notice'});
};
document.addEventListener('click', e => {
  const c = e.target.closest('.bcard'); if (c) return cardOpen(c);
  if (e.target.closest('#gboard')) return openBoard({v: 'list'});
  if (e.target.closest('#attach')) { const ok = canCreate(); ['aquiz', 'anotice'].forEach(i => { if ($(i)) $(i).hidden = !ok; }); }
  if (e.target.closest('#dmattach')) ['aquiz', 'anotice'].forEach(i => { if ($(i)) $(i).hidden = true; });
  if (e.target.closest('#aquiz')) { $('asheet').hidden = true; openBoard({v: 'newquiz', tab: 'quiz'}); }
  if (e.target.closest('#anotice')) { $('asheet').hidden = true; openBoard({v: 'newnotice', tab: 'notice'}); }
});
document.addEventListener('keydown', e => { const c = e.key === 'Enter' && e.target.closest && e.target.closest('.bcard'); if (c) cardOpen(c); });
