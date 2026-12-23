/*
 * Messages on the phone
 *
 * In plain words: runs on the phone and shows the app's notifications, also when the app is
 * closed.
 */

// Shows the app's phone notifications (sent by the bot on the PC) and
// opens the app when one is tapped. Nothing is cached here.
self.addEventListener("push", event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "CS Basher", {
      body: data.body || "",
      icon: "/icon-256.png",
      badge: "/icon-256.png",
      tag: data.kind === "morning" ? "morning" : undefined
    })
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) if ("focus" in w) return w.focus();
      return self.clients.openWindow("/");
    })()
  );
});
