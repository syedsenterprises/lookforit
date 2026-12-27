const { kv, kvConfig, sessionUser, listSubmissions, json, readJson } = require("./_lib");
module.exports = async (req, res) => {
  if (!kvConfig()) return json(res, 503, { error: "Products API not configured yet (KV env vars missing)." });
  const slug = String(new URL(req.url, "http://x").searchParams.get("slug") || "");
  const all = (await listSubmissions(200)) || [];
  const product = all.find(s => s.slug === slug);
  if (!product) return json(res, 404, { error: "Product not found." });
  if (req.method === "POST") {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in to upvote or comment." });
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
    if (b.action === "upvote") {
      const added = await kv(["SADD", "lfi:up:" + slug, u]);
      const count = await kv(["SCARD", "lfi:up:" + slug]);
      return json(res, 200, { ok: true, upvotes: count, already: added === 0 });
    }
    if (b.action === "comment") {
      const text = String(b.text || "").trim().slice(0, 1000);
      if (!text) return json(res, 400, { error: "Comment empty." });
      await kv(["LPUSH", "lfi:comments:" + slug, JSON.stringify({ user: u, text, at: new Date().toISOString() })]);
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { error: "Unknown action" });
  }
  const upvotes = (await kv(["SCARD", "lfi:up:" + slug])) || 0;
  const comments = ((await kv(["LRANGE", "lfi:comments:" + slug, 0, 49])) || []).map(c => JSON.parse(c));
  const { email, ...pub } = product;
  return json(res, 200, { product: pub, upvotes, comments });
};
