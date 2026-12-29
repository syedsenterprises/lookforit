const {
  kv, kvConfig, kvPipeline, listSubmissionsPage, sessionUser, securityGuard, json
} = require("../_lib");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "board-ip", max: 60, windowSec: 60, csrf: false });
  if (!guard.ok) return;

  const reqUrl = new URL(req.url || "/", "http://x");
  const limitParam = Math.min(Math.max(parseInt(reqUrl.searchParams.get("limit") || "200", 10) || 200, 1), 200);
  const pageParam = parseInt(reqUrl.searchParams.get("page") || "", 10);
  const rawOffset = parseInt(reqUrl.searchParams.get("offset") || "", 10);
  const offsetParam = Number.isFinite(rawOffset) && rawOffset >= 0
    ? rawOffset
    : (Number.isFinite(pageParam) && pageParam > 1 ? (pageParam - 1) * limitParam : 0);

  const scheduledStatic = [
    {
      slug: "lobbyclip",
      name: "LobbyClip",
      tagline: "Turn two photos into short AI duo videos.",
      category: "Video",
      status: "Scheduled — badge verified",
      launchDate: "2027-01-04",
      url: "/tools/lobbyclip.html",
      isStatic: true,
    },
    {
      slug: "freeai-go",
      name: "FreeAI Go",
      tagline: "Compare free AI tools with clear quotas and official links.",
      category: "Directory",
      status: "Scheduled — badge verified",
      launchDate: "2027-01-11",
      url: "/tools/freeai-go.html",
      isStatic: true,
    },
  ];

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const weekAgo = new Date(now.getTime() - 6 * 864e5).toISOString().slice(0, 10);
  const weekEnd = new Date(now.getTime() + 7 * 864e5).toISOString().slice(0, 10);
  const configured = Boolean(kvConfig());
  const viewer = configured ? await sessionUser(req) : null;

  let dbItems = [];
  let pagination = { total: 0, offset: offsetParam, limit: limitParam, nextOffset: null, hasMore: false };
  if (configured) {
    try {
      const page = await listSubmissionsPage({ offset: offsetParam, limit: limitParam });
      pagination = {
        total: page.total,
        offset: page.offset,
        limit: page.limit,
        nextOffset: page.nextOffset,
        hasMore: page.hasMore,
      };
      dbItems = (page.items || [])
        .filter((s) => {
          const st = String((s && s.status) || "");
          if (/pending|waitlist|reject/i.test(st)) return false;
          return /^(approved|launched)\b/i.test(st);
        })
        .map(({ email, description, ref, ...p }) => p);
    } catch (e) { dbItems = []; }
  }

  const seenSlugs = new Set(dbItems.map((s) => s.slug));
  const combined = dbItems.concat(scheduledStatic.filter((s) => !seenSlugs.has(s.slug)));

  // Attach real upvote counts from Redis (0 when none — never fake or inflate!)
  let enriched = combined.map((s) => Object.assign({}, s, { upvotes: 0, viewerUpvoted: false }));
  if (configured && enriched.length) {
    try {
      const cmds = [];
      for (const s of enriched) {
        cmds.push(["SCARD", "lfi:up:" + s.slug]);
        if (viewer) cmds.push(["SISMEMBER", "lfi:up:" + s.slug, viewer]);
      }
      const stride = viewer ? 2 : 1;
      const vals = await kvPipeline(cmds);
      enriched = enriched.map((s, idx) => Object.assign({}, s, {
        upvotes: Number(vals[idx * stride] || 0),
        viewerUpvoted: viewer ? Boolean(Number(vals[idx * stride + 1] || 0)) : false,
      }));
    } catch (e) {}
  }

  // Real winners ONLY (must have at least 1 real vote!)
  const eligibleDay = enriched
    .filter((s) => !s.isStatic && s.launchDate === today && s.upvotes >= 1)
    .sort((a, b) => b.upvotes - a.upvotes);
  const eligibleWeek = enriched
    .filter((s) => !s.isStatic && s.launchDate >= weekAgo && s.launchDate <= today && s.upvotes >= 1)
    .sort((a, b) => b.upvotes - a.upvotes);

  const nowMs = now.getTime();
  const isPaidFeaturedActive = (s) => {
    if (s.isStatic || !(s.featured || s.sponsored)) return false;
    if (!s.featuredUntil) return true;
    const t = Date.parse(s.featuredUntil);
    return Number.isFinite(t) && t > nowMs;
  };
  const isPaidVerifiedActive = (s) => {
    if (s.isStatic || !s.verified) return false;
    if (!s.verifiedUntil) return true;
    const t = Date.parse(s.verifiedUntil);
    return Number.isFinite(t) && t > nowMs;
  };
  const featuredActive = enriched
    .filter(isPaidFeaturedActive)
    .sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0))
    .slice(0, 5)
    .map((s) => Object.assign({}, s, { verifiedActive: isPaidVerifiedActive(s) }));
  const verifiedSlugs = enriched.filter(isPaidVerifiedActive).map((s) => s.slug).filter(Boolean);

  return json(res, 200, {
    configured,
    viewer: viewer || null,
    winnerDay: eligibleDay[0] || null,
    winnerWeek: eligibleWeek[0] || null,
    featuredActive,
    verifiedSlugs,
    today: enriched.filter((s) => s.launchDate === today).sort((a, b) => b.upvotes - a.upvotes),
    thisWeek: enriched.filter((s) => s.launchDate > today && s.launchDate <= weekEnd),
    upcoming: enriched
      .filter((s) => s.launchDate > weekEnd || !s.launchDate)
      .sort((a, b) => (a.launchDate || "9999").localeCompare(b.launchDate || "9999")),
    pagination,
  });
};
