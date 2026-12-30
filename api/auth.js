const {
  CONSENT_VERSION, kv, kvConfig, hashPassword, verifyPassword,
  createSession, sessionUser, destroySession, destroyAllUserSessions,
  setSessionCookie, clearSessionCookie, rateLimit, securityGuard,
  isLockedOut, recordFailure, clearFailures, isBotHoneypot,
  pushNotification, exportUserData, eraseUserData,
  isFounder, isEmailVerified, getUserByUsername,
  createEmailVerifyToken, consumeEmailVerifyToken,
  stripPrivateUser, safeParseJson, json, readJson
} = require("./_lib");
const { sendVerificationEmail } = require("./_email");
const { resolveBadgesForUser } = require("./_badges");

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
      const pub = stripPrivateUser(user);
      pub.badges = await resolveBadgesForUser(u);
      return json(res, 200, { user: pub, storageConfigured: true });
    }

    // DPDP Act (India): Right to Access / Data Portability
    if (action === "export") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      const uObj = await getUserByUsername(u);
      if (!isFounder(uObj) && !(await rateLimit("export:" + u, 10, 3600))) {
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
      // Security: role is ALWAYS hardcoded to "user" on signup — never self-assignable!
      const user = {
        username,
        email,
        emailVerified: false,
        emailVerifiedAt: null,
        pendingEmail: "",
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
      await kv(["SADD", "lfi:users", username]);

      // Send signed 24h single-use verification email (never log token or fail signup if provider is down)
      let verificationSent = false;
      try {
        const verifyTok = await createEmailVerifyToken(username, email, "signup");
        if (verifyTok) {
          const mailRes = await sendVerificationEmail(req, {
            to: email,
            name: user.name,
            token: verifyTok,
            purpose: "signup",
          });
          verificationSent = Boolean(mailRes && mailRes.ok);
        }
      } catch (e) {
        verificationSent = false;
      }

      await pushNotification(username, {
        title: "Verify your email to unlock submissions",
        body: verificationSent
          ? "We sent a 24-hour verification link to " + email + ". Verify to submit tools, post, comment, upvote, and buy upgrades."
          : "Please verify your email from the dashboard banner to unlock tool submissions and community actions.",
        type: "welcome",
        link: "/dashboard/",
      });
      // Session fixation protection: destroy any pre-existing session cookie
      await destroySession(req);
      const token = await createSession(username);
      setSessionCookie(res, token, req);
      return json(res, 200, { ok: true, user: stripPrivateUser(user), verificationSent });
    }

    if (action === "verify_email") {
      const consumed = await consumeEmailVerifyToken(b.token);
      if (!consumed.ok) {
        return json(res, 400, { error: consumed.error, expired: Boolean(consumed.expired) });
      }
      const rec = consumed.rec;
      const user = await getUserByUsername(rec.username);
      if (!user) {
        return json(res, 404, { error: "Account not found for this verification link." });
      }

      const nowIso = new Date().toISOString();
      if (rec.purpose === "email_change") {
        const newEmail = String(rec.email || "").toLowerCase().trim();
        const ownerOfNew = await kv(["GET", "lfi:email:" + newEmail]);
        if (ownerOfNew && ownerOfNew !== user.username) {
          return json(res, 409, { error: "That email address is already registered to another account." });
        }
        if (user.pendingEmail && user.pendingEmail.toLowerCase() !== newEmail) {
          return json(res, 400, { error: "This verification link was superseded by a newer email change request." });
        }
        const oldEmail = String(user.email || "").toLowerCase().trim();
        if (oldEmail && oldEmail !== newEmail) {
          await kv(["DEL", "lfi:email:" + oldEmail]);
        }
        await kv(["SET", "lfi:email:" + newEmail, user.username]);
        user.email = newEmail;
        user.pendingEmail = "";
        user.emailVerified = true;
        user.emailVerifiedAt = nowIso;
        user.updatedAt = nowIso;
        await kv(["SET", "lfi:user:" + user.username, JSON.stringify(user)]);
        await pushNotification(user.username, {
          title: "Email address updated",
          body: "Your new email (" + newEmail + ") is now verified and active on your account.",
          type: "security",
          link: "/dashboard/#settings",
        });
        return json(res, 200, {
          ok: true,
          purpose: "email_change",
          emailVerified: true,
          message: "Your new email address is verified and now active.",
        });
      }

      // Standard signup verification
      if (String(user.email || "").toLowerCase().trim() !== String(rec.email || "").toLowerCase().trim()) {
        return json(res, 400, { error: "This verification link does not match the current email on the account." });
      }
      user.emailVerified = true;
      user.emailVerifiedAt = nowIso;
      user.updatedAt = nowIso;
      await kv(["SET", "lfi:user:" + user.username, JSON.stringify(user)]);
      await pushNotification(user.username, {
        title: "Email verified",
        body: "Your account is verified. Tool submissions, community posts, comments, upvotes, and upgrades are now unlocked.",
        type: "success",
        link: "/dashboard/",
      });
      return json(res, 200, {
        ok: true,
        purpose: "signup",
        emailVerified: true,
        message: "Email verified! Submissions and community actions are now unlocked.",
      });
    }

    if (action === "resend_verification") {
      const authedUsername = await sessionUser(req);
      let user = null;
      if (authedUsername) {
        user = await getUserByUsername(authedUsername);
      } else {
        const lookupEmail = String(b.email || "").toLowerCase().trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(lookupEmail)) {
          return json(res, 400, { error: "Please enter a valid email address." });
        }
        const uname = await kv(["GET", "lfi:email:" + lookupEmail]);
        if (uname) user = await getUserByUsername(uname);
        // Also support resending for a pending email change without enumerating users
        if (!user) {
          if (!(await rateLimit("verify-resend-ip:" + ip, 10, 3600))) {
            res.setHeader("Retry-After", "3600");
            return json(res, 429, { error: "Too many verification email requests. Please try again in an hour." });
          }
          return json(res, 200, {
            ok: true,
            message: "If an unverified account exists for that email, a fresh verification link has been sent.",
          });
        }
      }

      if (!user) return json(res, 401, { error: "Sign in first." });

      const hasPendingChange = Boolean(user.pendingEmail && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user.pendingEmail));
      if (isEmailVerified(user) && !hasPendingChange) {
        return json(res, 200, { ok: true, alreadyVerified: true, message: "Your email is already verified." });
      }

      // Max 3 verification emails per hour per account (exempt for founder)
      if (!isFounder(user) && !(await rateLimit("verify-resend:" + user.username, 3, 3600))) {
        res.setHeader("Retry-After", "3600");
        return json(res, 429, { error: "Resend limit reached (max 3 per hour). Please check your inbox and spam folder, or try again later." });
      }

      const targetEmail = hasPendingChange ? user.pendingEmail : user.email;
      const purpose = hasPendingChange ? "email_change" : "signup";
      const verifyTok = await createEmailVerifyToken(user.username, targetEmail, purpose);
      const mailRes = await sendVerificationEmail(req, {
        to: targetEmail,
        name: user.name,
        token: verifyTok,
        purpose,
      });
      if (!mailRes.ok) {
        return json(res, mailRes.configured === false ? 503 : 502, {
          error: mailRes.configured === false
            ? "Email sending is not configured on this server yet."
            : "Could not send verification email right now. Please try again shortly.",
        });
      }
      return json(res, 200, {
        ok: true,
        sent: true,
        purpose,
        message: "Verification email sent. Check your inbox (and spam folder) for a fresh 24-hour link.",
      });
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
      const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
      if (!user) return json(res, 401, { error: "Sign in first." });
      if (!isFounder(user) && !(await rateLimit("pw:" + u, 10, 3600))) {
        return json(res, 429, { error: "Too many password change attempts. Try again later." });
      }
      const current = String(b.currentPassword || "");
      const next = String(b.newPassword || "");
      if (next.length < 8 || next.length > 200) {
        return json(res, 400, { error: "New password must be 8–200 characters." });
      }
      if (!verifyPassword(current, user.passSalt, user.passHash)) {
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
