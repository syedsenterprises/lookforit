const {
  kv, kvConfig, listSubmissions, getSubmission, listAllPosts, getPost, savePost,
  enrichPosts, isSafeEqual, pushNotification, json, readJson
} = require("./_lib");

module.exports = async (req, res) => {
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) {
    return json(res, 503, { error: "Admin not configured: set ADMIN_PASSWORD environment variable on Vercel." });
  }
  const provided = req.headers["x-admin-password"] || "";
  if (!provided || !isSafeEqual(provided, pass)) {
    return json(res, 401, { error: "Wrong admin password." });
  }
  if (!kvConfig()) {
    return json(res, 503, { error: "Storage not configured: add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN on Vercel." });
  }

  if (req.method === "POST") {
    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }

    // Community post moderation (approve / reject)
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
    if (!map[b.action]) return json(res, 400, { error: "Unknown action" });
    s.status = map[b.action];
    if (b.launchDate && /^\d{4}-\d{2}-\d{2}$/.test(b.launchDate)) {
      s.launchDate = b.launchDate;
    }
    s.updatedAt = new Date().toISOString();
    await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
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

  try {
    const [submissions, rawPosts] = await Promise.all([
      listSubmissions(150),
      listAllPosts(150),
    ]);
    const posts = await enrichPosts(rawPosts, null);
    // Treat legacy Milestone 5 "published" posts as pending review
    posts.forEach((p) => { if (p.status === "published") p.status = "pending"; });
    posts.sort((a, b) => {
      const rank = { pending: 0, approved: 1, rejected: 2, draft: 3 };
      const ra = rank[a.status] !== undefined ? rank[a.status] : 4;
      const rb = rank[b.status] !== undefined ? rank[b.status] : 4;
      if (ra !== rb) return ra - rb;
      return (b.updatedAt || b.createdAt || "").localeCompare(a.updatedAt || a.createdAt || "");
    });
    const pendingPostCount = posts.filter((p) => p.status === "pending").length;
    return json(res, 200, { submissions, posts, pendingPostCount });
  } catch (e) {
    return json(res, 500, { error: "Storage error." });
  }
};
