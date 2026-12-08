self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data.json(); } catch { /* prázdne */ }
  event.waitUntil(self.registration.showNotification(d.title || 'Delure', {
    body: d.body || 'Máte nové oznámenie.',
    tag: d.tag || 'delure',
    renotify: true,
    requireInteraction: !!d.important,
    vibrate: d.important ? [200, 100, 200, 100, 400] : undefined,
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if ('focus' in c) {
        return c.focus().then((f) => { (f || c).postMessage({ type: 'open', url }); });
      }
    }
    return self.clients.openWindow(url);
  }));
});
