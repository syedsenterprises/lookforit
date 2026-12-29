const crypto = require("crypto");
const {
  kvConfig, sessionUser, savePost, getPost, listUserPosts, deletePost, pushNotification, json, readJson
} = require("./_lib");

module.exports = async (req, res) => {
  if (!kvConfig()) {
    return json(res, 503, { error: "Posts require Upstash Redis (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN)." });
  }
  const u = await sessionUser(req);
  if (!u) return json(res, 401, { error: "Sign in first." });

  if (req.method === "GET") {
    const posts = await listUserPosts(u);
    return json(res, 200, { username: u, posts });
  }

  if (req.method === "POST") {
    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
    const title = String(b.title || "").trim().slice(0, 140);
    const body = String(b.body || "").trim().slice(0, 4000);
    const status = b.status === "published" ? "published" : "draft";
    if (!title) return json(res, 400, { error: "Post title is required." });
    if (!body) return json(res, 400, { error: "Post content is required." });

    const existing = b.id ? await getPost(String(b.id)) : null;
    if (existing && existing.username !== u) return json(res, 403, { error: "You can only edit your own posts." });

    const post = {
      id: existing ? existing.id : "p_" + crypto.randomBytes(6).toString("hex"),
      username: u,
      title,
      body,
      status,
      url: /^https?:\/\//.test(b.url || "") ? String(b.url).trim().slice(0, 300) : "",
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await savePost(post);
    if (!existing) {
      await pushNotification(u, {
        title: (status === "published" ? "Post published: " : "Draft saved: ") + title,
        body: "Saved to your LookForIt maker posts.",
        type: "post",
        link: "/dashboard/#posts",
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

  return json(res, 405, { error: "Method not allowed" });
};
