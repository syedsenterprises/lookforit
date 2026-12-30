const {
  kvConfig, sessionUser, getUserByUsername, listSubmissions, listUserSubmissions, listUserPosts, listNotifications,
  getFollowCounts, securityGuard, json
} = require("../_lib");
const { isSeededFounderAccount, mergeFounderHouseTools } = require("../_house");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "my-ip", max: 60, windowSec: 60, csrf: false });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Dashboard is not configured on this server." });

  try {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });

    const [userObj, all, rawMine, posts, notifications, followCounts] = await Promise.all([
      getUserByUsername(u),
      listSubmissions(200),
      listUserSubmissions(u),
      listUserPosts(u),
      listNotifications(u),
      getFollowCounts(u, null),
    ]);

    const mine = isSeededFounderAccount(u, userObj)
      ? mergeFounderHouseTools(rawMine)
      : rawMine;

    const queue = (all || [])
      .filter((s) => /whitelist|waitlist|approved/i.test(s.status || ""))
      .sort((a, b) => (a.launchDate || "").localeCompare(b.launchDate || ""));

    mine.forEach((s) => {
      const i = s.isHouse ? -1 : queue.findIndex((q) => q.ref === s.ref);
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
        followers: followCounts.followerCount,
        following: followCounts.followingCount,
      },
    });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
