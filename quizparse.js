// Turns text pasted from an AI (ChatGPT, Gemini, Claude...) into quiz questions. Pure functions, no page access.
// A question is {q: text, o: [options], c: index of the right option or -1, e: explanation (optional)}.

export const AI_PROMPT = `Make a multiple-choice quiz for my study group.
Topic: [TYPE YOUR TOPIC HERE]
Number of questions: 10
Level: beginner

Use EXACTLY this plain-text format (no tables, no extra talk):

Title: <short quiz title>

1. <question>
A) <option>
B) <option>
C) <option>
D) <option>
Answer: B
Explanation: <one short sentence>

2. <question>
...`;

const LETTERS = 'ABCDEF';
const MAXQ = 50, MAXO = 6;
const QNUM = /^(?:(?:q|question)\s*)?(\d{1,3})\s*[\.\):\-–]\s*(.+)$/i;      // "1. text"  "Q2) text"  "Question 3: text"
const QWORD = /^(?:q|question)\s*[:\-–]\s*(.+)$/i;                            // "Question: text"
const OPT = /^\(?([A-Fa-f])(?:[\.\)]\s*|\s*[:\-–]\s+)(.*\S.*)$/;              // "A) text"  "b. text"  "(c) text"  "D: text"
const ANS = /^(?:the\s+)?(?:correct\s+answer|correct|answer|ans|solution|key)(?:\s+is\s+|\s*[:=\-–]\s*)(.+)$/i;
const EXPL = /^(?:explanation|rationale|reason|why|note)\s*[:\-–]\s*(.*)$/i;
const KEYHEAD = /^(?:answer\s*key|answers?|solutions?|key)\s*[:\-]?\s*$/i;
const KEYINLINE = /^(?:answer\s*key|answers?)\s*[:\-]\s*(\d{1,3}\s*[\.\)\-:=]?\s*\(?[A-Fa-f]\b.*)$/i;
const PAIR = /(\d{1,3})\s*[\.\)\-–:=]?\s*\(?([A-Fa-f])\)?(?![A-Za-z])/g;
const TICK = /\s*(?:[✓✔✅☑]️?|\((?:correct|right)\)|\[(?:correct|right)\]|←\s*correct)\s*$/i;
const TICKFRONT = /^\s*[✓✔✅☑]️?\s*/;

