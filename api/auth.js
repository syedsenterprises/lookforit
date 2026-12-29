const {
  kv, kvConfig, hashPassword, verifyPassword,
  createSession, sessionUser, destroySession, destroyAllUserSessions,
  setSessionCookie, clearSessionCookie, rateLimit,
  pushNotification, stripPrivateUser, safeParseJson, json, readJson
} = require("./_lib");

module.exports = async (req, res) => {
  const action = new URL(req.url, "http://x").searchParams.get("action");

  if (!kvConfig()) {
    if (action === "me") return json(res, 200, { user: null, storageConfigured: false });
    return json(res, 503, { error: "Accounts are not configured yet: add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN on Vercel." });
  }

  if (action === "me") {
    const u = await sessionUser(req);
    if (!u) return json(res, 200, { user: null, storageConfigured: true });
    const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
    if (!user) return json(res, 200, { user: null, storageConfigured: true });
    return json(res, 200, { user: stripPrivateUser(user), storageConfigured: true });
  }

  if (action === "logout") {
    await destroySession(req);
    clearSessionCookie(res, req);
    return json(res, 200, { ok: true });
  }

  if (req.method !== "POST") return json(res, 405, { error: "POST only" });

  let b;
  try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }

  const ip = (req.headers["x-forwarded-for"] || req.socket && req.socket.remoteAddress || "unknown").split(",")[0].trim();
  if (!(await rateLimit("auth:" + ip, 30, 3600))) {
    return json(res, 429, { error: "Too many attempts. Please try again in an hour." });
  }

  if (action === "signup") {
    const username = String(b.username || "").toLowerCase().trim();
    const email = String(b.email || "").toLowerCase().trim();
    const password = String(b.password || "");
    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      return json(res, 400, { error: "Username must be 3–24 characters using letters, numbers, or underscores." });
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return json(res, 400, { error: "Please enter a valid email address." });
    }
    if (password.length < 8 || password.length > 200) {
      return json(res, 400, { error: "Password must be at least 8 characters." });
    }
    if (await kv(["GET", "lfi:user:" + username])) return json(res, 409, { error: "Username is already taken." });
    if (await kv(["GET", "lfi:email:" + email])) return json(res, 409, { error: "Email is already registered." });

    const { salt, hash } = hashPassword(password);
    const user = {
      username,
      email,
      name: String(b.name || username).trim().slice(0, 60) || username,
      bio: "",
      website: "",
      socials: { x: "", github: "" },
      prefs: { emailUpdates: true },
      role: "user",
      createdAt: new Date().toISOString(),
      passSalt: salt,
      passHash: hash,
    };
    await kv(["SET", "lfi:user:" + username, JSON.stringify(user)]);
    await kv(["SET", "lfi:email:" + email, username]);
    await pushNotification(username, {
      title: "Welcome to LookForIt",
      body: "Your maker account is active. Submit your first tool free with the LookForIt badge or manage your profile anytime.",
      type: "welcome",
      link: "/submit/",
    });
    const token = await createSession(username);
    setSessionCookie(res, token, req);
    return json(res, 200, { ok: true, user: stripPrivateUser(user) });
  }

  if (action === "login") {
    const id = String(b.id || "").toLowerCase().trim();
    const password = String(b.password || "");
    if (!id || !password) return json(res, 400, { error: "Email/username and password are required." });
    const username = id.includes("@") ? await kv(["GET", "lfi:email:" + id]) : id;
    const user = username ? safeParseJson(await kv(["GET", "lfi:user:" + username]), null) : null;
    if (!user || !verifyPassword(password, user.passSalt, user.passHash)) {
      return json(res, 401, { error: "Invalid username/email or password." });
    }
    const token = await createSession(user.username);
    setSessionCookie(res, token, req);
    return json(res, 200, { ok: true, user: stripPrivateUser(user) });
  }

  if (action === "change_password") {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });
    const current = String(b.currentPassword || "");
    const next = String(b.newPassword || "");
    if (next.length < 8 || next.length > 200) {
      return json(res, 400, { error: "New password must be at least 8 characters." });
    }
    const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
    if (!user || !verifyPassword(current, user.passSalt, user.passHash)) {
      return json(res, 401, { error: "Current password is incorrect." });
    }
    const { salt, hash } = hashPassword(next);
    user.passSalt = salt;
    user.passHash = hash;
    user.passwordChangedAt = new Date().toISOString();
    await kv(["SET", "lfi:user:" + u, JSON.stringify(user)]);
    await destroyAllUserSessions(u);
    const token = await createSession(u);
    setSessionCookie(res, token, req);
    await pushNotification(u, {
      title: "Password updated",
      body: "Your password was changed and other active sessions were signed out.",
      type: "security",
      link: "/dashboard/#settings",
    });
    return json(res, 200, { ok: true });
  }

  if (action === "delete_account") {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });
    const password = String(b.password || "");
    const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
    if (!user || !verifyPassword(password, user.passSalt, user.passHash)) {
      return json(res, 401, { error: "Password confirmation failed." });
    }
    await destroyAllUserSessions(u);
    await kv(["DEL", "lfi:email:" + user.email]);
    await kv(["DEL", "lfi:user:" + u]);
    await kv(["DEL", "lfi:notif:" + u]);
    clearSessionCookie(res, req);
    return json(res, 200, { ok: true });
  }

  return json(res, 400, { error: "Unknown action" });
};
