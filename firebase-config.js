// Your Firebase web app settings (safe to publish: your Firestore rules protect the data).
export const firebaseConfig = {
  apiKey: "AIzaSyB4L1aGb51pHRo6hnljTqDRTxl79TCcWBE",
  authDomain: "study-group-94c18.firebaseapp.com",
  projectId: "study-group-94c18",
  storageBucket: "study-group-94c18.firebasestorage.app",
  messagingSenderId: "992699420480",
  appId: "1:992699420480:web:3e5d2317d12f113bfcb4a5"
};
// The email that gets the Admin panel. Must match firestore.rules.
export const ADMIN_EMAIL = "aaronaddo846@gmail.com";
// Group size: fewer than MIN_SIZE people in a slot stay waiting, more than MAX_SIZE split into new groups.
export const MIN_SIZE = 4;
export const MAX_SIZE = 10;