const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function lineOf(raw) {
  let l = String(raw).replace(/[​﻿]/g, '').replace(/\*\*|__|`/g, '').replace(/^\s*#{1,6}\s*/, '').trim();
  l = l.replace(/^[-*•–]\s+/, '').replace(/^\*+|\*+$/g, '').replace(/\*+:|:\*+/g, ':').replace(/^[✅✔✓]\s*(?=(?:correct\s+)?answer|ans\b|correct\b)/i, '').trim();
  return l;
}

// Work out which option a value like "B", "B) Paris", "Paris" or "2" points to. Returns an index or -1.
function pickOf(val, opts) {
  const v = String(val).trim().replace(/[✅✔✓]/g, '').trim();
  let m = /^\(?([A-Fa-f])(?:[\)\.:]|\s*$|\s+[\-–]\s)/.exec(v);
  if (m) { const i = LETTERS.indexOf(m[1].toUpperCase()); return i < opts.length ? i : -1; }
  m = /^(\d)\s*[\)\.]?\s*$/.exec(v);
  if (m && +m[1] >= 1 && +m[1] <= opts.length) return +m[1] - 1;
  const n = norm(v);
  if (n) { const i = opts.findIndex(o => norm(o) === n); if (i >= 0) return i; const j = opts.findIndex(o => norm(o).startsWith(n) || n.startsWith(norm(o))); if (j >= 0 && norm(opts[j])) return j; }
  return -1;
}

function fromJson(text) {
  let t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  if (!/^[\[{]/.test(t)) return null;
  let j; try { j = JSON.parse(t); } catch (e) { return null; }
  const arr = Array.isArray(j) ? j : (j.questions || j.quiz || j.items || []);
  if (!Array.isArray(arr)) return null;
  const qs = arr.map(x => {
    let o = x.options || x.choices || x.o || x.answers || [];
    if (o && !Array.isArray(o) && typeof o === 'object') o = Object.values(o);
    o = o.map(v => String(v).replace(/^\(?[A-Fa-f][\.\)]\s+/, '')).filter(Boolean);
    const a = x.answer ?? x.correct ?? x.correctAnswer ?? x.correct_answer ?? x.c;
    let c = -1;
    if (typeof a === 'number') c = a >= 1 && a <= o.length && !(a === 0) ? (x.zeroBased ? a : a - 1) : (a === 0 ? 0 : -1);
    else if (a != null) c = pickOf(a, o);
    return {q: String(x.question || x.q || x.text || '').trim(), o, c, e: String(x.explanation || x.e || '').trim()};
  });
  return {title: String(j.title || j.name || '').trim() || 'Quiz', qs};
}

export function parseQuiz(text) {
  const src = String(text || '').replace(/\r/g, '');
  const js = fromJson(src);
  let title = '', qs = [], pre = [], cur = null, mode = '', keyMode = false;
  const key = {};
  if (js) { title = js.title; qs = js.qs; }
  else {
    const push = () => { if (cur) qs.push(cur); cur = null; };
    const start = q => { push(); cur = {q: q.trim(), o: [], c: -1, e: ''}; mode = 'q'; };
    for (const raw of src.split('\n')) {
      let l = lineOf(raw); if (!l) continue;
      if (keyMode || (qs.length + (cur ? 1 : 0) > 0 && KEYHEAD.test(l))) {
        if (KEYHEAD.test(l)) { keyMode = true; continue; }
        if (keyMode) { for (const m of l.matchAll(PAIR)) key[+m[1]] = LETTERS.indexOf(m[2].toUpperCase()); continue; }
      }
      let m = (cur || qs.length) && KEYINLINE.exec(l);
      if (m) { keyMode = true; for (const k of m[1].matchAll(PAIR)) key[+k[1]] = LETTERS.indexOf(k[2].toUpperCase()); continue; }
      const t = /^(?:title|quiz(?:\s*title)?)\s*:\s*(.+)$/i.exec(l);
      if (t && !cur && !qs.length) { title = t[1].trim(); continue; }
      if (cur && (m = EXPL.exec(l))) { cur.e = m[1].trim(); mode = 'e'; continue; }
      if (cur && cur.o.length && (m = ANS.exec(l))) { const i = pickOf(m[1], cur.o); if (i >= 0) cur.c = i; mode = 'a'; continue; }
      if ((m = QNUM.exec(l)) && !(cur && mode === 'o' && OPT.test(l))) { start(m[2]); continue; }
      if ((m = QWORD.exec(l))) { start(m[1]); continue; }
      if (!cur && OPT.test(l) && pre.length) start(pre.pop());                            // options with an unnumbered question above them
      if (cur && (mode === 'q' || mode === 'o') && (m = OPT.exec(l))) {
        let tx = m[2].trim(), hit = false;
        if (TICK.test(tx)) { tx = tx.replace(TICK, '').trim(); hit = true; }
        if (TICKFRONT.test(tx)) { tx = tx.replace(TICKFRONT, '').trim(); hit = true; }
        cur.o.push(tx); mode = 'o'; if (hit) cur.c = cur.o.length - 1; continue;
      }
      if (!cur) { pre.push(l); continue; }
      if (cur.o.length >= 2 && (cur.c >= 0 || cur.e || /[?:]$/.test(l))) start(l);        // a question with no number
      else if (mode === 'e') { if (/\?$/.test(l) && cur.o.length >= 2) start(l); else cur.e += ' ' + l; }
      else if (!cur.o.length) cur.q += ' ' + l;
      else cur.o[cur.o.length - 1] += ' ' + l;
    }
    push();
    Object.entries(key).forEach(([n, i]) => { const q = qs[n - 1]; if (q && q.c < 0 && i >= 0 && i < q.o.length) q.c = i; });
    if (!title) {
      for (const p of pre) {
        if (/^(sure|certainly|here|okay|ok|of course|great|absolutely)\b/i.test(p)) {
          const m = /(?:quiz|questions?)\s+(?:on|about|for)\s+(.+?)\s*[:.!]*$/i.exec(p); if (m && m[1].length <= 80) { title = m[1]; break; } continue;
        }
        if (p.length <= 80) { title = p.replace(/^quiz\s*[:\-]\s*/i, '').replace(/[:.]\s*$/, ''); break; }
      }
    }
  }
  const total = qs.length;
  qs = qs.map(q => ({q: q.q.slice(0, 300), o: q.o.slice(0, MAXO).map(x => x.slice(0, 150)), c: q.c < MAXO ? q.c : -1, e: String(q.e || '').slice(0, 300)}))
    .filter(q => q.q && q.o.length >= 2).slice(0, MAXQ);
  qs.forEach(q => { if (q.c >= q.o.length) q.c = -1; });
  return {title: (title || 'Quiz').slice(0, 80), qs, skipped: Math.max(0, total - qs.length), missing: qs.filter(q => q.c < 0).length};
}
