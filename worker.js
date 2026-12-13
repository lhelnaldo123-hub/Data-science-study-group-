// Study Groups push sender. Runs free on Cloudflare Workers.
// The app calls this after someone sends a message, a reply or a reaction. It checks who is asking,
// finds the phones of the people who should be told, and sends the alert through Firebase Cloud Messaging.
//
// Settings (Worker > Settings > Variables and Secrets):
//   SA_JSON          (secret)  the whole Firebase service-account key file, pasted as text
//   PROJECT_ID       (text)    study-group-94c18
//   FIREBASE_API_KEY (text)    the apiKey from firebase-config.js

const ENC = new TextEncoder();
const CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST, OPTIONS'};
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {...CORS, 'content-type': 'application/json'}});
const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const ID = /^[A-Za-z0-9_-]{1,80}$/;

// ---- Google sign-in for this Worker (service account -> access token) ----
let cached = {tok: '', exp: 0};
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function accessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cached.tok && cached.exp - 60 > now) return cached.tok;
  const sa = JSON.parse(env.SA_JSON);
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['sign']);
  const head = b64u(ENC.encode(JSON.stringify({alg: 'RS256', typ: 'JWT'})));
  const claim = b64u(ENC.encode(JSON.stringify({iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600})));
  const sig = b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, ENC.encode(head + '.' + claim)));
  const r = await fetch('https://oauth2.googleapis.com/token', {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded'},
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + claim + '.' + sig});
  const j = await r.json();
  if (!j.access_token) throw new Error('Google sign-in failed: ' + clean(JSON.stringify(j), 160));
  cached = {tok: j.access_token, exp: now + (j.expires_in || 3600)};
  return cached.tok;
}

// ---- who is asking? (the app sends the person's Firebase login token) ----
async function whoIs(env, idToken) {
  if (!idToken) return null;
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + env.FIREBASE_API_KEY, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({idToken})});
  if (!r.ok) return null;
  const j = await r.json();
  return (j.users && j.users[0] && j.users[0].localId) || null;
}

// ---- reading the database ----
const val = v => !v ? null : 'stringValue' in v ? v.stringValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(val)
  : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, val(x)]))
  : 'integerValue' in v ? +v.integerValue : 'booleanValue' in v ? v.booleanValue : null;
const flat = d => d ? Object.fromEntries(Object.entries(d.fields || {}).map(([k, x]) => [k, val(x)])) : null;
const base = env => `https://firestore.googleapis.com/v1/projects/${env.PROJECT_ID}/databases/(default)/documents`;
async function read(env, tok, path) {
  const r = await fetch(base(env) + '/' + path, {headers: {authorization: 'Bearer ' + tok}});
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('database ' + r.status);
  return flat(await r.json());
}

// ---- sending to every phone a person has signed in on ----
async function alertPerson(env, tok, uid, n) {
  const l = await fetch(base(env) + `/users/${uid}/push?pageSize=20`, {headers: {authorization: 'Bearer ' + tok}});
  if (!l.ok) return 0;
  const docs = (await l.json()).documents || [];
  let sent = 0;
  await Promise.all(docs.map(async d => {
    const t = d.fields && d.fields.t && d.fields.t.stringValue; if (!t) return;
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${env.PROJECT_ID}/messages:send`, {method: 'POST', headers: {authorization: 'Bearer ' + tok, 'content-type': 'application/json'},
      body: JSON.stringify({message: {token: t, notification: {title: n.title, body: n.body}, data: n.data,
        android: {priority: 'HIGH', notification: {channel_id: 'messages', sound: 'default'}}}})});
    if (r.ok) sent++;
    else if (r.status === 404 || (r.status === 400 && /registration token/i.test(await r.text()))) {   // phone no longer has the app: forget it
      await fetch('https://firestore.googleapis.com/v1/' + d.name, {method: 'DELETE', headers: {authorization: 'Bearer ' + tok}});
    }
  }));
  return sent;
}

async function handle(env, me, b) {
  const tok = await accessToken(env), text = clean(b.text, 100), emoji = clean(b.e, 16);
  if (b.t === 'group') {
    if (!ID.test(String(b.gid || ''))) return 0;
    const g = await read(env, tok, 'groups/' + b.gid);
    if (!g || !(g.memberIds || []).includes(me)) return 0;                       // only members of the group can alert the group
    const mem = (g.members || []).find(m => m && m.uid === me), name = clean((mem && mem.name) || 'Someone', 40), title = clean(g.name || 'Group chat', 50);
    const data = {open: 'group', gid: b.gid};
    if (b.k === 'rx') {
      if (!ID.test(String(b.mid || '')) || !emoji) return 0;
      const m = await read(env, tok, `groups/${b.gid}/messages/${b.mid}`);
      if (!m || !m.uid || m.uid === me || !(g.memberIds || []).includes(m.uid)) return 0;
      return alertPerson(env, tok, m.uid, {title, body: `${name} reacted ${emoji} to your message`, data});
    }
    let replyTo = null;
    if (ID.test(String(b.reply || ''))) { const m = await read(env, tok, `groups/${b.gid}/messages/${b.reply}`); replyTo = m && m.uid; }
    const to = (g.memberIds || []).filter(u => u !== me && !String(u).startsWith('imp_')).slice(0, 25);
    const sent = await Promise.all(to.map(u => alertPerson(env, tok, u, {title, body: u === replyTo ? `↩️ ${name} replied to you: ${text}` : `${name}: ${text}`, data})));
    return sent.reduce((a, c) => a + c, 0);
  }
  if (b.t === 'dm') {
    const to = String(b.to || ''); if (!ID.test(to) || to === me) return 0;
    const pair = [me, to].sort().join('_'), chat = await read(env, tok, 'dms/' + pair);
    if (!chat || !(chat.members || []).includes(me) || !(chat.members || []).includes(to)) return 0;
    const u = await read(env, tok, 'users/' + me), name = clean((u && u.name) || (chat.nm && chat.nm[me]) || 'New message', 40);
    const data = {open: 'dm', uid: me, name};
    if (b.k === 'rx') {
      if (!ID.test(String(b.mid || '')) || !emoji) return 0;
      const m = await read(env, tok, `dms/${pair}/messages/${b.mid}`);
      if (!m || m.uid !== to) return 0;
      return alertPerson(env, tok, to, {title: name, body: `Reacted ${emoji} to your message`, data});
    }
    return alertPerson(env, tok, to, {title: name, body: text || 'New message', data});
  }
  return 0;
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});
    if (req.method !== 'POST') return new Response('Study Groups push sender is running.', {headers: CORS});
    try {
      const me = await whoIs(env, (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
      if (!me) return json({error: 'not signed in'}, 401);
      const sent = await handle(env, me, await req.json());
      return json({ok: true, sent});
    } catch (e) { return json({error: clean(e.message || e, 200)}, 500); }
  }
};
