const {
  kv, kvConfig, sessionUser, listUserSubmissions, listUserPosts, enrichPosts,
  stripPrivateUser, safeParseJson, json, readJson
} = require("./_lib");

module.exports = async (req, res) => {
  if (!kvConfig()) {
    return json(res, 503, { error: "Profiles not configured yet: add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN on Vercel." });
  }
  if (req.method === "POST") {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });
    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
    const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
    if (!user) return json(res, 404, { error: "User not found." });

    user.name = String(b.name || user.name).trim().slice(0, 60) || user.username;
    user.bio = String(b.bio || "").trim().slice(0, 500);
    user.website = /^https?:\/\//.test(String(b.website || "").trim()) ? String(b.website).trim().slice(0, 200) : "";
    user.socials = {
      x: String((b.socials || {}).x || "").trim().slice(0, 100),
      github: String((b.socials || {}).github || "").trim().slice(0, 100),
    };
    if (typeof b.emailUpdates === "boolean") {
      user.prefs = Object.assign({}, user.prefs || {}, { emailUpdates: b.emailUpdates });
    }
    user.updatedAt = new Date().toISOString();
    await kv(["SET", "lfi:user:" + u, JSON.stringify(user)]);
    return json(res, 200, { ok: true, user: stripPrivateUser(user) });
  }

  const username = String(new URL(req.url, "http://x").searchParams.get("username") || "").toLowerCase().trim();
  const user = username ? safeParseJson(await kv(["GET", "lfi:user:" + username]), null) : null;
  if (!user) return json(res, 404, { error: "Profile not found." });
  const { email, ...pub } = stripPrivateUser(user);
  const viewer = await sessionUser(req);
  const [products, allUserPosts] = await Promise.all([
    listUserSubmissions(username),
    listUserPosts(username),
  ]);
  const approvedPosts = allUserPosts.filter((p) => p && p.status === "approved");
  const posts = await enrichPosts(approvedPosts, viewer);
  return json(res, 200, {
    profile: pub,
    products: products.map(({ email, description, ...p }) => p),
    posts,
  });
};
