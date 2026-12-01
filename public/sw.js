"use strict";

self.addEventListener("install", event => {
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "لديك مكالمة واردة" };
  }

  const title = payload.title || "مكالمة واردة — إبراهيم العائلي";
  const options = {
    body: payload.body || "أحد أصدقائك يتصل بك",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag: "ibrahim-call-" + (payload.callId || Date.now()),
    renotify: true,
    requireInteraction: true,
    data: { url: "/" }
  };

  event.waitUntil((async () => {
    const openClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const visibleClient = openClients.some(client => client.visibilityState === "visible");
    if (!visibleClient) {
      await self.registration.showNotification(title, options);
    }
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data && event.notification.data.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const openClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of openClients) {
      if (client.url.startsWith(self.location.origin)) {
        await client.focus();
        if ("navigate" in client) await client.navigate(targetUrl);
        return;
      }
    }
    await self.clients.openWindow(targetUrl);
  })());
});
