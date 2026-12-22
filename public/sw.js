// 응급 알림을 누르면 관계자 화면을 앞으로 가져옵니다.
addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => {
    const open = all.find((c) => new URL(c.url).pathname.startsWith("/admin"));
    return open ? open.focus() : clients.openWindow("/admin");
  }));
});
