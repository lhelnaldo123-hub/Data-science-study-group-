// Logins for imported people: WhatsApp number as username, automatic first password.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth, setPersistence, inMemoryPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updatePassword} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, writeBatch} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {firebaseConfig} from './firebase-config.js';

const $ = id => document.getElementById(id);
const DOMAIN = '@phone.studygroup.app';
const key = p => String(p || '').replace(/\D/g, '').slice(-9);
// lets the sign-in box accept a phone number instead of an email
export const loginName = v => v.includes('@') || key(v).length < 9 ? v : key(v) + DOMAIN;

let ctx;
const newPass = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), n => 'abcdefghjkmnpqrstuvwxyz23456789'[n % 31]).join('');

// ---- first login: ask for a new password ----
export function askNewPassword(c, profile) {
  ctx = c;
  $('newpw').hidden = !profile?.mustChange;
}
$('pwform').onsubmit = async e => {
  e.preventDefault();
  const {db, auth, say} = ctx, p = $('pw1').value;
  if (p !== $('pw2').value) return say('The two passwords do not match.', 1);
  try {
    const u = auth.currentUser;
    await updatePassword(u, p);
    await updateDoc(doc(db, 'users', u.uid), {mustChange: false});
    await deleteDoc(doc(db, 'logins', u.email.split('@')[0]));
    $('newpw').hidden = true; $('pwform').reset(); say('Password changed.');
  } catch (err) {
    say(err.code === 'auth/requires-recent-login' ? 'Please sign out, sign in again, then change it.' : err.message, 1);
  }
};
$('pwout').onclick = () => { $('newpw').hidden = true; signOut(ctx.auth); };

// ---- admin: create the accounts (a second app instance keeps the admin signed in) ----
let maker;
export async function createLogins(c) {
  const {db, say} = c;
  if (!maker) { maker = getAuth(initializeApp(firebaseConfig, 'maker')); await setPersistence(maker, inMemoryPersistence); }
  const users = (await getDocs(collection(db, 'users'))).docs.map(d => ({id: d.id, ...d.data()}));
  const taken = new Set(users.filter(u => !u.imported && u.phone).map(u => key(u.phone)));
  const todo = users.filter(u => u.imported && !taken.has(key(u.phone)));
  let made = 0, failed = 0, stopped = false;
  const bad = [];   // who failed and why, shown at the end
  for (const old of todo) {
    const k = key(old.phone), email = k + DOMAIN;
    say(`Creating logins ${made + failed + 1} of ${todo.length}...`);
    try {
      const saved = await getDoc(doc(db, 'logins', k));
      const password = saved.exists() ? saved.data().password : newPass();
      await setDoc(doc(db, 'logins', k), {name: old.name, phone: old.phone, password});   // saved first, so it is never lost
      let cred;
      try { cred = await createUserWithEmailAndPassword(maker, email, password); }
      catch (e) { if (e.code !== 'auth/email-already-in-use') throw e; cred = await signInWithEmailAndPassword(maker, email, password); }
      const uid = cred.user.uid, {id, imported, ...data} = old, b = writeBatch(db);
      if (old.groupId) {
        const ref = doc(db, 'groups', old.groupId), g = (await getDoc(ref)).data();
        b.update(ref, {
          members: g.members.map(m => m.uid === id ? {...m, uid} : m),
          memberIds: g.memberIds.map(x => x === id ? uid : x),
          leaderUid: g.leaderUid === id ? uid : g.leaderUid
        });
      }
      b.set(doc(db, 'users', uid), {...data, email, imported: false, mustChange: true});
      b.delete(doc(db, 'users', id));
      await b.commit();
      made++;
    } catch (e) {
      if (e.code === 'auth/too-many-requests') { stopped = true; break; }
      console.error(old.name, e); failed++; bad.push(`${old.name} (${old.phone || 'no number'}): ${e.code || e.message}`);
    } finally { await signOut(maker); }
  }
  say(stopped ? `Made ${made}. Firebase paused new accounts. Try again in an hour for the rest.` : `Made ${made} logins, ${failed} failed.`, failed > 0);
  if (bad.length) { try { alert('These logins failed:\n\n' + bad.join('\n')); } catch (e) {} }
}

// ---- admin: list of first passwords, with a ready WhatsApp message ----
export async function paintLogins({db, esc}) {
  const list = (await getDocs(collection(db, 'logins'))).docs.map(d => d.data());
  const site = location.origin + location.pathname;
  $('llist').innerHTML = `<p class="hint">${list.length} people have not changed their first password.</p>` + list.map(l => {
    let n = String(l.phone).replace(/\D/g, ''); if (n.startsWith('0')) n = '233' + n.slice(1);
    const msg = `Hi ${l.name}, your study group login:\n${site}\nNumber: ${l.phone}\nPassword: ${l.password}\nYou will be asked to change it.`;
    return `<div class="card"><b>${esc(l.name)}</b><br>${esc(l.phone)}<br>Password: <code>${esc(l.password)}</code><br><a href="https://wa.me/${n}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Send on WhatsApp</a></div>`;
  }).join('');
}
