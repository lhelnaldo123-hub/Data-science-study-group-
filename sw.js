const C='sg-v41',F=['./','index.html','style.css','app.js','nav.js','chat.js','chatlist.js','status.js','extras.js','groupkit.js','people.js','newgroup.js','dash.js','gedit.js','presence.js','accordion.js','wallpaper.js','board.js','quizparse.js','picview.js','notify.js','native.js','push.js','logins.js','firebase-config.js','icon.svg','icon-192.png','icon-512.png','manifest.json'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F))));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)))});

self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>l.length?l[0].focus():clients.openWindow('./')))});

