const {
  kv, kvPipeline, kvConfig, listSubmissions, listSubmissionsPage, getSubmission, listAllPosts, getPost, savePost,
  listAllQuestions, getQuestion, saveQuestion, notifyFollowersOfLaunch,
  enrichPosts, isSafeEqual, pushNotification, securityGuard, safeParseJson,
  getUserByUsername, isEmailVerified, isFounder, stripPrivateUser,
  isLockedOut, recordFailure, clearFailures, appendAudit, listAuditLog,
  blockIp, unblockIp, listBlockedIps, rateLimit, json, readJson
} = require("./_lib");
const {
  getPayment, savePayment, listAllPayments, getFeaturedSlotStatus, revokeUpgradeFromSubmission
} = require("./_payments");
const {
  emailConfig, publicBaseUrl, escHtml, currentIsoWeekId, sendEmail,
  sendTwoFactorResetEmail,
  getSubscriberByHash, isUnsubscribed, isSuppressed, listNewsletterStats, renderEmailWrap
} = require("./_email");
const {
  ADMIN_SESSION_TTL_SEC, getTotpKey, verifyTotp, createAdminToken, verifyAdminToken,
  getAdminCookieToken, setAdminSessionCookie, clearAdminSessionCookie, isMatchingAdminUiPath
} = require("./_admin_auth");
const { isUserTwoFactorEnabled, deletePendingTwoFactorSecret } = require("./_user_2fa");
const { ADMIN_UI_HTML } = require("./_admin_ui");

const MAX_EMAIL_BATCH = 25;
const ADMIN_LOCK_MAX = 5;
const ADMIN_LOCK_WINDOW_SEC = 900; // 15 min
const ADMIN_LOGIN_RL_MAX = 10; // Hard rate limit: 10 login attempts per 15 min per IP
const ADMIN_LOGIN_RL_WINDOW_SEC = 900;

function sendPlain404(res) {
  res.statusCode = 404;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end("Not Found");
}

function sendAdminHtml(res) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(ADMIN_UI_HTML);
}

async function getActiveCookieSession(req) {
  const tok = getAdminCookieToken(req);
  if (!tok) return { tokenPresent: false, session: null };
  const payload = verifyAdminToken(tok);
  if (!payload) return { tokenPresent: true, session: null };
  if (!kvConfig()) return { tokenPresent: true, session: null };
  const alive = await kv(["GET", "lfi:admin:sess:" + payload.sid]);
  if (!alive) return { tokenPresent: true, session: null };
  return { tokenPresent: true, session: payload };
}

async function verifyPasswordAndTotp(res, ip, lockKey, password, totp) {
  // Hard rate limit specifically on credential verification attempts
  const rlOk = await rateLimit("admin-login:" + ip, ADMIN_LOGIN_RL_MAX, ADMIN_LOGIN_RL_WINDOW_SEC);
  if (!rlOk) {
    res.setHeader("Retry-After", String(ADMIN_LOGIN_RL_WINDOW_SEC));
    json(res, 429, { error: "Too many admin login attempts. Please wait 15 minutes and try again." });
    return { ok: false };
  }

  if (await isLockedOut(lockKey)) {
    res.setHeader("Retry-After", String(ADMIN_LOCK_WINDOW_SEC));
    json(res, 429, { error: "Too many failed admin attempts. Locked for 15 minutes." });
    return { ok: false };
  }

  const pass = process.env.ADMIN_PASSWORD;
  if (!password || !isSafeEqual(password, pass)) {
    const f = await recordFailure(lockKey, ADMIN_LOCK_MAX, ADMIN_LOCK_WINDOW_SEC, ADMIN_LOCK_WINDOW_SEC);
    await appendAudit({
      action: f.locked ? "admin_lockout" : "admin_login_failed",
      target: "admin",
      ip,
      detail: "reason=invalid_password attempt=" + f.attempts,
    });
    if (f.locked) {
      res.setHeader("Retry-After", String(ADMIN_LOCK_WINDOW_SEC));
      json(res, 429, { error: "Too many failed admin attempts. Locked for 15 minutes." });
    } else {
      json(res, 401, { error: "Invalid admin credentials." });
    }
    return { ok: false };
  }

  const cleanTotp = String(totp || "").replace(/\s+/g, "");
  if (!cleanTotp) {
    const f = await recordFailure(lockKey, ADMIN_LOCK_MAX, ADMIN_LOCK_WINDOW_SEC, ADMIN_LOCK_WINDOW_SEC);
    await appendAudit({
      action: f.locked ? "admin_lockout" : "admin_2fa_failed",
      target: "admin",
      ip,
      detail: "reason=missing_totp attempt=" + f.attempts,
    });
    if (f.locked) {
      res.setHeader("Retry-After", String(ADMIN_LOCK_WINDOW_SEC));
      json(res, 429, { error: "Too many failed admin attempts. Locked for 15 minutes." });
    } else {
      json(res, 401, { error: "6-digit authenticator code required." });
    }
    return { ok: false };
  }

  const tv = verifyTotp(cleanTotp);
  if (!tv.configured) {
    json(res, 503, { error: "Admin 2FA (ADMIN_TOTP_SECRET) is not configured on this server. Admin login is disabled until 2FA is enabled." });
    return { ok: false };
  }
  if (!tv.ok) {
    const f = await recordFailure(lockKey, ADMIN_LOCK_MAX, ADMIN_LOCK_WINDOW_SEC, ADMIN_LOCK_WINDOW_SEC);
    await appendAudit({
      action: f.locked ? "admin_lockout" : "admin_2fa_failed",
      target: "admin",
      ip,
      detail: "reason=invalid_totp attempt=" + f.attempts,
    });
    if (f.locked) {
      res.setHeader("Retry-After", String(ADMIN_LOCK_WINDOW_SEC));
      json(res, 429, { error: "Too many failed admin attempts. Locked for 15 minutes." });
    } else {
      json(res, 401, { error: "Invalid or expired authenticator code." });
    }
    return { ok: false };
  }

  // Prevent replay of the same TOTP step within the acceptance window
  const replayOk = await kv(["SET", "lfi:admin:totp_used:" + tv.step, "1", "EX", 120, "NX"]);
  if (!replayOk) {
    const f = await recordFailure(lockKey, ADMIN_LOCK_MAX, ADMIN_LOCK_WINDOW_SEC, ADMIN_LOCK_WINDOW_SEC);
    await appendAudit({
      action: f.locked ? "admin_lockout" : "admin_2fa_replay",
      target: "admin",
      ip,
      detail: "reason=totp_replayed attempt=" + f.attempts,
    });
    if (f.locked) {
      res.setHeader("Retry-After", String(ADMIN_LOCK_WINDOW_SEC));
      json(res, 429, { error: "Too many failed admin attempts. Locked for 15 minutes." });
    } else {
      json(res, 401, { error: "Authenticator code already used. Wait for the next 30-second code." });
    }
    return { ok: false };
  }

  return { ok: true };
}

