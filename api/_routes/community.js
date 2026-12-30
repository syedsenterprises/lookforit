const {
  kv, kvConfig, sessionUser, requireVerifiedUser, founderMapForUsernames,
  listApprovedPosts, getPost, enrichPosts,
  togglePostUpvote, listPostComments, addPostComment, hasDisallowedMedia,
  securityGuard, isBotHoneypot, rateLimit, pushNotification, safeParseJson, json, readJson
} = require("../_lib");
const { resolveBadgesForUsers } = require("../_badges");

async function enrichComments(comments) {
  if (!comments.length) return [];
  const names = comments.map((c) => c.user);
  const [fMap, bMap] = await Promise.all([
    founderMapForUsernames(names),
    resolveBadgesForUsers(names),
  ]);
  return comments.map((c) => Object.assign({}, c, {
    authorIsFounder: Boolean(fMap[c.user]),
    authorBadges: bMap[c.user] || [],
  }));
}

async function attachPostBadges(posts) {
  if (!posts.length) return [];
  const bMap = await resolveBadgesForUsers(posts.map((p) => p.username));
  return posts.map((p) => Object.assign({}, p, {
    authorBadges: bMap[p.username] || [],
  }));
}

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, {
    rateKey: req.method === "GET" ? "comm-read" : "comm-write",
    max: req.method === "GET" ? 120 : 60,
    windowSec: req.method === "GET" ? 60 : 3600,
  });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 200, { configured: false, posts: [], total: 0 });

  try {
    const u = await sessionUser(req);
    const url = new URL(req.url, "http://x");

    if (req.method === "GET") {
      const id = String(url.searchParams.get("id") || "").trim();
      if (id) {
        const post = await getPost(id);
        if (!post || post.status !== "approved") return json(res, 404, { error: "Post not found." });
        const [enrichedBase] = await enrichPosts([post], u);
        const [[enriched], comments] = await Promise.all([
          attachPostBadges([enrichedBase]),
          listPostComments(id, 100).then(enrichComments),
        ]);
        return json(res, 200, { configured: true, post: enriched, comments });
      }

      const sort = url.searchParams.get("sort") === "top" ? "top" : "latest";
      const q = String(url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 100);
      const approved = await listApprovedPosts(120);
      let enriched = await attachPostBadges(await enrichPosts(approved, u));

      if (q) {
        enriched = enriched.filter((p) => {
          const hay = (p.title + " " + p.body + " " + p.authorName + " " + p.username).toLowerCase();
          return hay.indexOf(q) !== -1;
        });
      }

      if (sort === "top") {
        enriched.sort((a, b) => (b.upvotes - a.upvotes) || (b.approvedAt || b.createdAt || "").localeCompare(a.approvedAt || a.createdAt || ""));
      } else {
        enriched.sort((a, b) => (b.approvedAt || b.createdAt || "").localeCompare(a.approvedAt || a.createdAt || ""));
      }

      return json(res, 200, { configured: true, posts: enriched, total: enriched.length, viewer: u || null });
    }

    if (req.method === "POST") {
      const auth = await requireVerifiedUser(req, res);
      if (!auth.ok) return;
      if (!auth.isFounder && !(await rateLimit("comm-user:" + u, 60, 3600))) {
        return json(res, 429, { error: "Too many actions. Please wait a bit." });
      }
      let b;
      try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
      if (isBotHoneypot(b)) return json(res, 400, { error: "Request blocked." });

      const postId = String(b.id || "").trim();
      const post = await getPost(postId);
      if (!post || post.status !== "approved") {
        return json(res, 404, { error: "Approved community post not found." });
      }

      if (b.action === "upvote") {
        const result = await togglePostUpvote(postId, u);
        return json(res, 200, { ok: true, id: postId, upvoted: result.upvoted, upvotes: result.upvotes });
      }

      if (b.action === "comment") {
        if (!auth.isFounder && !(await rateLimit("comm-comment:" + u, 30, 3600))) {
          return json(res, 429, { error: "Comment limit reached (30/hour). Please try again later." });
        }
        const text = String(b.text || "").trim().slice(0, 2000);
        if (!text) return json(res, 400, { error: "Comment cannot be empty." });
        if (hasDisallowedMedia(text)) {
          return json(res, 400, { error: "Comments support text and code blocks only — no image, video, script, or iframe embeds." });
        }
        const userObj = auth.user;
        const comment = await addPostComment(postId, {
          user: u,
          authorName: (userObj && userObj.name) || u,
          text,
        });
        if (post.username && post.username !== u) {
          await pushNotification(post.username, {
            title: "New comment on: " + post.title,
            body: "@" + u + ": " + text.slice(0, 120),
            type: "comment",
            link: "/community/#post-" + postId,
          });
        }
        const comments = await enrichComments(await listPostComments(postId, 100));
        const myBadges = comments.find((c) => c.id === comment.id);
        return json(res, 200, {
          ok: true,
          comment: Object.assign({}, comment, {
            authorIsFounder: auth.isFounder,
            authorBadges: (myBadges && myBadges.authorBadges) || [],
          }),
          comments,
          commentCount: comments.length,
        });
      }

      return json(res, 400, { error: "Unknown action." });
    }

    return json(res, 405, { error: "Method not allowed." });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
