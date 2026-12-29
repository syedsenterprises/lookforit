const {
  kv, kvConfig, listSubmissions, getSubmission, listAllPosts, getPost, savePost,
  enrichPosts, isSafeEqual, pushNotification, securityGuard,
  isLockedOut, recordFailure, clearFailures, appendAudit, listAuditLog,
  blockIp, unblockIp, listBlockedIps, json, readJson
} = require("./_lib");
const {
  getPayment, savePayment, listAllPayments, revokeUpgradeFromSubmission
} = require("./_payments");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "admin-ip", max: 60, windowSec: 3600 });
  if (!guard.ok) return;
  const ip = guard.ip;

  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) {
    return json(res, 503, { error: "Admin panel is not configured on this server." });
  }

  const lockKey = "admin-lock:" + ip;
  if (kvConfig() && (await isLockedOut(lockKey))) {
    res.setHeader("Retry-After", "900");
    return json(res, 429, { error: "Too many failed admin attempts. Locked for 15 minutes." });
  }

  const provided = req.headers["x-admin-password"] || "";
  if (!provided || !isSafeEqual(provided, pass)) {
    if (kvConfig()) {
      const f = await recordFailure(lockKey, 5, 900, 900);
      await appendAudit({ action: f.locked ? "admin_lockout" : "admin_login_failed", target: "admin", ip, detail: "Attempt " + f.attempts });
    }
    return json(res, 401, { error: "Invalid admin credentials." });
  }

  if (!kvConfig()) {
    return json(res, 503, { error: "Database is not configured on this server." });
  }

  try {
    await clearFailures(lockKey);

    if (req.method === "POST") {
      let b;
      try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }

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
      s.status = map[b.action];
      if (b.action === "feature") {
        s.featured = true;
        s.sponsored = true;
      }
      if (b.launchDate && /^\d{4}-\d{2}-\d{2}$/.test(b.launchDate)) s.launchDate = b.launchDate;
      s.updatedAt = new Date().toISOString();
      await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
      await appendAudit({
        action: "sub_" + b.action,
        target: s.ref,
        ip,
        detail: s.name + " -> " + s.status,
      });
      if (s.username) {
        await pushNotification(s.username, {
          title: s.name + " status updated",
          body: "Ref " + s.ref + " is now: " + s.status + (s.launchDate ? " (Launch: " + s.launchDate + ")" : ""),
          type: b.action === "reject" ? "warning" : "success",
          link: "/dashboard/#tools",
        });
      }
      return json(res, 200, { ok: true, ref: s.ref, status: s.status, launchDate: s.launchDate });
    }

    const [submissions, rawPosts, audit, blockedIps, payments] = await Promise.all([
      listSubmissions(150),
      listAllPosts(150),
      listAuditLog(100),
      listBlockedIps(),
      listAllPayments(150),
    ]);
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
    return json(res, 200, { submissions, posts, pendingPostCount, audit, blockedIps, payments });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
