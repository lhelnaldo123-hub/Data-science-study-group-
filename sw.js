const C='sg-v18',F=['./','index.html','style.css','app.js','nav.js','chat.js','chatlist.js','status.js','logins.js','firebase-config.js','icon.svg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F))));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)))});
