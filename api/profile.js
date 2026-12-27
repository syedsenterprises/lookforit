const { kv, kvConfig, sessionUser, listSubmissions, json, readJson } = require("./_lib");
module.exports = async (req, res) => {
  if (!kvConfig()) return json(res, 503, { error: "Profiles not configured yet (KV env vars missing)." });
  if (req.method === "POST") {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
    const user = JSON.parse(await kv(["GET", "lfi:user:" + u]));
    user.name = String(b.name || user.name).slice(0, 60);
    user.bio = String(b.bio || "").slice(0, 500);
    user.website = /^https?:\/\//.test(b.website || "") ? b.website.slice(0, 200) : "";
    user.socials = { x: String((b.socials || {}).x || "").slice(0, 100), github: String((b.socials || {}).github || "").slice(0, 100) };
    await kv(["SET", "lfi:user:" + u, JSON.stringify(user)]);
    const { passHash, passSalt, email, ...pub } = user;
    return json(res, 200, { ok: true, user: pub });
  }
  const username = String(new URL(req.url, "http://x").searchParams.get("username") || "").toLowerCase();
  const raw = username && await kv(["GET", "lfi:user:" + username]);
  if (!raw) return json(res, 404, { error: "Profile not found." });
  const { passHash, passSalt, email, ...pub } = JSON.parse(raw);
  const all = (await listSubmissions(200)) || [];
  const products = all.filter(s => s.username === username).map(({ email, description, ...p }) => p);
  return json(res, 200, { profile: pub, products });
};
