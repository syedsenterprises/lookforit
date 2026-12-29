const {
  kvConfig, sessionUser, listSubmissions, listUserSubmissions, listUserPosts, listNotifications, json
} = require("./_lib");

module.exports = async (req, res) => {
  if (!kvConfig()) {
    return json(res, 503, { error: "Dashboard not configured yet: add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN on Vercel." });
  }
  const u = await sessionUser(req);
  if (!u) return json(res, 401, { error: "Sign in first." });

  const [all, mine, posts, notifications] = await Promise.all([
    listSubmissions(200),
    listUserSubmissions(u),
    listUserPosts(u),
    listNotifications(u),
  ]);

  const queue = (all || [])
    .filter((s) => /whitelist|waitlist|approved/i.test(s.status || ""))
    .sort((a, b) => (a.launchDate || "").localeCompare(b.launchDate || ""));

  mine.forEach((s) => {
    const i = queue.findIndex((q) => q.ref === s.ref);
    s.queuePosition = i >= 0 ? i + 1 : null;
  });

  const unreadCount = notifications.filter((n) => !n.read).length;
  return json(res, 200, {
    username: u,
    submissions: mine,
    stats: {
      totalTools: mine.length,
      inQueue: mine.filter((s) => s.queuePosition !== null).length,
      totalPosts: posts.length,
      unreadNotifications: unreadCount,
    },
  });
};
