// Live, system-granted maker badge resolver for LookForIt.xyz (Milestone 13).
// Rules:
//   - NEVER accept or trust client-supplied badge fields.
//   - ZERO in-memory caching — every call computes live state from Redis.
//   - Featured & Verified badges auto-expire immediately when featuredUntil / verifiedUntil passes.
//   - Early Maker is permanently capped at the first 50 unique makers to submit a tool.
//   - Top Contributor requires 10+ approved posts/comments AND >=1 real upvote received.
//   - Founder badge is driven strictly by DB role === "founder" (admin/seed-only).
//   - Launch Winner badge reflects live Launch of the Day / Week winners (>=1 real upvote).
const {
  kv, kvConfig, kvPipeline, safeParseJson, listSubmissions, listApprovedPosts,
  isFounder,
} = require("./_lib");

const EARLY_MAKER_CAP = 50;
const TOP_CONTRIBUTOR_MIN = 10;

const BADGE_DEFS = {
  founder: {
    id: "founder",
    label: "Founder",
    tone: "founder",
    priority: 1,
    desc: "Platform founder of LookForIt.xyz (Syeds Enterprises).",
  },
  featured: {
    id: "featured",
    label: "Featured Maker",
    tone: "featured",
    priority: 2,
    desc: "Holds an active Featured (Sponsored) launch slot (max 5 at a time).",
  },
  verified: {
    id: "verified",
    label: "Verified Maker",
    tone: "verified",
    priority: 3,
    desc: "Holds an active Verified listing plan on LookForIt.xyz.",
  },
  winner_week: {
    id: "winner_week",
    label: "Launch of the Week",
    tone: "winner",
    priority: 4,
    desc: "Won Launch of the Week with the most real community upvotes.",
  },
  winner_day: {
    id: "winner_day",
    label: "Launch of the Day",
    tone: "winner",
    priority: 5,
    desc: "Won Launch of the Day with the most real community upvotes.",
  },
  early: {
    id: "early",
    label: "Early Maker",
    tone: "early",
    priority: 6,
    desc: "One of the first 50 makers to submit a tool on LookForIt.xyz.",
  },
  contributor: {
    id: "contributor",
    label: "Top Contributor",
    tone: "contributor",
    priority: 7,
    desc: "Auto-earned with 10+ approved community posts or comments and real upvotes.",
  },
};

function makeBadge(id, extraDesc) {
  const def = BADGE_DEFS[id];
  if (!def) return null;
  return {
    id: def.id,
    label: def.label,
    tone: def.tone,
    priority: def.priority,
    desc: extraDesc || def.desc,
  };
}

function isSubmissionFeaturedActive(s, nowMs) {
  if (!s || s.isStatic || /reject/i.test(s.status || "")) return false;
  if (!(s.featured || s.sponsored)) return false;
  if (!s.featuredUntil) return true;
  const t = Date.parse(s.featuredUntil);
  return Number.isFinite(t) && t > nowMs;
}

function isSubmissionVerifiedActive(s, nowMs) {
  if (!s || s.isStatic || /reject/i.test(s.status || "")) return false;
  if (!s.verified) return false;
  if (!s.verifiedUntil) return true;
  const t = Date.parse(s.verifiedUntil);
  return Number.isFinite(t) && t > nowMs;
}

function isPublicApprovedOrLaunched(s) {
  if (!s) return false;
  const st = String(s.status || "");
  if (/pending|waitlist|reject/i.test(st)) return false;
  return /^(approved|launched)\b/i.test(st);
}

