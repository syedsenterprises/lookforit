const {
  kv, kvConfig, sessionUser, getUserByUsername, isFounder, securityGuard, rateLimit,
  toggleFollowMaker, getFollowCounts, pushNotification,
  safeParseJson, json, readJson
} = require("../_lib");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "follow-ip", max: 60, windowSec: 60 });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Follow API is not configured on this server." });

  try {
    const u = await sessionUser(req);

    if (req.method === "GET") {
      const target = String(new URL(req.url, "http://x").searchParams.get("username") || "")
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "");
      if (!target) return json(res, 400, { error: "Valid username required." });
      const exists = await kv(["GET", "lfi:user:" + target]);
      if (!exists) return json(res, 404, { error: "Maker not found." });
      const counts = await getFollowCounts(target, u);
      return json(res, 200, Object.assign({ username: target }, counts));
    }

    if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
    if (!u) return json(res, 401, { error: "Sign in to follow makers." });
    const me = await getUserByUsername(u);
    if (!isFounder(me) && !(await rateLimit("follow-user:" + u, 30, 3600))) {
      return json(res, 429, { error: "Too many follow actions. Please try again later." });
    }

    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
    const target = String(b.targetUsername || b.username || "")
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "");
    if (!target) return json(res, 400, { error: "Valid target username required." });
    if (target === u) return json(res, 400, { error: "You cannot follow yourself." });

    const targetUser = safeParseJson(await kv(["GET", "lfi:user:" + target]), null);
    if (!targetUser) return json(res, 404, { error: "Maker profile not found." });

    const result = await toggleFollowMaker(target, u);
    if (result && result.following) {
      await pushNotification(target, {
        title: "@" + u + " started following you",
        body: "They will be notified in-app when you launch a new tool on LookForIt.",
        type: "follow",
        link: "/u/" + encodeURIComponent(u) + "/",
      });
    }
    return json(res, 200, Object.assign({ ok: true, targetUsername: target }, result));
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
