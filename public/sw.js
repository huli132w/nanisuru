/* Nanisuru Service Worker: Web Push & Notification Click Handling */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Nanisuru 熟人揪團',
    body: '你有新的活動動態',
    url: '/',
    event_id: '',
    event_type: 'general',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body : payload.body,
          url: typeof parsed.url === 'string' && parsed.url.trim() ? parsed.url : payload.url,
          event_id: typeof parsed.event_id === 'string' ? parsed.event_id : '',
          event_type: typeof parsed.event_type === 'string' ? parsed.event_type : 'general',
        };
      }
    } catch {
      const text = event.data.text();
      if (text && text.trim()) {
        payload.body = text.trim();
      }
    }
  }

  const notificationTag = payload.event_id
    ? `nanisuru-${payload.event_type}-${payload.event_id}`
    : `nanisuru-${payload.event_type}`;

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: notificationTag,
      renotify: true,
      data: {
        url: payload.url,
        event_id: payload.event_id,
        event_type: payload.event_type,
      },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const rawPath =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';

  const targetUrl = new URL(rawPath.startsWith('/') ? rawPath : '/', self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin)) {
          if ('focus' in client) {
            await client.focus();
          }
          if ('navigate' in client && client.url !== targetUrl) {
            try {
              await client.navigate(targetUrl);
            } catch {
              // Ignore navigation restrictions if client is mid-transition.
            }
          }
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
