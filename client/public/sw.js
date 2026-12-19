/* Service worker KhoaChat: nhận Web Push khi đã đóng tab và mở đúng kênh khi bấm vào thông báo */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'KhoaChat', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'KhoaChat';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || 'Bạn có tin nhắn mới',
      tag: data.tag,
      renotify: true,
      icon: '/logo.svg',
      badge: '/logo.svg',
      data: { url: data.url || '/', channelId: data.channelId, messageId: data.messageId },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url, channelId, messageId } = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of all) {
        if (new URL(c.url).origin === self.location.origin) {
          await c.focus();
          c.postMessage({ type: 'open-channel', channelId, messageId });
          return;
        }
      }
      await self.clients.openWindow(url || '/');
    })(),
  );
});

// Chỉ lưu giao diện công khai. Dữ liệu trò chuyện nằm trong IndexedDB theo tài khoản.
const shell = 'khoachat-shell-v1';
function isShell(url) {
  return url.origin === self.location.origin &&
    (url.pathname === '/' || /^\/(assets|src|node_modules|@id|@vite|@fs\/.*node_modules)\//.test(url.pathname) || url.pathname === '/@react-refresh');
}
self.addEventListener('message', event => {
  if (event.data?.type !== 'CACHE_SHELL') return;
  event.waitUntil((async () => {
    const cache = await caches.open(shell);
    const urls = ['/', ...event.data.urls.filter(path => isShell(new URL(path)))];
    await Promise.allSettled(urls.map(path => cache.add(path)));
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !isShell(new URL(request.url))) return;
  event.respondWith((async () => {
    const cache = await caches.open(shell);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request,response.clone()).catch(()=>{});
      return response;
    } catch {
      return (await cache.match(request, {ignoreVary:true})) || Response.error();
    }
  })());
});