// Race-safe permanent Early Maker grant (strictly capped at first 50 unique makers).
async function grantEarlyMakerIfEligible(username) {
  if (!kvConfig() || !username) return false;
  const clean = String(username).toLowerCase().trim();
  if (!/^[a-z0-9_]{3,24}$/.test(clean)) return false;

  try {
    const already = Number(await kv(["SISMEMBER", "lfi:badge:early_makers", clean])) === 1;
    if (already) return true;

    const currentCount = Number((await kv(["SCARD", "lfi:badge:early_makers"])) || 0);
    if (currentCount >= EARLY_MAKER_CAP) return false;

    // Append to ordered queue, then take strictly the first 50 unique makers
    await kv(["RPUSH", "lfi:badge:early_makers_queue", clean]);
    const rawQueue = (await kv(["LRANGE", "lfi:badge:early_makers_queue", 0, 299])) || [];
    const seen = new Set();
    const first50 = [];
    for (const u of rawQueue) {
      if (!u || seen.has(u)) continue;
      seen.add(u);
      first50.push(u);
      if (first50.length >= EARLY_MAKER_CAP) break;
    }
    if (first50.includes(clean)) {
      await kv(["SADD", "lfi:badge:early_makers", clean]);
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

async function resolveBadgesForUsers(rawUsernames) {
  const result = {};
  if (!kvConfig() || !Array.isArray(rawUsernames) || !rawUsernames.length) return result;

  const targets = Array.from(
    new Set(
      rawUsernames
        .map((u) => String(u || "").toLowerCase().trim())
        .filter((u) => /^[a-z0-9_]{3,24}$/.test(u))
    )
  );
  if (!targets.length) return result;

  const targetSet = new Set(targets);
  const now = new Date();
  const nowMs = now.getTime();
  const today = now.toISOString().slice(0, 10);
  const weekAgo = new Date(nowMs - 6 * 864e5).toISOString().slice(0, 10);

  // Batch read core live state in parallel (zero stale cache)
  const [userRaws, earlyMembersRaw, submissionsRaw, approvedPostsRaw] = await Promise.all([
    kvPipeline(targets.map((u) => ["GET", "lfi:user:" + u])),
    kv(["SMEMBERS", "lfi:badge:early_makers"]),
    listSubmissions(250),
    listApprovedPosts(200),
  ]);

  const earlySet = new Set(Array.isArray(earlyMembersRaw) ? earlyMembersRaw : []);
  const submissions = Array.isArray(submissionsRaw) ? submissionsRaw : [];
  const approvedPosts = Array.isArray(approvedPostsRaw) ? approvedPostsRaw : [];

  // Map Founder status from live user records
  const founderSet = new Set();
  for (let i = 0; i < targets.length; i++) {
    const uRec = safeParseJson(userRaws[i], null);
    if (isFounder(uRec)) founderSet.add(targets[i]);
  }

  // Live Featured (max 5 active) & Verified checks from submissions
  const activeFeaturedList = submissions
    .filter((s) => isSubmissionFeaturedActive(s, nowMs))
    .slice(0, 5);
  const featuredUsers = new Set();
  for (const s of activeFeaturedList) {
    if (s.username && targetSet.has(s.username)) featuredUsers.add(s.username);
  }

  const verifiedUsers = new Set();
  for (const s of submissions) {
    if (isSubmissionVerifiedActive(s, nowMs) && s.username && targetSet.has(s.username)) {
      verifiedUsers.add(s.username);
    }
  }

  // Live Launch of the Day / Week winners (>=1 real upvote, matching board.js!)
  const publicSubs = submissions.filter((s) => isPublicApprovedOrLaunched(s) && s.slug);
  const winnerDayUsers = new Set();
  const winnerWeekUsers = new Set();
  const userLaunchUpvotes = {};

  const upvoteCmds = publicSubs.map((s) => ["SCARD", "lfi:up:" + s.slug]);
  const upvoteCounts = upvoteCmds.length ? await kvPipeline(upvoteCmds) : [];
  const enrichedSubs = publicSubs.map((s, idx) => {
    const upvotes = Number(upvoteCounts[idx] || 0);
    if (s.username) {
      userLaunchUpvotes[s.username] = (userLaunchUpvotes[s.username] || 0) + upvotes;
    }
    return { sub: s, upvotes };
  });

  const eligibleDay = enrichedSubs
    .filter((x) => x.sub.launchDate === today && x.upvotes >= 1)
    .sort((a, b) => b.upvotes - a.upvotes);
  const eligibleWeek = enrichedSubs
    .filter((x) => x.sub.launchDate >= weekAgo && x.sub.launchDate <= today && x.upvotes >= 1)
    .sort((a, b) => b.upvotes - a.upvotes);

  if (eligibleDay[0] && eligibleDay[0].sub.username) {
    winnerDayUsers.add(eligibleDay[0].sub.username);
  }
  if (eligibleWeek[0] && eligibleWeek[0].sub.username) {
    winnerWeekUsers.add(eligibleWeek[0].sub.username);
  }

  // Live Top Contributor: 10+ approved posts/comments AND >=1 real upvote earned
  const contribCounts = {};
  const postUpvotesByUser = {};
  const postCmds = [];
  for (const p of approvedPosts) {
    if (!p || !p.id) continue;
    postCmds.push(["SCARD", "lfi:post_up:" + p.id]);
    postCmds.push(["LRANGE", "lfi:post_comments:" + p.id, 0, 199]);
  }
  const postPipe = postCmds.length ? await kvPipeline(postCmds) : [];
  for (let i = 0; i < approvedPosts.length; i++) {
    const p = approvedPosts[i];
    if (!p || !p.id) continue;
    const upCnt = Number(postPipe[i * 2] || 0);
    const rawComments = Array.isArray(postPipe[i * 2 + 1]) ? postPipe[i * 2 + 1] : [];
    if (p.username && targetSet.has(p.username)) {
      contribCounts[p.username] = (contribCounts[p.username] || 0) + 1;
      postUpvotesByUser[p.username] = (postUpvotesByUser[p.username] || 0) + upCnt;
    }
    for (const cr of rawComments) {
      const c = safeParseJson(cr, null);
      if (c && c.user && targetSet.has(c.user)) {
        contribCounts[c.user] = (contribCounts[c.user] || 0) + 1;
      }
    }
  }

  // Also count approved product comments for target users
  const subSlugs = Array.from(new Set(submissions.map((s) => s && s.slug).filter(Boolean))).slice(0, 150);
  if (subSlugs.length) {
    const pcPipe = await kvPipeline(subSlugs.map((slug) => ["LRANGE", "lfi:comments:" + slug, 0, 99]));
    for (const raws of pcPipe) {
      if (!Array.isArray(raws)) continue;
      for (const cr of raws) {
        const c = safeParseJson(cr, null);
        if (c && c.status === "approved" && c.user && targetSet.has(c.user)) {
          contribCounts[c.user] = (contribCounts[c.user] || 0) + 1;
        }
      }
    }
  }

  for (const u of targets) {
    const badges = [];
    if (founderSet.has(u)) badges.push(makeBadge("founder"));
    if (featuredUsers.has(u)) badges.push(makeBadge("featured"));
    if (verifiedUsers.has(u)) badges.push(makeBadge("verified"));
    if (winnerWeekUsers.has(u)) badges.push(makeBadge("winner_week"));
    if (winnerDayUsers.has(u)) badges.push(makeBadge("winner_day"));
    if (earlySet.has(u)) badges.push(makeBadge("early"));
    const earnedUpvotes = (postUpvotesByUser[u] || 0) + (userLaunchUpvotes[u] || 0);
    if ((contribCounts[u] || 0) >= TOP_CONTRIBUTOR_MIN && earnedUpvotes >= 1) {
      badges.push(makeBadge("contributor"));
    }
    badges.sort((a, b) => a.priority - b.priority);
    result[u] = badges.filter(Boolean);
  }

  return result;
}

async function resolveBadgesForUser(username) {
  if (!username) return [];
  const map = await resolveBadgesForUsers([username]);
  return map[String(username).toLowerCase().trim()] || [];
}

module.exports = {
  EARLY_MAKER_CAP,
  TOP_CONTRIBUTOR_MIN,
  BADGE_DEFS,
  grantEarlyMakerIfEligible,
  resolveBadgesForUsers,
  resolveBadgesForUser,
  isSubmissionFeaturedActive,
  isSubmissionVerifiedActive,
};
