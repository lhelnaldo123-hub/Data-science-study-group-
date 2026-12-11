// Logins for imported people: WhatsApp number as username, simple starting password (DEFAULT_PASS) that they can change anytime in Settings.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth, setPersistence, inMemoryPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updatePassword, reauthenticateWithCredential, EmailAuthProvider} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, writeBatch} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {firebaseConfig} from './firebase-config.js';

const $ = id => document.getElementById(id);
const DOMAIN = '@phone.studygroup.app';
const key = p => String(p || '').replace(/\D/g, '').slice(-9);
// lets the sign-in box accept a phone number instead of an email
export const loginName = v => v.includes('@') || key(v).length < 9 ? v : key(v) + DOMAIN;

let ctx;
// Firebase refuses passwords shorter than 6 characters, so the simple password is 123456 (not 12345).
export const DEFAULT_PASS = '123456';

// ---- Settings > Change password (anytime, no forced change) ----
export function setupPassword(c) {
  ctx = c;
  const u = c.auth.currentUser;
  $('pwbox').hidden = !(u && u.providerData.some(p => p.providerId === 'password'));   // Google sign-in has no password here
}
$('pwform').onsubmit = async e => {
  e.preventDefault();
  const {db, auth, say} = ctx, u = auth.currentUser, p = $('pw1').value;
  if (p.length < 6) return say('Use 6 or more characters.', 1);
  if (p !== $('pw2').value) return say('The two new passwords do not match.', 1);
  try {
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, $('pw0').value));
    await updatePassword(u, p);
    $('pwform').reset(); say('Password changed.');
    try { await updateDoc(doc(db, 'users', u.uid), {mustChange: false}); } catch (x) {}
    // the admin list of starting passwords only shows people who have not changed theirs
    if (u.email.endsWith(DOMAIN)) { try { await deleteDoc(doc(db, 'logins', u.email.split('@')[0])); } catch (x) {} }
  } catch (err) {
    const bad = ['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials'];
    say(bad.includes(err.code) ? 'Your current password is not right.' : err.code === 'auth/weak-password' ? 'Use 6 or more characters.' : err.message, 1);
  }
};

// ---- admin: create the accounts (a second app instance keeps the admin signed in) ----
let maker;
export async function createLogins(c) {
  const {db, say} = c;
  if (!maker) { maker = getAuth(initializeApp(firebaseConfig, 'maker')); await setPersistence(maker, inMemoryPersistence); }
  const users = (await getDocs(collection(db, 'users'))).docs.map(d => ({id: d.id, ...d.data()}));
  const taken = new Set(users.filter(u => !u.imported && u.phone).map(u => key(u.phone)));
  const todo = users.filter(u => u.imported && !taken.has(key(u.phone)));
  let made = 0, failed = 0, stopped = false;
  for (const old of todo) {
    const k = key(old.phone), email = k + DOMAIN;
    say(`Creating logins ${made + failed + 1} of ${todo.length}...`);
    try {
      const saved = await getDoc(doc(db, 'logins', k));
      let password = DEFAULT_PASS, cred;
      try { cred = await createUserWithEmailAndPassword(maker, email, DEFAULT_PASS); }
      catch (e) {   // account exists from an earlier run: sign in with the password saved then
        if (e.code !== 'auth/email-already-in-use') throw e;
        password = saved.exists() ? saved.data().password : DEFAULT_PASS;
        cred = await signInWithEmailAndPassword(maker, email, password);
      }
      await setDoc(doc(db, 'logins', k), {name: old.name, phone: old.phone, password});
      const uid = cred.user.uid, {id, imported, ...data} = old, b = writeBatch(db);
      if (old.groupId) {
        const ref = doc(db, 'groups', old.groupId), g = (await getDoc(ref)).data();
        b.update(ref, {
          members: g.members.map(m => m.uid === id ? {...m, uid} : m),
          memberIds: g.memberIds.map(x => x === id ? uid : x),
          leaderUid: g.leaderUid === id ? uid : g.leaderUid
        });
      }
      b.set(doc(db, 'users', uid), {...data, email, imported: false, mustChange: false});
      b.delete(doc(db, 'users', id));
      await b.commit();
      made++;
    } catch (e) {
      if (e.code === 'auth/too-many-requests') { stopped = true; break; }
      console.error(old.name, e); failed++;
    } finally { await signOut(maker); }
  }
  say(stopped ? `Made ${made}. Firebase paused new accounts. Try again in an hour for the rest.` : `Made ${made} logins, ${failed} failed.`, failed > 0);
}

// ---- admin: list of starting passwords, with a ready WhatsApp message ----
export async function paintLogins({db, esc}) {
  const list = (await getDocs(collection(db, 'logins'))).docs.map(d => d.data());
  const site = location.origin + location.pathname;
  $('llist').innerHTML = `<p class="hint">${list.length} people still use their starting password.</p>` + list.map(l => {
    let n = String(l.phone).replace(/\D/g, ''); if (n.startsWith('0')) n = '233' + n.slice(1);
    const msg = `Hi ${l.name}, your study group login:\n${site}\nNumber: ${l.phone}\nPassword: ${l.password}\nYou can change the password anytime in Settings.`;
    return `<div class="card"><b>${esc(l.name)}</b><br>${esc(l.phone)}<br>Password: <code>${esc(l.password)}</code><br><a href="https://wa.me/${n}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Send on WhatsApp</a></div>`;
  }).join('');
}