module.exports = async (req, res) => {
  const reqUrl = new URL(req.url || "/", "http://x");

  // Explicit plain 404 for legacy /admin/ path
  if (reqUrl.searchParams.get("__denied") === "1") {
    return sendPlain404(res);
  }

  // Serve admin UI HTML ONLY on exact constant-time match of ADMIN_PATH
  if (reqUrl.searchParams.has("__ui")) {
    if (req.method !== "GET" && req.method !== "HEAD") return sendPlain404(res);
    const uiParam = reqUrl.searchParams.get("__ui") || "";
    if (!isMatchingAdminUiPath("/" + uiParam + "/")) {
      return sendPlain404(res);
    }
    return sendAdminHtml(res);
  }

  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");

  const guard = await securityGuard(req, res, { rateKey: "admin-ip", max: 60, windowSec: 3600 });
  if (!guard.ok) return;
  const ip = guard.ip;

  const pass = process.env.ADMIN_PASSWORD;
  const totpKey = getTotpKey();
  const lockKey = "admin-lock:" + ip;

  // Read JSON body once for POST requests so logout/login/actions share it cleanly
  let b = null;
  if (req.method === "POST") {
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
  }

  // Logout always clears cookie and revokes server-side session token if present
  if (req.method === "POST" && b && b.action === "logout") {
    const cookieTok = getAdminCookieToken(req);
    const payload = verifyAdminToken(cookieTok);
    if (payload && kvConfig()) {
      await kv(["DEL", "lfi:admin:sess:" + payload.sid]);
      await appendAudit({ action: "admin_logout", target: "admin", ip, detail: "session_revoked" });
    }
    clearAdminSessionCookie(req, res);
    return json(res, 200, { ok: true });
  }

  // Session probe for admin UI (never triggers failure/lockout or leaks secrets)
  if (req.method === "GET" && reqUrl.searchParams.get("action") === "session") {
    const configured = Boolean(pass && totpKey && kvConfig());
    if (!configured) {
      return json(res, 200, {
        ok: true,
        authenticated: false,
        configured: false,
        error: !pass
          ? "Admin panel is not configured on this server."
          : !totpKey
            ? "Admin 2FA (ADMIN_TOTP_SECRET) is not configured on this server. Admin login is disabled until 2FA is enabled."
            : "Database is not configured on this server.",
      });
    }
    const { session } = await getActiveCookieSession(req);
    if (!session) return json(res, 200, { ok: true, authenticated: false, configured: true });
    return json(res, 200, {
      ok: true,
      authenticated: true,
      configured: true,
      expiresAt: new Date(session.exp * 1000).toISOString(),
    });
  }

  // Fail closed when password, TOTP secret, or DB is missing (no password-only fallback)
  if (!pass) {
    return json(res, 503, { error: "Admin panel is not configured on this server." });
  }
  if (!totpKey) {
    return json(res, 503, { error: "Admin 2FA (ADMIN_TOTP_SECRET) is not configured on this server. Admin login is disabled until 2FA is enabled." });
  }
  if (!kvConfig()) {
    return json(res, 503, { error: "Database is not configured on this server." });
  }

  try {
    // Explicit login endpoint: exchanges password + TOTP for 2-hour signed HttpOnly SameSite=Strict cookie
    if (req.method === "POST" && b && b.action === "login") {
      const loginPass = String(b.password !== undefined ? b.password : (req.headers["x-admin-password"] || ""));
      const loginTotp = String(b.totp !== undefined ? b.totp : (req.headers["x-admin-totp"] || ""));
      const verified = await verifyPasswordAndTotp(res, ip, lockKey, loginPass, loginTotp);
      if (!verified.ok) return;

      await clearFailures(lockKey);
      const sess = createAdminToken();
      await kv(["SET", "lfi:admin:sess:" + sess.sid, "1", "EX", ADMIN_SESSION_TTL_SEC]);
      setAdminSessionCookie(req, res, sess.token);
      await appendAudit({ action: "admin_login_ok", target: "admin", ip, detail: "session_issued ttl=" + ADMIN_SESSION_TTL_SEC + "s" });
      return json(res, 200, { ok: true, authenticated: true, expiresAt: sess.expiresAt, ttlSec: ADMIN_SESSION_TTL_SEC });
    }

    // All other admin GET/POST endpoints require either:
    //  (a) a valid, non-expired, non-revoked signed admin session cookie, OR
    //  (b) both x-admin-password AND x-admin-totp headers (password-only is always rejected + counted toward lockout).
    const cookieCheck = await getActiveCookieSession(req);
    if (!cookieCheck.session) {
      const hasPassHeader = req.headers["x-admin-password"] !== undefined;
      const hasTotpHeader = req.headers["x-admin-totp"] !== undefined;
      if (!hasPassHeader && !hasTotpHeader) {
        return json(res, 401, {
          error: cookieCheck.tokenPresent
            ? "Admin session expired or invalid. Please sign in again with password + 2FA."
            : "Admin authentication required (password + 6-digit authenticator code).",
        });
      }
      const verified = await verifyPasswordAndTotp(
        res,
        ip,
        lockKey,
        String(req.headers["x-admin-password"] || ""),
        String(req.headers["x-admin-totp"] || "")
      );
      if (!verified.ok) return;
      await clearFailures(lockKey);
    }

    if (req.method === "POST") {

      // User role & verification management (ONLY way to assign founder role outside DB seed)
      if (b.type === "user") {
        const targetUsername = String(b.username || "").toLowerCase().trim();
        if (!/^[a-z0-9_]{3,24}$/.test(targetUsername)) {
          return json(res, 400, { error: "Valid username required." });
        }
        const targetUser = await getUserByUsername(targetUsername);
        if (!targetUser) return json(res, 404, { error: "User not found." });

        if (b.action === "set_role") {
          const nextRole = b.role === "founder" ? "founder" : b.role === "user" ? "user" : "";
          if (!nextRole) return json(res, 400, { error: "Role must be founder or user." });
          targetUser.role = nextRole;
          targetUser.updatedAt = new Date().toISOString();
          await kv(["SET", "lfi:user:" + targetUsername, JSON.stringify(targetUser)]);
          await kv(["SADD", "lfi:users", targetUsername]);
          await appendAudit({
            action: "user_role_updated",
            target: "@" + targetUsername,
            ip,
            detail: "role=" + nextRole,
          });
          await pushNotification(targetUsername, {
            title: nextRole === "founder" ? "Founder role enabled" : "Account role updated",
            body: nextRole === "founder"
              ? "Your account now displays the Founder badge and is exempt from verification and rate-limit blocks."
              : "Your account role was updated to standard maker.",
            type: "info",
            link: "/u/" + encodeURIComponent(targetUsername) + "/",
          });
          return json(res, 200, { ok: true, username: targetUsername, role: nextRole, isFounder: nextRole === "founder" });
        }

        if (b.action === "set_verified") {
          const nextVerified = Boolean(b.verified);
          targetUser.emailVerified = nextVerified;
          targetUser.emailVerifiedAt = nextVerified ? new Date().toISOString() : null;
          targetUser.updatedAt = new Date().toISOString();
          await kv(["SET", "lfi:user:" + targetUsername, JSON.stringify(targetUser)]);
          await kv(["SADD", "lfi:users", targetUsername]);
          await appendAudit({
            action: "user_verified_updated",
            target: "@" + targetUsername,
            ip,
            detail: "emailVerified=" + nextVerified,
          });
          return json(res, 200, { ok: true, username: targetUsername, emailVerified: isEmailVerified(targetUser) });
        }

        if (b.action === "reset_2fa") {
          const had2fa = isUserTwoFactorEnabled(targetUser);
          delete targetUser.twoFactor;
          targetUser.updatedAt = new Date().toISOString();
          await kv(["SET", "lfi:user:" + targetUsername, JSON.stringify(targetUser)]);
          await deletePendingTwoFactorSecret(targetUsername);
          await appendAudit({
            action: "user_2fa_reset",
            target: "@" + targetUsername,
            ip,
            detail: had2fa ? "2fa_reset_by_admin" : "2fa_pending_cleared",
          });
          await pushNotification(targetUsername, {
            title: "Two-factor authentication reset",
            body: "An administrator reset authenticator 2FA and invalidated old backup codes on your account. You can re-enable 2FA anytime in Settings.",
            type: "security",
            link: "/dashboard/#settings",
          });
          let emailSent = false;
          if (targetUser.email) {
            try {
              const mailRes = await sendTwoFactorResetEmail(req, {
                to: targetUser.email,
                name: targetUser.name || targetUsername,
              });
              emailSent = Boolean(mailRes && mailRes.ok);
            } catch (e) {
              emailSent = false;
            }
          }
          return json(res, 200, { ok: true, username: targetUsername, twoFactorEnabled: false, emailSent });
        }

        return json(res, 400, { error: "Unknown user action." });
      }

      // IP blocking / unblocking
      if (b.type === "ip") {
        const targetIp = String(b.ip || "").replace(/[^a-fA-F0-9.:]/g, "").slice(0, 64);
        if (!targetIp) return json(res, 400, { error: "Valid IP required." });
        if (b.action === "block") {
          await blockIp(targetIp, b.reason || "Blocked via admin panel");
          await appendAudit({ action: "ip_block", target: targetIp, ip, detail: String(b.reason || "") });
          return json(res, 200, { ok: true, blocked: targetIp });
        }
        if (b.action === "unblock") {
          await unblockIp(targetIp);
          await appendAudit({ action: "ip_unblock", target: targetIp, ip, detail: "" });
          return json(res, 200, { ok: true, unblocked: targetIp });
        }
        return json(res, 400, { error: "Unknown IP action." });
      }

      // Community post moderation
      if (b.type === "post") {
        const post = await getPost(String(b.id || "").trim());
        if (!post) return json(res, 404, { error: "Post not found." });
        if (b.action !== "approve" && b.action !== "reject") {
          return json(res, 400, { error: "Post action must be approve or reject." });
        }
        const note = String(b.reason || "").trim().slice(0, 300);
        post.status = b.action === "approve" ? "approved" : "rejected";
        post.moderationNote = note;
        post.updatedAt = new Date().toISOString();
        post.approvedAt = b.action === "approve" ? new Date().toISOString() : null;
        await savePost(post);

        await appendAudit({
          action: "post_" + b.action,
          target: post.id,
          ip,
          detail: "@" + post.username + " — " + post.title.slice(0, 60) + (note ? " | " + note : ""),
        });

        await pushNotification(post.username, {
          title: b.action === "approve" ? "Post approved & live: " + post.title : "Post not approved: " + post.title,
          body: b.action === "approve"
            ? "Your community post is now live on /community/ and your public profile."
            : (note || "Your post did not pass moderation guidelines."),
          type: b.action === "approve" ? "success" : "warning",
          link: b.action === "approve" ? "/community/#post-" + post.id : "/dashboard/#posts",
        });

        return json(res, 200, { ok: true, id: post.id, status: post.status });
      }

      // Payment refund / upgrade revoke handling
      if (b.type === "payment") {
        const orderId = String(b.orderId || "").trim();
        const rec = await getPayment(orderId);
        if (!rec) return json(res, 404, { error: "Payment record not found." });
        if (b.action !== "revoke") return json(res, 400, { error: "Unknown payment action." });
        if (rec.status === "revoked") return json(res, 409, { error: "Payment already revoked." });
        const reason = String(b.reason || "Refunded / revoked by admin").trim().slice(0, 240);

        const sub = await getSubmission(rec.ref);
        if (sub) {
          revokeUpgradeFromSubmission(sub, rec.plan, rec.orderId);
          await kv(["SET", "lfi:sub:" + sub.ref, JSON.stringify(sub)]);
        }

        rec.status = "revoked";
        rec.revokedAt = new Date().toISOString();
        rec.revokeReason = reason;
        await savePayment(rec);

        await appendAudit({
          action: "payment_revoked",
          target: rec.orderId,
          ip,
          detail: "@" + rec.username + " | " + rec.ref + " | " + rec.plan + " | " + reason,
        });

        if (rec.username && rec.username !== "erased_user") {
          await pushNotification(rec.username, {
            title: "Upgrade revoked / refunded: " + rec.planLabel,
            body: rec.toolName + " (" + rec.ref + ") — " + reason + " (Receipt " + rec.receiptNo + ").",
            type: "warning",
            link: "/dashboard/#billing",
          });
        }
        return json(res, 200, { ok: true, orderId: rec.orderId, status: rec.status, submission: sub || null });
      }

      // Newsletter: send weekly digest or one-time launch reminders
      if (b.type === "newsletter") {
        const mailCfg = emailConfig();
        if (!mailCfg) {
          return json(res, 503, { error: "Email provider not configured. Set RESEND_API_KEY and EMAIL_FROM on Vercel." });
        }
        const base = publicBaseUrl(req);

        if (b.action === "send_digest") {
          const digestId = String(b.digestId || currentIsoWeekId()).replace(/[^A-Za-z0-9-]/g, "").slice(0, 24);
          const batchSize = Math.min(Math.max(parseInt(b.batchSize || MAX_EMAIL_BATCH, 10) || MAX_EMAIL_BATCH, 1), MAX_EMAIL_BATCH);
          const cursorKey = "lfi:nl:digest_cursor:" + digestId;
          const targetsKey = "lfi:nl:digest_targets:" + digestId;

          const rawCursor = b.cursor !== undefined ? parseInt(b.cursor, 10) : parseInt((await kv(["GET", cursorKey])) || "0", 10);
          const cursor = Number.isFinite(rawCursor) && rawCursor >= 0 ? rawCursor : 0;

          let targets = safeParseJson(await kv(["GET", targetsKey]), null);
          if (!Array.isArray(targets) || (cursor === 0 && !b.resume)) {
            const members = (await kv(["SMEMBERS", "lfi:nl:confirmed"])) || [];
            targets = Array.isArray(members) ? Array.from(new Set(members)).sort() : [];
            if (targets.length > batchSize) {
              await kv(["SET", targetsKey, JSON.stringify(targets), "EX", 60 * 60 * 24 * 7]);
            }
          }
          const slice = targets.slice(cursor, cursor + batchSize);

          const allSubs = (await listSubmissions(150)) || [];
          const recentLaunches = allSubs
            .filter((s) => /launched|approved|whitelist/i.test(s.status || ""))
            .slice(0, 8);
          const customNote = String(b.note || "").trim().slice(0, 600);
          const subject = String(b.subject || ("LookForIt Weekly — Best New AI Tools & Launches (" + digestId + ")")).trim().slice(0, 140);

          let sent = 0, skipped = 0, failed = 0;

          for (const eh of slice) {
            if ((await isSuppressed(eh)) || (await isUnsubscribed(eh))) { skipped++; continue; }
            const sub = await getSubscriberByHash(eh);
            if (!sub || sub.status !== "confirmed" || !sub.email) { skipped++; continue; }

            // Duplicate send protection (per digestId + subscriber hash)
            const claimed = await kv(["SET", "lfi:digest_sent:" + digestId + ":" + eh, "1", "EX", 60 * 60 * 24 * 90, "NX"]);
            if (!claimed) { skipped++; continue; }

            const unsubUrl = base + "/api/newsletter/?action=unsubscribe&token=" + encodeURIComponent(sub.unsubToken || "");
            const launchRowsHtml = recentLaunches.length
              ? recentLaunches.map((l) => {
                  const link = l.slug ? base + "/p/" + encodeURIComponent(l.slug) + "/" : base + "/queue/";
                  return `<li style="margin:6px 0;"><a href="${escHtml(link)}" style="color:#161614;font-weight:700;text-decoration:none;">${escHtml(l.name)}</a> — ${escHtml(l.tagline || l.category || "")}</li>`;
                }).join("")
              : "<li>Explore 91 indexed AI tools and 20 free browser utilities on LookForIt.xyz.</li>";
            const launchRowsText = recentLaunches.length
              ? recentLaunches.map((l) => `- ${l.name}: ${l.tagline || ""} (${l.slug ? base + "/p/" + l.slug + "/" : base + "/queue/"})`).join("\n")
              : `- Explore 91 indexed AI tools at ${base}/tools/`;

            const r = await sendEmail(mailCfg, {
              to: sub.email,
              subject,
              unsubscribeUrl: unsubUrl,
              text: (customNote ? customNote + "\n\n" : "") + "This week on LookForIt:\n" + launchRowsText + "\n\nBrowse comparisons: " + base + "/compare/\nOne-click unsubscribe: " + unsubUrl,
              html: renderEmailWrap(
                subject,
                `${customNote ? `<p style="line-height:1.6;">${escHtml(customNote)}</p>` : ""}
                <h2 style="font-size:15px;margin:14px 0 8px;">Recent launches &amp; queue highlights</h2>
                <ul style="padding-left:18px;margin:0 0 14px;line-height:1.5;">${launchRowsHtml}</ul>
                <p style="margin:14px 0;"><a href="${escHtml(base)}/compare/" style="color:#c2410c;font-weight:600;">Explore AI tool comparisons &rarr;</a> &middot; <a href="${escHtml(base)}/free-tools/" style="color:#0f766e;font-weight:600;">20 free browser utilities &rarr;</a></p>`,
                unsubUrl
              ),
            });
            if (r.ok) sent++;
            else {
              failed++;
              await kv(["DEL", "lfi:digest_sent:" + digestId + ":" + eh]);
            }
          }

          const nextCursor = cursor + slice.length;
          const hasMore = nextCursor < targets.length;
          if (hasMore) {
            await kv(["SET", cursorKey, String(nextCursor), "EX", 60 * 60 * 24 * 7]);
          } else {
            await kv(["DEL", cursorKey, targetsKey]);
          }

          const record = {
            digestId, subject, sent, skipped, failed,
            batchCount: slice.length, total: targets.length,
            cursor, nextCursor: hasMore ? nextCursor : null, hasMore,
            at: new Date().toISOString(),
          };
          await kv(["LPUSH", "lfi:nl:digests", JSON.stringify(record)]);
          await kv(["LTRIM", "lfi:nl:digests", 0, 49]);
          await appendAudit({ action: "newsletter_digest_sent", target: digestId, ip, detail: `batch=${cursor}-${nextCursor}/${targets.length} sent=${sent} skipped=${skipped} failed=${failed}` });
          return json(res, 200, { ok: true, digest: record });
        }

        if (b.action === "send_reminders") {
          const slug = String(b.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 80);
          if (!slug) return json(res, 400, { error: "Launch slug required." });
          const batchSize = Math.min(Math.max(parseInt(b.batchSize || MAX_EMAIL_BATCH, 10) || MAX_EMAIL_BATCH, 1), MAX_EMAIL_BATCH);
          const cursorKey = "lfi:nl:rem_cursor:" + slug;
          const targetsKey = "lfi:nl:rem_targets:" + slug;

          const rawCursor = b.cursor !== undefined ? parseInt(b.cursor, 10) : parseInt((await kv(["GET", cursorKey])) || "0", 10);
          const cursor = Number.isFinite(rawCursor) && rawCursor >= 0 ? rawCursor : 0;

          let targets = safeParseJson(await kv(["GET", targetsKey]), null);
          if (!Array.isArray(targets) || (cursor === 0 && !b.resume)) {
            const members = (await kv(["SMEMBERS", "lfi:launch_notify:" + slug])) || [];
            targets = Array.isArray(members) ? Array.from(new Set(members)).sort() : [];
            if (targets.length > batchSize) {
              await kv(["SET", targetsKey, JSON.stringify(targets), "EX", 60 * 60 * 24 * 7]);
            }
          }
          const slice = targets.slice(cursor, cursor + batchSize);
          let sent = 0, skipped = 0, failed = 0;

          for (const eh of slice) {
            if ((await isSuppressed(eh)) || (await isUnsubscribed(eh))) { skipped++; continue; }
            const remKey = "lfi:nl:reminder:" + slug + ":" + eh;
            const rem = safeParseJson(await kv(["GET", remKey]), null);
            if (!rem || rem.unsubscribed || !rem.email) { skipped++; continue; }

            // Strictly ONE launch-day email per subscriber per launch!
            const claimed = await kv(["SET", "lfi:notify_sent:" + slug + ":" + eh, "1", "EX", 60 * 60 * 24 * 180, "NX"]);
            if (!claimed) { skipped++; continue; }

            const unsubUrl = base + "/api/newsletter/?action=unsubscribe&token=" + encodeURIComponent(rem.unsubToken || "");
            const launchUrl = base + "/p/" + encodeURIComponent(slug) + "/";
            const tName = rem.toolName || slug;
            const r = await sendEmail(mailCfg, {
              to: rem.email,
              subject: tName + " is live on LookForIt.xyz",
              unsubscribeUrl: unsubUrl,
              text: tName + " has launched on LookForIt.xyz!\n\nCheck it out: " + launchUrl + "\n\nThis is the only reminder email for this launch.\nUnsubscribe: " + unsubUrl,
              html: renderEmailWrap(
                tName + " is live!",
                `<p style="line-height:1.6;">You asked for a one-time launch-day reminder for <strong>${escHtml(tName)}</strong>. It is now live on LookForIt.</p>
                <p style="margin:18px 0;"><a href="${escHtml(launchUrl)}" style="display:inline-block;background:#c2410c;color:#ffffff;text-decoration:none;font-weight:700;padding:11px 22px;border-radius:999px;">View ${escHtml(tName)} &rarr;</a></p>
                <p style="font-size:13px;color:#6b6a66;">This is the only email you will receive for this launch.</p>`,
                unsubUrl
              ),
            });
            if (r.ok) {
              sent++;
              rem.sent = true;
              rem.sentAt = new Date().toISOString();
              await kv(["SET", remKey, JSON.stringify(rem)]);
              await kv(["SADD", "lfi:launch_notify_sent_set:" + slug, eh]);
            } else {
              failed++;
              await kv(["DEL", "lfi:notify_sent:" + slug + ":" + eh]);
            }
          }

          const nextCursor = cursor + slice.length;
          const hasMore = nextCursor < targets.length;
          if (hasMore) {
            await kv(["SET", cursorKey, String(nextCursor), "EX", 60 * 60 * 24 * 7]);
          } else {
            await kv(["DEL", cursorKey, targetsKey]);
          }

          await appendAudit({ action: "launch_reminders_sent", target: slug, ip, detail: `batch=${cursor}-${nextCursor}/${targets.length} sent=${sent} skipped=${skipped} failed=${failed}` });
          return json(res, 200, {
            ok: true, slug, sent, skipped, failed,
            batchCount: slice.length, total: targets.length,
            cursor, nextCursor: hasMore ? nextCursor : null, hasMore,
          });
        }

        return json(res, 400, { error: "Unknown newsletter action." });
      }

      // Ask-the-Maker Q&A moderation (same strict rules as community posts)
      if (b.type === "qa") {
        const q = await getQuestion(String(b.id || "").trim());
        if (!q) return json(res, 404, { error: "Question not found." });
        const act = String(b.action || "").toLowerCase();
        const note = String(b.reason || "").trim().slice(0, 300);
        const now = new Date().toISOString();

        if (act === "approve_q" || act === "reject_q") {
          q.status = act === "approve_q" ? "approved" : "rejected";
          q.moderationNote = note;
          q.approvedAt = act === "approve_q" ? now : null;
          await saveQuestion(q);
          await appendAudit({
            action: "qa_" + act,
            target: q.id,
            ip,
            detail: q.slug + " | @" + q.askedBy + (note ? " | " + note : ""),
          });
          if (q.askedBy) {
            await pushNotification(q.askedBy, {
              title: act === "approve_q"
                ? "Your question on " + (q.toolName || q.slug) + " is live"
                : "Question not approved on " + (q.toolName || q.slug),
              body: act === "approve_q"
                ? "Your question passed moderation and is now visible on the tool page."
                : (note || "Your question did not pass moderation guidelines."),
              type: act === "approve_q" ? "success" : "warning",
              link: "/p/" + encodeURIComponent(q.slug) + "/",
            });
          }
          if (act === "approve_q" && q.makerUsername) {
            await pushNotification(q.makerUsername, {
              title: "New question on " + (q.toolName || q.slug),
              body: "@" + q.askedBy + ": " + String(q.question || "").slice(0, 140),
              type: "info",
              link: "/p/" + encodeURIComponent(q.slug) + "/",
            });
          }
          return json(res, 200, { ok: true, id: q.id, status: q.status });
        }

        if (act === "approve_a" || act === "reject_a") {
          if (!q.answer) return json(res, 400, { error: "This question has no answer to moderate." });
          q.answerStatus = act === "approve_a" ? "approved" : "rejected";
          q.answerModerationNote = note;
          await saveQuestion(q);
          await appendAudit({
            action: "qa_" + act,
            target: q.id,
            ip,
            detail: q.slug + " | answer by @" + (q.answeredBy || q.makerUsername) + (note ? " | " + note : ""),
          });
          if (q.answeredBy || q.makerUsername) {
            await pushNotification(q.answeredBy || q.makerUsername, {
              title: act === "approve_a"
                ? "Your answer on " + (q.toolName || q.slug) + " is live"
                : "Answer not approved on " + (q.toolName || q.slug),
              body: act === "approve_a"
                ? "Your answer passed moderation and is now visible publicly."
                : (note || "Your answer did not pass moderation guidelines."),
              type: act === "approve_a" ? "success" : "warning",
              link: "/p/" + encodeURIComponent(q.slug) + "/",
            });
          }
          if (act === "approve_a" && q.askedBy) {
            await pushNotification(q.askedBy, {
              title: "Maker answered your question on " + (q.toolName || q.slug),
              body: String(q.answer || "").slice(0, 140),
              type: "info",
              link: "/p/" + encodeURIComponent(q.slug) + "/",
            });
          }
          return json(res, 200, { ok: true, id: q.id, answerStatus: q.answerStatus });
        }

        return json(res, 400, { error: "Unknown Q&A action." });
      }

      // Product page comment moderation
      if (b.type === "product_comment") {
        const slug = String(b.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
        const cid = String(b.id || "").trim();
        if (!slug || !cid) return json(res, 400, { error: "slug and comment id required." });
        if (b.action !== "approve" && b.action !== "reject") {
          return json(res, 400, { error: "Action must be approve or reject." });
        }
        const raws = (await kv(["LRANGE", "lfi:comments:" + slug, 0, 199])) || [];
        let found = false;
        const updated = raws.map((raw) => {
          try {
            const c = JSON.parse(raw);
            if (c && c.id === cid) {
              found = true;
              c.status = b.action === "approve" ? "approved" : "rejected";
              c.moderatedAt = new Date().toISOString();
            }
            return JSON.stringify(c);
          } catch (e) { return raw; }
        });
        if (!found) return json(res, 404, { error: "Product comment not found." });
        await kv(["DEL", "lfi:comments:" + slug]);
        for (let i = updated.length - 1; i >= 0; i--) {
          await kv(["LPUSH", "lfi:comments:" + slug, updated[i]]);
        }
        const pend = (await kv(["LRANGE", "lfi:product_comments_pending", 0, 199])) || [];
        for (const pRaw of pend) {
          try {
            const p = JSON.parse(pRaw);
            if (p && p.id === cid) await kv(["LREM", "lfi:product_comments_pending", 0, pRaw]);
          } catch (e) {}
        }
        await appendAudit({ action: "product_comment_" + b.action, target: cid, ip, detail: slug });
        return json(res, 200, { ok: true, id: cid, status: b.action === "approve" ? "approved" : "rejected" });
      }

      // Tool submission moderation
      const s = await getSubmission(String(b.ref || "").toUpperCase());
      if (!s) return json(res, 404, { error: "Submission not found." });
      const map = {
        approve: "Approved — queued",
        reject: "Rejected",
        launch: "Launched",
        feature: "Launched — Featured (Sponsored)",
        whitelist: "Whitelisted — badge verified",
      };
      if (!map[b.action]) return json(res, 400, { error: "Unknown action." });

      // Enforce 5-slot Featured cap even for manual admin actions!
      if (b.action === "feature") {
        const slots = await getFeaturedSlotStatus(s.ref);
        if (slots.full) {
          return json(res, 409, {
            error: "All 5 Featured slots are currently full. Revoke or wait for an active slot to expire before featuring another tool.",
            featuredFull: true,
          });
        }
        s.featured = true;
        s.sponsored = true;
        const nowIso = new Date().toISOString();
        if (!s.featuredUntil || s.featuredUntil <= nowIso) {
          s.featuredUntil = new Date(Date.now() + 30 * 864e5).toISOString();
        }
      }
      s.status = map[b.action];
      if (b.launchDate && /^\d{4}-\d{2}-\d{2}$/.test(b.launchDate)) s.launchDate = b.launchDate;
      s.updatedAt = new Date().toISOString();

      // Notify maker's followers in-app once when the tool actually launches
      let notifiedFollowers = 0;
      if ((b.action === "launch" || b.action === "feature") && s.username && !s.followersNotifiedAt) {
        notifiedFollowers = await notifyFollowersOfLaunch(s.username, s);
        s.followersNotifiedAt = new Date().toISOString();
      }

      await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
      await appendAudit({
        action: "sub_" + b.action,
        target: s.ref,
        ip,
        detail: s.name + " -> " + s.status + (notifiedFollowers ? " | notified=" + notifiedFollowers : ""),
      });
      if (s.username) {
        await pushNotification(s.username, {
          title: s.name + " status updated",
          body: "Ref " + s.ref + " is now: " + s.status + (s.launchDate ? " (Launch: " + s.launchDate + ")" : ""),
          type: b.action === "reject" ? "warning" : "success",
          link: "/dashboard/#tools",
        });
      }
      return json(res, 200, { ok: true, ref: s.ref, status: s.status, launchDate: s.launchDate, featuredUntil: s.featuredUntil || null, notifiedFollowers });
    }

    const reqUrl = new URL(req.url || "/", "http://x");
    const subsLimit = Math.min(Math.max(parseInt(reqUrl.searchParams.get("subsLimit") || "150", 10) || 150, 1), 250);
    const subsOffset = Math.max(parseInt(reqUrl.searchParams.get("subsOffset") || "0", 10) || 0, 0);

    const [subsPage, rawPosts, questions, audit, blockedIps, payments, newsletter, featuredSlots, pendCommentRaws, indexedUsers] = await Promise.all([
      listSubmissionsPage({ offset: subsOffset, limit: subsLimit }),
      listAllPosts(150),
      listAllQuestions(150),
      listAuditLog(100),
      listBlockedIps(),
      listAllPayments(150),
      listNewsletterStats(),
      getFeaturedSlotStatus(),
      kv(["LRANGE", "lfi:product_comments_pending", 0, 199]),
      kv(["SMEMBERS", "lfi:users"]),
    ]);
    const submissions = subsPage.items || [];
    const userNamesSet = new Set(Array.isArray(indexedUsers) ? indexedUsers : []);
    userNamesSet.add("syedsenterprises");
    for (const s of submissions) { if (s && s.username) userNamesSet.add(s.username); }
    for (const p of rawPosts) { if (p && p.username) userNamesSet.add(p.username); }
    for (const q of questions) { if (q && q.askedBy) userNamesSet.add(q.askedBy); }
    const candidateUsernames = Array.from(userNamesSet).filter((un) => /^[a-z0-9_]{3,24}$/.test(un)).slice(0, 200);
    let users = [];
    if (candidateUsernames.length) {
      const userRaws = (await kvPipeline(candidateUsernames.map((un) => ["GET", "lfi:user:" + un]))) || [];
      users = userRaws
        .map((r) => safeParseJson(r, null))
        .filter(Boolean)
        .map((u) => {
          const safe = stripPrivateUser(u);
          return {
            username: safe.username,
            name: safe.name,
            email: safe.email || "",
            pendingEmail: safe.pendingEmail || "",
            role: safe.role || "user",
            isFounder: isFounder(u),
            emailVerified: isEmailVerified(u),
            twoFactorEnabled: isUserTwoFactorEnabled(u),
            grandfathered: u.emailVerified === undefined,
            createdAt: safe.createdAt || "",
          };
        })
        .sort((a, b) => (b.isFounder ? 1 : 0) - (a.isFounder ? 1 : 0) || a.username.localeCompare(b.username));
    }
    const submissionsPagination = {
      total: subsPage.total,
      offset: subsPage.offset,
      limit: subsPage.limit,
      nextOffset: subsPage.nextOffset,
      hasMore: subsPage.hasMore,
    };
    const productCommentsPending = (Array.isArray(pendCommentRaws) ? pendCommentRaws : [])
      .map((raw) => safeParseJson(raw, null))
      .filter(Boolean);
    const pendingProductCommentCount = productCommentsPending.length;
    const posts = await enrichPosts(rawPosts, null);
    posts.forEach((p) => { if (p.status === "published") p.status = "pending"; });
    posts.sort((a, b) => {
      const rank = { pending: 0, approved: 1, rejected: 2, draft: 3 };
      const ra = rank[a.status] !== undefined ? rank[a.status] : 4;
      const rb = rank[b.status] !== undefined ? rank[b.status] : 4;
      if (ra !== rb) return ra - rb;
      return (b.updatedAt || b.createdAt || "").localeCompare(a.updatedAt || a.createdAt || "");
    });
    const pendingPostCount = posts.filter((p) => p.status === "pending").length;
    questions.sort((a, b) => {
      const ap = (a.status === "pending" || a.answerStatus === "pending") ? 0 : 1;
      const bp = (b.status === "pending" || b.answerStatus === "pending") ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return (b.answeredAt || b.createdAt || "").localeCompare(a.answeredAt || a.createdAt || "");
    });
    const pendingQaCount = questions.filter((q) => q.status === "pending" || q.answerStatus === "pending").length;
    return json(res, 200, {
      submissions, submissionsPagination,
      posts, pendingPostCount,
      questions, pendingQaCount,
      productCommentsPending, pendingProductCommentCount,
      users,
      audit, blockedIps, payments, featuredSlots, newsletter,
    });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
