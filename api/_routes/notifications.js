const {
  kvConfig, sessionUser, listNotifications, markNotificationsRead, securityGuard, json, readJson
} = require("../_lib");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "notif-ip", max: 60, windowSec: 60 });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Notifications are not configured on this server." });

  try {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });

    if (req.method === "GET") {
      const notifications = await listNotifications(u);
      const unreadCount = notifications.filter((n) => !n.read).length;
      return json(res, 200, { notifications, unreadCount });
    }

    if (req.method === "POST") {
      let b;
      try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
      const changed = await markNotificationsRead(u, b.id || "all");
      const notifications = await listNotifications(u);
      const unreadCount = notifications.filter((n) => !n.read).length;
      return json(res, 200, { ok: true, changed, notifications, unreadCount });
    }

    return json(res, 405, { error: "Method not allowed." });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
