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

// Your GitHub repository (name/repo) that holds the built apps on its Releases page. Example: "aaronaddo/study-group". Leave as is until you know it.
export const GITHUB_REPO = "lhelnaldo123-hub/Data-science-study-group-";

// Web address of your push sender (the free Cloudflare Worker). Leave empty until you have deployed it, for example "https://study-push.yourname.workers.dev"
export const PUSH_URL = "https://study-group-push.lhelnaldo123.workers.dev";