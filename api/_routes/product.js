const crypto = require("crypto");
const {
  kv, kvConfig, sessionUser, requireVerifiedUser, founderMapForUsernames,
  listSubmissions, securityGuard,
  isBotHoneypot, rateLimit, hasDisallowedMedia, safeParseJson, todayUtc, statKey, json, readJson
} = require("../_lib");
const { resolveBadgesForUsers } = require("../_badges");
const { getHouseListingBySlug, HOUSE_LOGO_BY_SLUG } = require("../_house");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "product-ip", max: 90, windowSec: 60 });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Products API not configured yet." });

  try {
    const slug = String(new URL(req.url, "http://x").searchParams.get("slug") || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
    if (!slug) return json(res, 400, { error: "Invalid product slug." });
    const all = (await listSubmissions(200)) || [];
    let product = all.find((s) => s.slug === slug);
    if (!product) {
      product = getHouseListingBySlug(slug);
    } else if (!product.logo && HOUSE_LOGO_BY_SLUG[slug]) {
      product = Object.assign({}, product, { logo: HOUSE_LOGO_BY_SLUG[slug] });
    }
    if (!product) return json(res, 404, { error: "Product not found." });

    const u = await sessionUser(req);

    if (req.method === "POST") {
      const auth = await requireVerifiedUser(req, res);
      if (!auth.ok) return;
      let b;
      try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
      if (isBotHoneypot(b)) return json(res, 400, { error: "Request blocked." });

      if (b.action === "upvote") {
        // Anti-cheating: block self-vote farming + strict per-user vote rate limit (founder exempt from rate limit)
        if (product.username && product.username === u) {
          return json(res, 403, { error: "Makers cannot upvote their own launch." });
        }
        if (!auth.isFounder && !(await rateLimit("launch-vote:" + u, 30, 3600))) {
          return json(res, 429, { error: "Vote rate limit reached. Please try again later." });
        }
        const isMember = Number(await kv(["SISMEMBER", "lfi:up:" + slug, u])) === 1;
        const day = todayUtc();
        const uKey = statKey(slug, "upvote", day);
        if (isMember) {
          await kv(["SREM", "lfi:up:" + slug, u]);
          const cur = Number((await kv(["GET", uKey])) || 0);
          if (cur > 0) await kv(["SET", uKey, String(cur - 1), "EX", 60 * 60 * 24 * 45]);
        } else {
          await kv(["SADD", "lfi:up:" + slug, u]);
          const next = Number(await kv(["INCR", uKey]));
          if (next === 1) await kv(["EXPIRE", uKey, 60 * 60 * 24 * 45]);
        }
        const count = Number((await kv(["SCARD", "lfi:up:" + slug])) || 0);
        return json(res, 200, { ok: true, upvotes: count, upvoted: !isMember, already: isMember });
      }

      if (b.action === "comment") {
        if (!auth.isFounder && !(await rateLimit("product-act:" + u, 30, 3600))) {
          return json(res, 429, { error: "Comment limit reached. Please wait a bit." });
        }
        const text = String(b.text || "").trim().slice(0, 1000);
        if (!text) return json(res, 400, { error: "Comment empty." });
        if (hasDisallowedMedia(text)) {
          return json(res, 400, { error: "Comments support text and code only — no media embeds." });
        }
        const comment = {
          id: "pc_" + crypto.randomBytes(6).toString("hex"),
          slug,
          user: u,
          text,
          status: "pending",
          at: new Date().toISOString(),
        };
        await kv(["LPUSH", "lfi:comments:" + slug, JSON.stringify(comment)]);
        await kv(["LTRIM", "lfi:comments:" + slug, 0, 199]);
        await kv(["LPUSH", "lfi:product_comments_pending", JSON.stringify({ id: comment.id, slug, user: u, text, at: comment.at })]);
        await kv(["LTRIM", "lfi:product_comments_pending", 0, 199]);
        const cKey = statKey(slug, "comment", todayUtc());
        const next = Number(await kv(["INCR", cKey]));
        if (next === 1) await kv(["EXPIRE", cKey, 60 * 60 * 24 * 45]);
        return json(res, 202, {
          ok: true,
          pending: true,
          id: comment.id,
          message: "Comment submitted for moderation. It will appear publicly once approved.",
        });
      }

      return json(res, 400, { error: "Unknown action." });
    }

    const upvotes = Number((await kv(["SCARD", "lfi:up:" + slug])) || 0);
    const viewerUpvoted = u ? Number(await kv(["SISMEMBER", "lfi:up:" + slug, u])) === 1 : false;
    const rawComments = ((await kv(["LRANGE", "lfi:comments:" + slug, 0, 49])) || [])
      .map((c) => safeParseJson(c, null))
      .filter((c) => c && c.status === "approved");
    const usernames = rawComments.map((c) => c.user);
    if (product.username) usernames.push(product.username);
    const [fMap, bMap] = await Promise.all([
      founderMapForUsernames(usernames),
      resolveBadgesForUsers(usernames),
    ]);
    const comments = rawComments.map((c) => Object.assign({}, c, {
      authorIsFounder: Boolean(fMap[c.user]),
      authorBadges: bMap[c.user] || [],
    }));
    const { email, ...pub } = product;
    pub.makerIsFounder = Boolean(product.username && fMap[product.username]);
    pub.makerBadges = product.username ? (bMap[product.username] || []) : [];
    return json(res, 200, { product: pub, upvotes, viewerUpvoted, comments });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
