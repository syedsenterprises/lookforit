const {
  CONSENT_VERSION, kv, kvConfig, hashPassword, verifyPassword,
  createSession, sessionUser, destroySession, destroyAllUserSessions,
  setSessionCookie, clearSessionCookie, rateLimit, securityGuard,
  isLockedOut, recordFailure, clearFailures, isBotHoneypot,
  pushNotification, exportUserData, eraseUserData,
  stripPrivateUser, safeParseJson, json, readJson
} = require("./_lib");

module.exports = async (req, res) => {
  const action = new URL(req.url, "http://x").searchParams.get("action");
  const guard = await securityGuard(req, res, { rateKey: "auth-ip", max: 60, windowSec: 3600 });
  if (!guard.ok) return;
  const ip = guard.ip;

  if (!kvConfig()) {
    if (action === "me") return json(res, 200, { user: null, storageConfigured: false });
    return json(res, 503, { error: "Accounts are not configured yet on this server." });
  }

  try {
    if (action === "me") {
      const u = await sessionUser(req);
      if (!u) return json(res, 200, { user: null, storageConfigured: true });
      const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
      if (!user) return json(res, 200, { user: null, storageConfigured: true });
      return json(res, 200, { user: stripPrivateUser(user), storageConfigured: true });
    }

    // DPDP Act (India): Right to Access / Data Portability
    if (action === "export") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      if (!(await rateLimit("export:" + u, 10, 3600))) {
        return json(res, 429, { error: "Too many export requests. Please try again later." });
      }
      const data = await exportUserData(u);
      if (!data) return json(res, 404, { error: "Account not found." });
      res.setHeader("Content-Disposition", 'attachment; filename="lookforit-data-' + u + '.json"');
      return json(res, 200, data);
    }

    if (action === "logout") {
      if (req.method !== "POST") return json(res, 405, { error: "POST only" });
      await destroySession(req);
      clearSessionCookie(res, req);
      return json(res, 200, { ok: true });
    }

    if (req.method !== "POST") return json(res, 405, { error: "POST only" });

    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON payload." }); }

    if (isBotHoneypot(b)) {
      return json(res, 400, { error: "Request blocked." });
    }

    if (action === "signup") {
      if (!(await rateLimit("signup:" + ip, 10, 3600))) {
        return json(res, 429, { error: "Too many sign-up attempts from this network. Try again in an hour." });
      }
      const username = String(b.username || "").toLowerCase().trim();
      const email = String(b.email || "").toLowerCase().trim();
      const password = String(b.password || "");
      if (b.consent !== true) {
        return json(res, 400, { error: "Please accept the Privacy Policy consent to create an account (DPDP Act, 2023)." });
      }
      if (!/^[a-z0-9_]{3,24}$/.test(username)) {
        return json(res, 400, { error: "Username must be 3–24 characters using letters, numbers, or underscores." });
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return json(res, 400, { error: "Please enter a valid email address." });
      }
      if (password.length < 8 || password.length > 200) {
        return json(res, 400, { error: "Password must be 8–200 characters long." });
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
        consent: { accepted: true, version: CONSENT_VERSION, at: new Date().toISOString() },
        role: "user",
        createdAt: new Date().toISOString(),
        passSalt: salt,
        passHash: hash,
      };
      await kv(["SET", "lfi:user:" + username, JSON.stringify(user)]);
      await kv(["SET", "lfi:email:" + email, username]);
      await pushNotification(username, {
        title: "Welcome to LookForIt",
        body: "Your maker account is active. You can export or delete all your data anytime from Settings.",
        type: "welcome",
        link: "/dashboard/#settings",
      });
      // Session fixation protection: destroy any pre-existing session cookie
      await destroySession(req);
      const token = await createSession(username);
      setSessionCookie(res, token, req);
      return json(res, 200, { ok: true, user: stripPrivateUser(user) });
    }

    if (action === "login") {
      const id = String(b.id || "").toLowerCase().trim();
      const password = String(b.password || "");
      if (!id || !password) return json(res, 400, { error: "Email/username and password are required." });

      const lockAccountKey = "login-acct:" + id;
      const lockIpKey = "login-ip:" + ip;
      if ((await isLockedOut(lockAccountKey)) || (await isLockedOut(lockIpKey))) {
        res.setHeader("Retry-After", "900");
        return json(res, 429, { error: "Account temporarily locked due to repeated failed attempts. Try again in 15 minutes." });
      }

      const username = id.includes("@") ? await kv(["GET", "lfi:email:" + id]) : id;
      const user = username ? safeParseJson(await kv(["GET", "lfi:user:" + username]), null) : null;
      if (!user || !verifyPassword(password, user.passSalt, user.passHash)) {
        await recordFailure(lockAccountKey, 5, 900, 900);
        await recordFailure(lockIpKey, 15, 900, 900);
        return json(res, 401, { error: "Invalid username/email or password." });
      }

      await clearFailures(lockAccountKey);
      // Session fixation protection: revoke any pre-existing session before creating a fresh token
      await destroySession(req);
      const token = await createSession(user.username);
      setSessionCookie(res, token, req);
      return json(res, 200, { ok: true, user: stripPrivateUser(user) });
    }

    if (action === "change_password") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      if (!(await rateLimit("pw:" + u, 10, 3600))) {
        return json(res, 429, { error: "Too many password change attempts. Try again later." });
      }
      const current = String(b.currentPassword || "");
      const next = String(b.newPassword || "");
      if (next.length < 8 || next.length > 200) {
        return json(res, 400, { error: "New password must be 8–200 characters." });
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

    // DPDP Act (India): Right to Erasure — deletes ALL user data (profile, posts, sessions, notifications, scrubs submissions)
    if (action === "delete_account") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      const password = String(b.password || "");
      const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
      if (!user || !verifyPassword(password, user.passSalt, user.passHash)) {
        return json(res, 401, { error: "Password confirmation failed." });
      }
      const erased = await eraseUserData(u, user.email);
      clearSessionCookie(res, req);
      return json(res, 200, { ok: true, erased });
    }

    return json(res, 400, { error: "Unknown action." });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
