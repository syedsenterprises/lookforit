const crypto = require("crypto");
const {
  kv, kvConfig, sessionUser, requireVerifiedUser, savePost, getPost, listUserPosts, deletePost,
  enrichPosts, hasDisallowedMedia, securityGuard, isBotHoneypot,
  safeUrl, rateLimit, pushNotification, safeParseJson, json, readJson
} = require("../_lib");
const { sendReviewAlert } = require("../_email");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "posts-ip", max: 60, windowSec: 3600 });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Posts are not configured on this server." });

  try {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });

    if (req.method === "GET") {
      const rawPosts = await listUserPosts(u);
      const posts = await enrichPosts(rawPosts, u);
      return json(res, 200, { username: u, posts });
    }

    if (req.method === "POST") {
      const auth = await requireVerifiedUser(req, res);
      if (!auth.ok) return;
      if (!auth.isFounder && !(await rateLimit("post:" + u, 10, 3600))) {
        return json(res, 429, { error: "Post limit reached (10/hour). Please try again later." });
      }
      let b;
      try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
      if (isBotHoneypot(b)) return json(res, 400, { error: "Request blocked." });

      const title = String(b.title || "").trim().slice(0, 140);
      const body = String(b.body || "").trim().slice(0, 8000);
      const status = b.status === "draft" ? "draft" : "pending";

      if (!title) return json(res, 400, { error: "Post title is required." });
      if (!body) return json(res, 400, { error: "Post content is required." });
      if (hasDisallowedMedia(title) || hasDisallowedMedia(body)) {
        return json(res, 400, { error: "Community posts support text and code blocks only — no image, video, script, or iframe embeds." });
      }

      const existing = b.id ? await getPost(String(b.id)) : null;
      if (existing && existing.username !== u) return json(res, 403, { error: "You can only edit your own posts." });

      const userObj = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
      const authorName = (userObj && userObj.name) || u;

      const post = {
        id: existing ? existing.id : "p_" + crypto.randomBytes(6).toString("hex"),
        username: u,
        authorName,
        title,
        body,
        url: safeUrl(b.url, 300),
        status,
        moderationNote: "",
        tag: "Community",
        createdAt: existing ? existing.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        approvedAt: null,
      };

      await savePost(post);
      await pushNotification(u, {
        title: status === "pending" ? "Post submitted for review: " + title : "Draft saved: " + title,
        body: status === "pending"
          ? "An admin will review your post before it goes live on the public Community feed."
          : "Saved as a private draft in My Posts.",
        type: "post",
        link: "/dashboard/#posts",
      });
      const isSubmittedForReview = status === "pending" && (!existing || existing.status !== "pending");
      if (isSubmittedForReview) {
        await sendReviewAlert("post", {
          id: post.id,
          title: post.title,
          url: post.url,
          excerpt: post.body.slice(0, 300),
          authorName: post.authorName,
          username: post.username,
          email: (userObj && userObj.email) || "",
          status: post.status,
        });
      }
      return json(res, 200, { ok: true, post });
    }

    if (req.method === "DELETE") {
      const id = String(new URL(req.url, "http://x").searchParams.get("id") || "");
      const existing = await getPost(id);
      if (!existing) return json(res, 404, { error: "Post not found." });
      if (existing.username !== u) return json(res, 403, { error: "You can only delete your own posts." });
      await deletePost(u, id);
      return json(res, 200, { ok: true, id });
    }

    return json(res, 405, { error: "Method not allowed." });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
