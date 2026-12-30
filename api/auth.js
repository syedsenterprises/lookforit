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
const {
  generateBase32Secret, encryptSecret, generateBackupCodes, buildOtpauthUri,
  isUserTwoFactorEnabled, savePendingTwoFactorSecret, getPendingTwoFactorSecret,
  deletePendingTwoFactorSecret, verifyUserTotpWithReplay, verifyUserSecondFactor,
  createLoginChallenge, getLoginChallenge, deleteLoginChallenge,
} = require("./_user_2fa");
const { renderQrSvg } = require("./_qr");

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

      // Milestone 15: if user enabled authenticator 2FA, require valid TOTP or backup code before issuing session
      if (isUserTwoFactorEnabled(user)) {
        const inlineCode = b.totp !== undefined ? b.totp : b.code;
        if (inlineCode !== undefined && String(inlineCode).trim() !== "") {
          const v2 = await verifyUserSecondFactor(user.username, user, inlineCode);
          if (!v2.ok) {
            const f = await recordFailure(lockAccountKey, 5, 900, 900);
            await recordFailure(lockIpKey, 15, 900, 900);
            if (f.locked) {
              res.setHeader("Retry-After", "900");
              return json(res, 429, { error: "Account temporarily locked due to repeated failed attempts. Try again in 15 minutes." });
            }
            return json(res, 401, {
              error: v2.reason === "replayed_totp"
                ? "Authenticator code already used. Wait for the next 30-second code."
                : "Invalid or expired authenticator code (or backup code).",
            });
          }
          if (v2.backupCodeUsed) {
            await kv(["SET", "lfi:user:" + user.username, JSON.stringify(user)]);
            await pushNotification(user.username, {
              title: "Backup code used to sign in",
              body: "A one-time backup code was used (" + v2.backupCodesRemaining + " remaining). Regenerate codes in Settings if running low.",
              type: "security",
              link: "/dashboard/#settings",
            });
          }
          await clearFailures(lockAccountKey);
          await destroySession(req);
          const token = await createSession(user.username);
          setSessionCookie(res, token, req);
          return json(res, 200, {
            ok: true,
            user: stripPrivateUser(user),
            usedBackupCode: Boolean(v2.backupCodeUsed),
          });
        }
        // Standard 2-step flow: return short-lived challenge token; NO session cookie yet!
        const challengeToken = await createLoginChallenge(user.username, id);
        return json(res, 200, {
          ok: true,
          twoFactorRequired: true,
          challengeToken,
          message: "Enter the 6-digit code from your authenticator app or an 8-character backup code.",
        });
      }

      await clearFailures(lockAccountKey);
      // Session fixation protection: revoke any pre-existing session before creating a fresh token
      await destroySession(req);
      const token = await createSession(user.username);
      setSessionCookie(res, token, req);
      return json(res, 200, { ok: true, user: stripPrivateUser(user) });
    }

    if (action === "login_2fa") {
      const challengeToken = String(b.challengeToken || "").trim();
      const code = String(b.code !== undefined ? b.code : (b.totp || "")).trim();
      if (!challengeToken || !code) {
        return json(res, 400, { error: "Verification challenge and 2FA code are required." });
      }
      const chal = await getLoginChallenge(challengeToken);
      if (!chal || !chal.username) {
        return json(res, 401, { error: "2FA login session expired. Please sign in again with your password." });
      }
      const lockAccountKey = "login-acct:" + (chal.loginId || chal.username);
      const lockIpKey = "login-ip:" + ip;
      if ((await isLockedOut(lockAccountKey)) || (await isLockedOut(lockIpKey))) {
        await deleteLoginChallenge(challengeToken);
        res.setHeader("Retry-After", "900");
        return json(res, 429, { error: "Account temporarily locked due to repeated failed attempts. Try again in 15 minutes." });
      }
      const user = await getUserByUsername(chal.username);
      if (!user || !isUserTwoFactorEnabled(user)) {
        await deleteLoginChallenge(challengeToken);
        return json(res, 401, { error: "2FA login session is no longer valid. Please sign in again." });
      }

      const v2 = await verifyUserSecondFactor(user.username, user, code);
      if (!v2.ok) {
        const f = await recordFailure(lockAccountKey, 5, 900, 900);
        await recordFailure(lockIpKey, 15, 900, 900);
        if (f.locked) {
          await deleteLoginChallenge(challengeToken);
          res.setHeader("Retry-After", "900");
          return json(res, 429, { error: "Account temporarily locked due to repeated failed attempts. Try again in 15 minutes." });
        }
        return json(res, 401, {
          error: v2.reason === "replayed_totp"
            ? "Authenticator code already used. Wait for the next 30-second code."
            : "Invalid or expired authenticator code (or backup code).",
        });
      }

      await deleteLoginChallenge(challengeToken);
      if (v2.backupCodeUsed) {
        await kv(["SET", "lfi:user:" + user.username, JSON.stringify(user)]);
        await pushNotification(user.username, {
          title: "Backup code used to sign in",
          body: "A one-time backup code was used (" + v2.backupCodesRemaining + " remaining). Regenerate codes in Settings if running low.",
          type: "security",
          link: "/dashboard/#settings",
        });
      }
      await clearFailures(lockAccountKey);
      await destroySession(req);
      const token = await createSession(user.username);
      setSessionCookie(res, token, req);
      return json(res, 200, {
        ok: true,
        user: stripPrivateUser(user),
        usedBackupCode: Boolean(v2.backupCodeUsed),
      });
    }

    if (action === "totp_setup") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      const user = await getUserByUsername(u);
      if (!user) return json(res, 401, { error: "Sign in first." });
      if (isUserTwoFactorEnabled(user)) {
        return json(res, 409, { error: "Authenticator 2FA is already enabled on your account." });
      }
      if (!isFounder(user) && !(await rateLimit("2fa-setup:" + u, 10, 3600))) {
        return json(res, 429, { error: "Too many 2FA setup requests. Please try again later." });
      }
      const secret = generateBase32Secret(20);
      await savePendingTwoFactorSecret(u, secret);
      const otpauthUri = buildOtpauthUri(u, secret);
      const qrSvg = renderQrSvg(otpauthUri, { size: 200, margin: 4 });
      return json(res, 200, {
        ok: true,
        secret,
        otpauthUri,
        qrSvg,
        expiresInSec: 600,
      });
    }

    if (action === "totp_enable") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      const user = await getUserByUsername(u);
      if (!user) return json(res, 401, { error: "Sign in first." });
      if (isUserTwoFactorEnabled(user)) {
        return json(res, 409, { error: "Authenticator 2FA is already enabled." });
      }
      const lockKey = "2fa-op:" + u;
      if (await isLockedOut(lockKey)) {
        res.setHeader("Retry-After", "900");
        return json(res, 429, { error: "Too many failed 2FA attempts. Locked for 15 minutes." });
      }
      const pendingSecret = await getPendingTwoFactorSecret(u);
      if (!pendingSecret) {
        return json(res, 400, { error: "No pending 2FA setup found (or it expired). Click Enable authenticator 2FA again." });
      }
      const code = String(b.code || b.totp || "").replace(/\s+/g, "");
      const tv = await verifyUserTotpWithReplay(u, pendingSecret, code);
      if (!tv.ok) {
        const f = await recordFailure(lockKey, 5, 900, 900);
        if (f.locked) {
          res.setHeader("Retry-After", "900");
          return json(res, 429, { error: "Too many failed 2FA attempts. Locked for 15 minutes." });
        }
        return json(res, 401, { error: "Invalid or expired 6-digit authenticator code. Double-check your device clock and try again." });
      }

      const { plaintext, hashed } = generateBackupCodes(8);
      user.twoFactor = {
        enabled: true,
        secretEnc: encryptSecret(pendingSecret),
        enabledAt: new Date().toISOString(),
        backupCodeHashes: hashed,
      };
      user.updatedAt = new Date().toISOString();
      await kv(["SET", "lfi:user:" + u, JSON.stringify(user)]);
      await deletePendingTwoFactorSecret(u);
      await clearFailures(lockKey);
      await pushNotification(u, {
        title: "Authenticator 2FA enabled",
        body: "Two-factor authentication is now active on your account. Save your 8 one-time backup codes securely.",
        type: "security",
        link: "/dashboard/#settings",
      });
      return json(res, 200, {
        ok: true,
        backupCodes: plaintext,
        user: stripPrivateUser(user),
      });
    }

    if (action === "totp_disable") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      const user = await getUserByUsername(u);
      if (!user) return json(res, 401, { error: "Sign in first." });
      if (!isUserTwoFactorEnabled(user)) {
        return json(res, 400, { error: "Authenticator 2FA is not currently enabled." });
      }
      const lockKey = "2fa-op:" + u;
      if (await isLockedOut(lockKey)) {
        res.setHeader("Retry-After", "900");
        return json(res, 429, { error: "Too many failed 2FA attempts. Locked for 15 minutes." });
      }
      const password = String(b.password || "");
      const code = String(b.code || b.totp || "").trim();
      if (!verifyPassword(password, user.passSalt, user.passHash)) {
        const f = await recordFailure(lockKey, 5, 900, 900);
        if (f.locked) { res.setHeader("Retry-After", "900"); return json(res, 429, { error: "Too many failed attempts. Locked for 15 minutes." }); }
        return json(res, 401, { error: "Password is incorrect." });
      }
      const v2 = await verifyUserSecondFactor(u, user, code);
      if (!v2.ok) {
        const f = await recordFailure(lockKey, 5, 900, 900);
        if (f.locked) { res.setHeader("Retry-After", "900"); return json(res, 429, { error: "Too many failed attempts. Locked for 15 minutes." }); }
        return json(res, 401, { error: "Valid authenticator code or unused backup code required to disable 2FA." });
      }
      delete user.twoFactor;
      user.updatedAt = new Date().toISOString();
      await kv(["SET", "lfi:user:" + u, JSON.stringify(user)]);
      await deletePendingTwoFactorSecret(u);
      await clearFailures(lockKey);
      await pushNotification(u, {
        title: "Authenticator 2FA disabled",
        body: "Two-factor authentication and old backup codes were removed from your account.",
        type: "security",
        link: "/dashboard/#settings",
      });
      return json(res, 200, { ok: true, user: stripPrivateUser(user) });
    }

    if (action === "totp_regenerate_backups") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      const user = await getUserByUsername(u);
      if (!user) return json(res, 401, { error: "Sign in first." });
      if (!isUserTwoFactorEnabled(user)) {
        return json(res, 400, { error: "Enable authenticator 2FA first." });
      }
      const lockKey = "2fa-op:" + u;
      if (await isLockedOut(lockKey)) {
        res.setHeader("Retry-After", "900");
        return json(res, 429, { error: "Too many failed 2FA attempts. Locked for 15 minutes." });
      }
      const password = String(b.password || "");
      const code = String(b.code || b.totp || "").trim();
      if (!verifyPassword(password, user.passSalt, user.passHash)) {
        const f = await recordFailure(lockKey, 5, 900, 900);
        if (f.locked) { res.setHeader("Retry-After", "900"); return json(res, 429, { error: "Too many failed attempts. Locked for 15 minutes." }); }
        return json(res, 401, { error: "Password is incorrect." });
      }
      const v2 = await verifyUserSecondFactor(u, user, code);
      if (!v2.ok) {
        const f = await recordFailure(lockKey, 5, 900, 900);
        if (f.locked) { res.setHeader("Retry-After", "900"); return json(res, 429, { error: "Too many failed attempts. Locked for 15 minutes." }); }
        return json(res, 401, { error: "Valid authenticator code or unused backup code required." });
      }
      const { plaintext, hashed } = generateBackupCodes(8);
      user.twoFactor.backupCodeHashes = hashed;
      user.updatedAt = new Date().toISOString();
      await kv(["SET", "lfi:user:" + u, JSON.stringify(user)]);
      await clearFailures(lockKey);
      await pushNotification(u, {
        title: "2FA backup codes regenerated",
        body: "Your previous backup codes are now invalid. Save your 8 new one-time codes safely.",
        type: "security",
        link: "/dashboard/#settings",
      });
      return json(res, 200, { ok: true, backupCodes: plaintext, user: stripPrivateUser(user) });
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
      if (isUserTwoFactorEnabled(user)) {
        const v2 = await verifyUserSecondFactor(u, user, b.totp || b.code || "");
        if (!v2.ok) {
          return json(res, 401, {
            error: v2.reason === "missing_code"
              ? "Enter your 6-digit authenticator code (or backup code) to change your password."
              : "Invalid or expired authenticator code.",
            twoFactorRequired: true,
          });
        }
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

    // DPDP Act (India): Right to Erasure — deletes ALL user data (profile, 2FA secrets, posts, sessions, notifications, scrubs submissions)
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
