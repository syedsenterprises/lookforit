const { kv, kvConfig, hashPassword, verifyPassword, createSession, sessionUser, rateLimit, setSessionCookie, json, readJson } = require("./_lib");
module.exports = async (req, res) => {
  if (!kvConfig()) return json(res, 503, { error: "Accounts not configured yet: add Upstash Redis (KV) env vars on Vercel. No fake accounts are created." });
  const action = new URL(req.url, "http://x").searchParams.get("action");
  if (action === "me") {
    const u = await sessionUser(req);
    if (!u) return json(res, 200, { user: null });
    const raw = await kv(["GET", "lfi:user:" + u]);
    if (!raw) return json(res, 200, { user: null });
    const { passHash, passSalt, ...pub } = JSON.parse(raw);
    return json(res, 200, { user: pub });
  }
  if (action === "logout") {
    res.setHeader("Set-Cookie", "lfi_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    return json(res, 200, { ok: true });
  }
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
  const ip = (req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  if (!(await rateLimit("auth:" + ip, 20, 3600))) return json(res, 429, { error: "Too many attempts. Try again in an hour." });
  if (action === "signup") {
    const username = String(b.username || "").toLowerCase().trim();
    if (!/^[a-z0-9_]{3,24}$/.test(username)) return json(res, 400, { error: "Username: 3-24 chars, letters/numbers/underscore." });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email || "")) return json(res, 400, { error: "Invalid email." });
    if (!b.password || b.password.length < 8) return json(res, 400, { error: "Password must be at least 8 characters." });
    if (await kv(["GET", "lfi:user:" + username])) return json(res, 409, { error: "Username taken." });
    if (await kv(["GET", "lfi:email:" + b.email.toLowerCase()])) return json(res, 409, { error: "Email already registered." });
    const { salt, hash } = hashPassword(b.password);
    const user = { username, email: b.email.toLowerCase(), name: String(b.name || username).slice(0, 60),
      bio: "", website: "", socials: {}, role: "user", createdAt: new Date().toISOString(), passSalt: salt, passHash: hash };
    await kv(["SET", "lfi:user:" + username, JSON.stringify(user)]);
    await kv(["SET", "lfi:email:" + user.email, username]);
    setSessionCookie(res, await createSession(username));
    const { passHash, passSalt, ...pub } = user;
    return json(res, 200, { ok: true, user: pub });
  }
  if (action === "login") {
    const id = String(b.id || "").toLowerCase().trim();
    const username = id.includes("@") ? await kv(["GET", "lfi:email:" + id]) : id;
    const raw = username && await kv(["GET", "lfi:user:" + username]);
    if (!raw) return json(res, 401, { error: "Invalid credentials." });
    const user = JSON.parse(raw);
    if (!verifyPassword(String(b.password || ""), user.passSalt, user.passHash)) return json(res, 401, { error: "Invalid credentials." });
    setSessionCookie(res, await createSession(user.username));
    const { passHash, passSalt, ...pub } = user;
    return json(res, 200, { ok: true, user: pub });
  }
  return json(res, 400, { error: "Unknown action" });
};
