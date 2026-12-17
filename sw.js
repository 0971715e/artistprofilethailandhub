const CACHE = 'artist-hub-v1';
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/'])));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(m => m || caches.match('/')))
  );
});

// ===== แจ้งเตือนบนมือถือ (ทำงานแม้ปิดเว็บ) =====
self.addEventListener('push', e => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (x) {
    try { p = { notification: { body: e.data.text() } }; } catch (y) {}
  }
  // รองรับทั้งแบบ data-only และแบบมี notification
  const n = p.notification || {};
  const d = Object.assign({}, n, p.data || {});
  const title = d.title || 'Artist Profile Thailand Hub';
  e.waitUntil(
    self.registration.showNotification(title, {
      body: d.body || 'คุณมีการแจ้งเตือนใหม่',
      icon: d.icon || '/icons/apple-touch-icon.png',
      badge: '/icons/apple-touch-icon.png',
      tag: d.tag || ('nf-' + Date.now()), // แต่ละแจ้งเตือนแยกกันในหน้าแจ้งเตือนของเครื่อง ไม่ทับกัน
      lang: 'th',
      renotify: true,
      vibrate: [120, 60, 120],
      timestamp: Date.now(),
      data: { url: d.url || (p.fcmOptions && p.fcmOptions.link) || '/' }
    }).then(() => {
      try { if (self.navigator && self.navigator.setAppBadge) return self.navigator.setAppBadge(); } catch (x) {}
    })
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  let url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin);
  if (url.origin !== self.location.origin) url = new URL('/', self.location.origin);
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const open = list.find(c => new URL(c.url).pathname === url.pathname) || list[0];
      if (open) {
        // มีหน้าเว็บเปิดอยู่แล้ว: พาไปหน้าที่แจ้งเตือนแล้วโฟกัส
        if (open.navigate && new URL(open.url).pathname !== url.pathname) {
          return open.navigate(url.href).then(c => (c || open).focus()).catch(() => open.focus());
        }
        return open.focus();
      }
      return self.clients.openWindow(url.href);
    }).then(() => {
      try { if (self.navigator && self.navigator.clearAppBadge) return self.navigator.clearAppBadge(); } catch (x) {}
    })
  );
});
