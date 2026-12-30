// Shared helpers for LookForIt platform API (Vercel serverless).
// Storage: Upstash Redis REST API via UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
// (also accepts legacy KV_REST_API_URL + KV_REST_API_TOKEN aliases).
// Without those env vars, kvConfig() returns null and endpoints report 503 / stored:false —
// never fake persistence.
const crypto = require("crypto");
const dns = require("dns").promises;
const net = require("net");

const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
const EMAIL_VERIFY_TTL_SEC = 60 * 60 * 24; // 24 hours
const MAX_QUEUE_SCAN = 250;
const AUDIT_MAX = 500;
const CONSENT_VERSION = "2026-12-29";
const ALLOWED_ORIGINS = [
  "https://lookforit.xyz",
  "https://www.lookforit.xyz",
];

function kvConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function kv(cmd) {
  const c = kvConfig();
  if (!c) return null;
  const r = await fetch(c.url, {
    method: "POST",
    headers: { Authorization: "Bearer " + c.token, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error("kv status " + r.status);
  const data = await r.json();
  if (data && data.error) throw new Error("kv command error");
  return data.result;
}

async function kvPipeline(cmds) {
  const c = kvConfig();
  if (!c || !cmds.length) return [];
  const r = await fetch(c.url + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + c.token, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error("kv pipeline status " + r.status);
  const rows = await r.json();
  return Array.isArray(rows) ? rows.map((row) => (row ? row.result : null)) : [];
}

function safeParseJson(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch (e) { return fallback; }
}

function isSafeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a || "")).digest();
  const hb = crypto.createHash("sha256").update(String(b || "")).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function safeUrl(raw, maxLen) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    return u.toString().slice(0, maxLen || 300);
  } catch (e) {
    return "";
  }
}

function clientIp(req) {
  const xri = req && req.headers && req.headers["x-real-ip"];
  const xff = req && req.headers && req.headers["x-forwarded-for"];
  const raw = String(xri || (xff ? xff.split(",")[0] : "") || (req && req.socket && req.socket.remoteAddress) || "unknown").trim();
  return raw.replace(/[^a-fA-F0-9.:]/g, "").slice(0, 64) || "unknown";
}

function isBotHoneypot(body) {
  if (!body || typeof body !== "object") return false;
  if (String(body.hp || body.company_website_hp || "").trim().length > 0) return true;
  return false;
}

// Reject embedded image/video/iframe/data-URI media outside text + code intent
function hasDisallowedMedia(text) {
  const s = String(text || "");
  if (/!\[[^\]]*\]\([^)]+\)/.test(s)) return true;
  if (/<\s*(img|video|audio|source|picture|iframe|object|embed|script|style|svg)\b/i.test(s)) return true;
  if (/data\s*:\s*(image|video|audio|text\/html)\b/i.test(s)) return true;
  if (/javascript\s*:/i.test(s)) return true;
  return false;
}

/* ---------------- Privacy-Safe Analytics Helpers ---------------- */
const BOT_UA_RE = /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|bingpreview|lighthouse|headless|phantom|puppeteer|playwright|curl|wget|python-requests|go-http-client|scrapy|ahrefs|semrush|mj12bot|dotbot|bytespider|uptime|pingdom|httpclient|libwww|axios|node-fetch|undici/i;

function isBotUserAgent(ua) {
  const s = String(ua || "").trim();
  if (!s || s.length < 10) return true;
  return BOT_UA_RE.test(s);
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function lastNDaysUtc(n) {
  const count = Math.min(Math.max(Number(n) || 30, 1), 90);
  const now = Date.now();
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    out.push(new Date(now - i * 864e5).toISOString().slice(0, 10));
  }
  return out;
}

function statKey(slug, metric, day) {
  return "lfi:stat:" + slug + ":" + metric + ":" + day;
}

/* ---------------- CSRF & Security Guard ---------------- */
function isAllowedOrigin(originStr) {
  if (!originStr) return true; // Non-browser clients without Origin (e.g. curl) still need auth/session cookie
  let parsed;
  try { parsed = new URL(originStr); } catch (e) { return false; }
  const origin = parsed.origin.toLowerCase();
  if (ALLOWED_ORIGINS.indexOf(origin) !== -1) return true;
  if (process.env.VERCEL !== "1" && process.env.NODE_ENV !== "production") {
    if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") return true;
  }
  return false;
}

function checkCsrf(req) {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  const host = (req.headers && req.headers.host) || "";
  const origin = req.headers && req.headers.origin;
  if (origin) return isAllowedOrigin(origin, host);
  const referer = req.headers && req.headers.referer;
  if (referer) return isAllowedOrigin(referer, host);
  return true;
}

async function securityGuard(req, res, opts) {
  const o = opts || {};
  const ip = clientIp(req);

  if (o.csrf !== false && !checkCsrf(req)) {
    json(res, 403, { error: "Cross-origin request blocked." });
    return { ok: false, ip };
  }

  if (kvConfig()) {
    try {
      if (await isIpBlocked(ip)) {
        json(res, 403, { error: "Access blocked from this network." });
        return { ok: false, ip };
      }
      if (o.rateKey && o.max && o.windowSec) {
        const rlSubject = o.hashRateIp
          ? crypto.createHash("sha256").update((process.env.ANALYTICS_SALT || "lfi-anon-v1") + ":rl:" + ip).digest("hex").slice(0, 16)
          : ip;
        const ok = await rateLimit(o.rateKey + ":" + rlSubject, o.max, o.windowSec);
        if (!ok) {
          let bypass = false;
          try {
            const su = await sessionUser(req);
            if (su) {
              const sUser = safeParseJson(await kv(["GET", "lfi:user:" + su]), null);
              if (isFounder(sUser)) bypass = true;
            }
          } catch (e) {}
          if (!bypass) {
            res.setHeader("Retry-After", String(o.windowSec));
            json(res, 429, { error: "Too many requests. Please slow down and try again shortly." });
            return { ok: false, ip };
          }
        }
      }
    } catch (e) {
      // Fail open on rate-limit Redis blip only for reads; never crash
      if (req.method !== "GET") {
        json(res, 503, { error: "Service temporarily unavailable. Please try again." });
        return { ok: false, ip };
      }
    }
  }
  return { ok: true, ip };
}

/* ---------------- IP Blocklist ---------------- */
async function isIpBlocked(ip) {
  if (!kvConfig() || !ip || ip === "unknown") return false;
  return Number(await kv(["SISMEMBER", "lfi:blocked_ips", ip])) === 1;
}

async function blockIp(ip, reason) {
  if (!kvConfig() || !ip) return false;
  const clean = String(ip).replace(/[^a-fA-F0-9.:]/g, "").slice(0, 64);
  if (!clean) return false;
  await kv(["SADD", "lfi:blocked_ips", clean]);
  await kv(["SET", "lfi:blocked_ip_meta:" + clean, JSON.stringify({
    ip: clean,
    reason: String(reason || "Blocked by admin").slice(0, 200),
    at: new Date().toISOString(),
  })]);
  return true;
}

async function unblockIp(ip) {
  if (!kvConfig() || !ip) return false;
  const clean = String(ip).replace(/[^a-fA-F0-9.:]/g, "").slice(0, 64);
  await kv(["SREM", "lfi:blocked_ips", clean]);
  await kv(["DEL", "lfi:blocked_ip_meta:" + clean]);
  return true;
}

async function listBlockedIps() {
  if (!kvConfig()) return [];
  const ips = (await kv(["SMEMBERS", "lfi:blocked_ips"])) || [];
  if (!ips.length) return [];
  const raws = (await kv(["MGET"].concat(ips.map((ip) => "lfi:blocked_ip_meta:" + ip)))) || [];
  return ips.map((ip, i) => safeParseJson(raws[i], { ip, reason: "Blocked", at: "" }));
}

/* ---------------- Brute-Force Lockout ---------------- */
async function isLockedOut(key) {
  if (!kvConfig() || !key) return false;
  const v = await kv(["GET", "lfi:lock:" + key]);
  return Boolean(v);
}

async function recordFailure(key, maxFails, windowSec, lockSec) {
  if (!kvConfig() || !key) return { locked: false, attempts: 0 };
  const failKey = "lfi:fail:" + key;
  const n = Number(await kv(["INCR", failKey]));
  if (n === 1) await kv(["EXPIRE", failKey, windowSec]);
  if (n >= maxFails) {
    await kv(["SET", "lfi:lock:" + key, "1", "EX", lockSec]);
    await kv(["DEL", failKey]);
    return { locked: true, attempts: n };
  }
  return { locked: false, attempts: n };
}

async function clearFailures(key) {
  if (!kvConfig() || !key) return;
  await kv(["DEL", "lfi:fail:" + key, "lfi:lock:" + key]);
}

/* ---------------- Admin Audit Log (no secrets ever!) ---------------- */
async function appendAudit(entry) {
  if (!kvConfig()) return false;
  const rec = {
    id: "a_" + crypto.randomBytes(4).toString("hex"),
    at: new Date().toISOString(),
    action: String(entry.action || "unknown").slice(0, 48),
    target: String(entry.target || "").slice(0, 120),
    ip: String(entry.ip || "").slice(0, 64),
    detail: String(entry.detail || "").slice(0, 200),
  };
  try {
    await kv(["LPUSH", "lfi:audit", JSON.stringify(rec)]);
    await kv(["LTRIM", "lfi:audit", 0, AUDIT_MAX - 1]);
    return true;
  } catch (e) { return false; }
}

async function listAuditLog(limit) {
  if (!kvConfig()) return [];
  const max = Math.min(Math.max(Number(limit) || 100, 1), AUDIT_MAX);
  const raws = (await kv(["LRANGE", "lfi:audit", 0, max - 1])) || [];
  return raws.map((r) => safeParseJson(r, null)).filter(Boolean);
}

/* ---------------- Submissions & Launch Queue ---------------- */
async function saveSubmission(s) {
  if (!kvConfig()) return false;
  await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
  await kv(["LREM", "lfi:queue", 0, s.ref]);
  await kv(["LPUSH", "lfi:queue", s.ref]);
  if (s.username) {
    await kv(["LREM", "lfi:user_subs:" + s.username, 0, s.ref]);
    await kv(["LPUSH", "lfi:user_subs:" + s.username, s.ref]);
  }
  return true;
}

async function saveSubmissionIfNew(s) {
  if (!kvConfig()) return { stored: false, conflict: false };
  const ok = await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s), "NX"]);
  if (!ok) return { stored: false, conflict: true };
  await kv(["LREM", "lfi:queue", 0, s.ref]);
  await kv(["LPUSH", "lfi:queue", s.ref]);
  if (s.username) {
    await kv(["LREM", "lfi:user_subs:" + s.username, 0, s.ref]);
    await kv(["LPUSH", "lfi:user_subs:" + s.username, s.ref]);
  }
  return { stored: true, conflict: false };
}

async function getSubmission(ref) {
  if (!kvConfig()) return null;
  const raw = await kv(["GET", "lfi:sub:" + ref]);
  return safeParseJson(raw, null);
}

async function listSubmissions(limit) {
  if (!kvConfig()) return null;
  const max = Math.min(Math.max(Number(limit) || 100, 1), MAX_QUEUE_SCAN);
  const refs = (await kv(["LRANGE", "lfi:queue", 0, max - 1])) || [];
  if (!refs.length) return [];
  const seen = new Set();
  const uniq = refs.filter((ref) => {
    if (!ref || seen.has(ref)) return false;
    seen.add(ref);
    return true;
  });
  if (!uniq.length) return [];
  const raws = (await kv(["MGET"].concat(uniq.map((ref) => "lfi:sub:" + ref)))) || [];
  const out = [];
  for (const raw of raws) {
    const s = safeParseJson(raw, null);
    if (s) out.push(s);
  }
  return out;
}

async function listSubmissionsPage(opts) {
  if (!kvConfig()) {
    return { items: [], total: 0, offset: 0, limit: 100, nextOffset: null, hasMore: false };
  }
  const limit = Math.min(Math.max(parseInt((opts && opts.limit) || 100, 10) || 100, 1), MAX_QUEUE_SCAN);
  const offset = Math.max(parseInt((opts && opts.offset) || 0, 10) || 0, 0);
  const [totalRaw, refsRaw] = await Promise.all([
    kv(["LLEN", "lfi:queue"]),
    kv(["LRANGE", "lfi:queue", offset, offset + limit - 1]),
  ]);
  const refs = Array.isArray(refsRaw) ? refsRaw : [];
  const total = Number.isFinite(Number(totalRaw)) ? Number(totalRaw) : refs.length;
  const seen = new Set();
  const uniq = refs.filter((ref) => {
    if (!ref || seen.has(ref)) return false;
    seen.add(ref);
    return true;
  });
  let items = [];
  if (uniq.length) {
    const raws = (await kv(["MGET"].concat(uniq.map((ref) => "lfi:sub:" + ref)))) || [];
    for (const raw of raws) {
      const s = safeParseJson(raw, null);
      if (s) items.push(s);
    }
  }
  const nextOffset = offset + refs.length;
  const hasMore = refs.length === limit && nextOffset < total;
  return {
    items,
    total,
    offset,
    limit,
    nextOffset: hasMore ? nextOffset : null,
    hasMore,
  };
}

async function listUserSubmissions(username) {
  if (!kvConfig() || !username) return [];
  const refs = (await kv(["LRANGE", "lfi:user_subs:" + username, 0, 99])) || [];
  if (refs.length) {
    const raws = (await kv(["MGET"].concat(refs.map((r) => "lfi:sub:" + r)))) || [];
    const list = raws.map((raw) => safeParseJson(raw, null)).filter(Boolean);
    if (list.length) return list;
  }
  const all = (await listSubmissions(200)) || [];
  return all.filter((s) => s.username === username);
}

/* ---------------- Community Posts (Moderated: Text + Code Only) ---------------- */
async function savePost(post) {
  if (!kvConfig()) return false;
  await kv(["SET", "lfi:post:" + post.id, JSON.stringify(post)]);
  await kv(["LREM", "lfi:user_posts:" + post.username, 0, post.id]);
  await kv(["LPUSH", "lfi:user_posts:" + post.username, post.id]);
  await kv(["LREM", "lfi:posts_all", 0, post.id]);
  await kv(["LPUSH", "lfi:posts_all", post.id]);
  await kv(["LREM", "lfi:community_feed", 0, post.id]);
  await kv(["LREM", "lfi:posts", 0, post.id]);
  if (post.status === "approved") {
    await kv(["LPUSH", "lfi:community_feed", post.id]);
  }
  return true;
}

async function getPost(id) {
  if (!kvConfig() || !id) return null;
  return safeParseJson(await kv(["GET", "lfi:post:" + id]), null);
}

async function batchGetPosts(ids) {
  if (!kvConfig() || !ids.length) return [];
  const seen = new Set();
  const uniq = ids.filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (!uniq.length) return [];
  const raws = (await kv(["MGET"].concat(uniq.map((id) => "lfi:post:" + id)))) || [];
  return raws.map((raw) => safeParseJson(raw, null)).filter(Boolean);
}

async function listUserPosts(username) {
  if (!kvConfig() || !username) return [];
  const ids = (await kv(["LRANGE", "lfi:user_posts:" + username, 0, 99])) || [];
  return batchGetPosts(ids);
}

async function listAllPosts(limit) {
  if (!kvConfig()) return [];
  const max = Math.min(Math.max(Number(limit) || 150, 1), 300);
  const ids = (await kv(["LRANGE", "lfi:posts_all", 0, max - 1])) || [];
  const legacyIds = (await kv(["LRANGE", "lfi:posts", 0, 99])) || [];
  return batchGetPosts(ids.concat(legacyIds));
}

async function listApprovedPosts(limit) {
  if (!kvConfig()) return [];
  const max = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const ids = (await kv(["LRANGE", "lfi:community_feed", 0, max - 1])) || [];
  const posts = await batchGetPosts(ids);
  return posts.filter((p) => p && p.status === "approved");
}

async function deletePost(username, id) {
  if (!kvConfig() || !username || !id) return false;
  await kv(["DEL", "lfi:post:" + id, "lfi:post_up:" + id, "lfi:post_comments:" + id]);
  await kv(["LREM", "lfi:user_posts:" + username, 0, id]);
  await kv(["LREM", "lfi:posts_all", 0, id]);
  await kv(["LREM", "lfi:community_feed", 0, id]);
  await kv(["LREM", "lfi:posts", 0, id]);
  return true;
}

async function enrichPosts(posts, viewerUsername) {
  if (!posts.length || !kvConfig()) return [];
  const cmds = [];
  for (const p of posts) {
    cmds.push(["SCARD", "lfi:post_up:" + p.id]);
    cmds.push(["LLEN", "lfi:post_comments:" + p.id]);
    cmds.push(["GET", "lfi:user:" + p.username]);
    if (viewerUsername) cmds.push(["SISMEMBER", "lfi:post_up:" + p.id, viewerUsername]);
  }
  const stride = viewerUsername ? 4 : 3;
  const res = await kvPipeline(cmds);
  return posts.map((p, idx) => {
    const base = idx * stride;
    const upvotes = Number(res[base] || 0);
    const commentCount = Number(res[base + 1] || 0);
    const author = safeParseJson(res[base + 2], null);
    const viewerUpvoted = viewerUsername ? Boolean(Number(res[base + 3] || 0)) : false;
    return Object.assign({}, p, {
      authorName: (author && author.name) || p.authorName || p.username,
      authorRole: (author && author.role) || "user",
      authorIsFounder: isFounder(author),
      upvotes,
      commentCount,
      viewerUpvoted,
    });
  });
}

async function togglePostUpvote(postId, username) {
  const isMember = Number(await kv(["SISMEMBER", "lfi:post_up:" + postId, username])) === 1;
  if (isMember) await kv(["SREM", "lfi:post_up:" + postId, username]);
  else await kv(["SADD", "lfi:post_up:" + postId, username]);
  const upvotes = Number((await kv(["SCARD", "lfi:post_up:" + postId])) || 0);
  return { upvoted: !isMember, upvotes };
}

async function listPostComments(postId, limit) {
  if (!kvConfig() || !postId) return [];
  const max = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const raws = (await kv(["LRANGE", "lfi:post_comments:" + postId, 0, max - 1])) || [];
  return raws.map((r) => safeParseJson(r, null)).filter(Boolean).reverse();
}

async function addPostComment(postId, comment) {
  if (!kvConfig() || !postId) return null;
  const entry = {
    id: "c_" + crypto.randomBytes(6).toString("hex"),
    user: comment.user,
    authorName: String(comment.authorName || comment.user).slice(0, 60),
    text: String(comment.text || "").slice(0, 2000),
    at: new Date().toISOString(),
  };
  await kv(["LPUSH", "lfi:post_comments:" + postId, JSON.stringify(entry)]);
  await kv(["LTRIM", "lfi:post_comments:" + postId, 0, 199]);
  return entry;
}

/* ---------------- Notifications ---------------- */
async function pushNotification(username, notif) {
  if (!kvConfig() || !username) return false;
  const item = {
    id: "n_" + crypto.randomBytes(6).toString("hex"),
    title: String(notif.title || "").slice(0, 120),
    body: String(notif.body || "").slice(0, 400),
    type: String(notif.type || "info").slice(0, 24),
    link: String(notif.link || "").slice(0, 200),
    read: false,
    at: new Date().toISOString(),
  };
  await kv(["LPUSH", "lfi:notif:" + username, JSON.stringify(item)]);
  await kv(["LTRIM", "lfi:notif:" + username, 0, 49]);
  return true;
}

async function listNotifications(username) {
  if (!kvConfig() || !username) return [];
  const raws = (await kv(["LRANGE", "lfi:notif:" + username, 0, 49])) || [];
  return raws.map((raw) => safeParseJson(raw, null)).filter(Boolean);
}

async function markNotificationsRead(username, targetId) {
  if (!kvConfig() || !username) return 0;
  const list = await listNotifications(username);
  let changed = 0;
  const updated = list.map((n) => {
    if (!n.read && (!targetId || targetId === "all" || n.id === targetId)) {
      changed++;
      return Object.assign({}, n, { read: true });
    }
    return n;
  });
  if (changed > 0) {
    await kv(["DEL", "lfi:notif:" + username]);
    for (let i = updated.length - 1; i >= 0; i--) {
      await kv(["LPUSH", "lfi:notif:" + username, JSON.stringify(updated[i])]);
    }
  }
  return changed;
}

/* ---------------- Maker Followers ---------------- */
async function toggleFollowMaker(targetUsername, followerUsername) {
  if (!kvConfig() || !targetUsername || !followerUsername) return null;
  const fKey = "lfi:followers:" + targetUsername;
  const gKey = "lfi:following:" + followerUsername;
  const isFollowing = Number(await kv(["SISMEMBER", fKey, followerUsername])) === 1;
  if (isFollowing) {
    await kv(["SREM", fKey, followerUsername]);
    await kv(["SREM", gKey, targetUsername]);
  } else {
    await kv(["SADD", fKey, followerUsername]);
    await kv(["SADD", gKey, targetUsername]);
  }
  const followerCount = Number((await kv(["SCARD", fKey])) || 0);
  return { following: !isFollowing, followerCount };
}

async function getFollowCounts(targetUsername, viewerUsername) {
  if (!kvConfig() || !targetUsername) {
    return { followerCount: 0, followingCount: 0, viewerFollowing: false };
  }
  const cmds = [
    ["SCARD", "lfi:followers:" + targetUsername],
    ["SCARD", "lfi:following:" + targetUsername],
  ];
  if (viewerUsername && viewerUsername !== targetUsername) {
    cmds.push(["SISMEMBER", "lfi:followers:" + targetUsername, viewerUsername]);
  }
  const res = await kvPipeline(cmds);
  return {
    followerCount: Number(res[0] || 0),
    followingCount: Number(res[1] || 0),
    viewerFollowing: viewerUsername && viewerUsername !== targetUsername ? Boolean(Number(res[2] || 0)) : false,
  };
}

async function notifyFollowersOfLaunch(makerUsername, submission) {
  if (!kvConfig() || !makerUsername || !submission) return 0;
  const followers = (await kv(["SMEMBERS", "lfi:followers:" + makerUsername])) || [];
  if (!followers.length) return 0;
  const toolName = String(submission.name || submission.slug || "a new tool").slice(0, 80);
  const link = submission.slug ? "/p/" + encodeURIComponent(submission.slug) + "/" : "/launches/";
  let sent = 0;
  for (const f of followers) {
    if (!f || f === makerUsername) continue;
    await pushNotification(f, {
      title: "@" + makerUsername + " launched " + toolName,
      body: submission.tagline
        ? String(submission.tagline).slice(0, 180)
        : "Check out their new launch on LookForIt.xyz.",
      type: "launch",
      link,
    });
    sent++;
  }
  return sent;
}

/* ---------------- Ask-the-Maker Q&A (Strictly Moderated: Text + Code Only) ---------------- */
async function saveQuestion(q) {
  if (!kvConfig() || !q || !q.id) return false;
  await kv(["SET", "lfi:qa:" + q.id, JSON.stringify(q)]);
  if (q.slug) {
    await kv(["LREM", "lfi:qa_tool:" + q.slug, 0, q.id]);
    await kv(["LPUSH", "lfi:qa_tool:" + q.slug, q.id]);
  }
  await kv(["LREM", "lfi:qa_all", 0, q.id]);
  await kv(["LPUSH", "lfi:qa_all", q.id]);
  await kv(["LTRIM", "lfi:qa_all", 0, 499]);
  if (q.askedBy) {
    await kv(["LREM", "lfi:qa_user:" + q.askedBy, 0, q.id]);
    await kv(["LPUSH", "lfi:qa_user:" + q.askedBy, q.id]);
  }
  return true;
}

async function getQuestion(id) {
  if (!kvConfig() || !id) return null;
  return safeParseJson(await kv(["GET", "lfi:qa:" + id]), null);
}

async function batchGetQuestions(ids) {
  if (!kvConfig() || !ids.length) return [];
  const seen = new Set();
  const uniq = ids.filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (!uniq.length) return [];
  const raws = (await kv(["MGET"].concat(uniq.map((id) => "lfi:qa:" + id)))) || [];
  return raws.map((r) => safeParseJson(r, null)).filter(Boolean);
}

async function listToolQuestions(slug, limit) {
  if (!kvConfig() || !slug) return [];
  const max = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const ids = (await kv(["LRANGE", "lfi:qa_tool:" + slug, 0, max - 1])) || [];
  return batchGetQuestions(ids);
}

async function listUserQuestions(username, limit) {
  if (!kvConfig() || !username) return [];
  const max = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const ids = (await kv(["LRANGE", "lfi:qa_user:" + username, 0, max - 1])) || [];
  return batchGetQuestions(ids);
}

async function listAllQuestions(limit) {
  if (!kvConfig()) return [];
  const max = Math.min(Math.max(Number(limit) || 150, 1), 300);
  const ids = (await kv(["LRANGE", "lfi:qa_all", 0, max - 1])) || [];
  return batchGetQuestions(ids);
}

async function deleteQuestion(q) {
  if (!kvConfig() || !q || !q.id) return false;
  await kv(["DEL", "lfi:qa:" + q.id]);
  if (q.slug) await kv(["LREM", "lfi:qa_tool:" + q.slug, 0, q.id]);
  await kv(["LREM", "lfi:qa_all", 0, q.id]);
  if (q.askedBy) await kv(["LREM", "lfi:qa_user:" + q.askedBy, 0, q.id]);
  return true;
}

/* ---------------- DPDP Act (India): Data Export & Full Erasure ---------------- */
async function exportUserData(username) {
  const user = safeParseJson(await kv(["GET", "lfi:user:" + username]), null);
  if (!user) return null;
  const [submissions, posts, notifications, payIds, followCounts, following, questionsAsked, waitlistRaw] = await Promise.all([
    listUserSubmissions(username),
    listUserPosts(username),
    listNotifications(username),
    kv(["LRANGE", "lfi:user_payments:" + username, 0, 99]),
    getFollowCounts(username, null),
    kv(["SMEMBERS", "lfi:following:" + username]),
    listUserQuestions(username, 100),
    kv(["LRANGE", "lfi:featured_waitlist", 0, 199]),
  ]);
  let payments = [];
  if (Array.isArray(payIds) && payIds.length) {
    const raws = (await kv(["MGET"].concat(payIds.map((id) => "lfi:pay:" + id)))) || [];
    payments = raws.map((r) => safeParseJson(r, null)).filter(Boolean);
  }
  const featuredWaitlist = (waitlistRaw || [])
    .map((r) => safeParseJson(r, null))
    .filter((w) => w && w.username === username);
  let newsletter = null;
  if (user.email) {
    const eh = crypto.createHash("sha256").update(String(user.email).trim().toLowerCase()).digest("hex").slice(0, 24);
    const nlRec = safeParseJson(await kv(["GET", "lfi:nl:sub:" + eh]), null);
    if (nlRec) {
      newsletter = {
        status: nlRec.status || "unknown",
        subscribedAt: nlRec.createdAt || nlRec.subscribedAt || null,
        confirmedAt: nlRec.confirmedAt || null,
      };
    }
  }
  return {
    exportedAt: new Date().toISOString(),
    dataFiduciary: "Syeds Enterprises (LookForIt.xyz)",
    law: "Digital Personal Data Protection Act, 2023 (India)",
    profile: stripPrivateUser(user),
    submissions,
    communityPosts: posts,
    questionsAsked,
    followers: {
      followerCount: followCounts.followerCount,
      followingCount: followCounts.followingCount,
      following: Array.isArray(following) ? following : [],
    },
    notifications,
    payments,
    featuredWaitlist,
    newsletter,
  };
}

async function eraseUserData(username, email) {
  await destroyAllUserSessions(username);
  // Delete all community posts (plus their comments & upvotes)
  const posts = await listUserPosts(username);
  for (const p of posts) {
    if (p && p.id) await deletePost(username, p.id);
  }
  await kv(["DEL", "lfi:user_posts:" + username]);

  // Delete all Ask-the-Maker questions asked by this user
  const asked = await listUserQuestions(username, 200);
  for (const q of asked) {
    if (q && q.id) await deleteQuestion(q);
  }
  await kv(["DEL", "lfi:qa_user:" + username]);

  // Clean up follower/following graph edges
  const following = (await kv(["SMEMBERS", "lfi:following:" + username])) || [];
  for (const target of following) {
    if (target) await kv(["SREM", "lfi:followers:" + target, username]);
  }
  const followers = (await kv(["SMEMBERS", "lfi:followers:" + username])) || [];
  for (const f of followers) {
    if (f) await kv(["SREM", "lfi:following:" + f, username]);
  }
  await kv(["DEL", "lfi:following:" + username, "lfi:followers:" + username]);

  // Remove user's entries from Featured waiting list
  const waitlistRaw = (await kv(["LRANGE", "lfi:featured_waitlist", 0, 199])) || [];
  for (const raw of waitlistRaw) {
    const entry = safeParseJson(raw, null);
    if (entry && entry.username === username) {
      await kv(["LREM", "lfi:featured_waitlist", 0, raw]);
    }
  }

  // Scrub personal email & username from user's submissions (or remove unlaunched pending ones)
  const subs = await listUserSubmissions(username);
  for (const s of subs) {
    if (!s || !s.ref) continue;
    if (/launched/i.test(s.status || "")) {
      s.email = "";
      s.username = "";
      s.erasedAt = new Date().toISOString();
      await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
    } else {
      await kv(["DEL", "lfi:sub:" + s.ref]);
      await kv(["LREM", "lfi:queue", 0, s.ref]);
    }
  }
  // Anonymize personal handle on payment records while preserving non-personal receipt ledger
  const payIds = (await kv(["LRANGE", "lfi:user_payments:" + username, 0, 99])) || [];
  for (const pid of payIds) {
    const pRec = safeParseJson(await kv(["GET", "lfi:pay:" + pid]), null);
    if (pRec) {
      pRec.username = "erased_user";
      pRec.erasedAt = new Date().toISOString();
      await kv(["SET", "lfi:pay:" + pid, JSON.stringify(pRec)]);
    }
  }
  await kv(["DEL", "lfi:user_payments:" + username]);
  await kv(["DEL", "lfi:user_subs:" + username]);
  await kv(["DEL", "lfi:notif:" + username]);
  if (email) {
    await kv(["DEL", "lfi:email:" + email]);
    const eh = crypto.createHash("sha256").update(String(email).trim().toLowerCase()).digest("hex").slice(0, 24);
    await kv(["DEL", "lfi:nl:sub:" + eh]);
    await kv(["SREM", "lfi:nl:confirmed", eh]);
    await kv(["SREM", "lfi:nl:pending", eh]);
    await kv(["SREM", "lfi:nl:unsubscribed", eh]);
  }
  const prevVerifyHash = await kv(["GET", "lfi:everify_user:" + username]);
  if (prevVerifyHash) await kv(["DEL", "lfi:everify:" + prevVerifyHash]);
  await kv(["DEL", "lfi:everify_user:" + username]);
  await kv(["DEL", "lfi:2fa_pending:" + username]);
  await kv(["SREM", "lfi:badge:early_makers", username]);
  await kv(["SREM", "lfi:users", username]);
  await kv(["DEL", "lfi:user:" + username]);
  return {
    deletedPosts: posts.length,
    deletedQuestions: asked.length,
    processedSubmissions: subs.length,
    anonymizedPayments: payIds.length,
  };
}

/* ---------------- Password Hashing & Sessions ---------------- */
function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(pw), salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(pw, salt, expected) {
  if (!pw || !salt || !expected) return false;
  const { hash } = hashPassword(pw, salt);
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(String(expected), "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getSessionToken(req) {
  const cookie = (req && req.headers && req.headers.cookie) || "";
  const m = cookie.match(/(?:^|;\s*)lfi_session=([a-f0-9]{64})(?:;|$)/);
  return m ? m[1] : null;
}

async function createSession(username) {
  const token = crypto.randomBytes(32).toString("hex");
  await kv(["SET", "lfi:sess:" + token, username, "EX", SESSION_TTL_SEC]);
  await kv(["SADD", "lfi:user_sessions:" + username, token]);
  return token;
}

async function sessionUser(req) {
  const token = getSessionToken(req);
  if (!token || !kvConfig()) return null;
  return await kv(["GET", "lfi:sess:" + token]);
}

async function destroySession(req) {
  const token = getSessionToken(req);
  if (!token || !kvConfig()) return false;
  const username = await kv(["GET", "lfi:sess:" + token]);
  await kv(["DEL", "lfi:sess:" + token]);
  if (username) await kv(["SREM", "lfi:user_sessions:" + username, token]);
  return true;
}

async function destroyAllUserSessions(username) {
  if (!kvConfig() || !username) return 0;
  const tokens = (await kv(["SMEMBERS", "lfi:user_sessions:" + username])) || [];
  if (tokens.length) {
    await kv(["DEL"].concat(tokens.map((t) => "lfi:sess:" + t)));
  }
  await kv(["DEL", "lfi:user_sessions:" + username]);
  return tokens.length;
}

function isSecureRequest(req) {
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") return true;
  const proto = String((req && req.headers && req.headers["x-forwarded-proto"]) || "");
  return proto.split(",")[0].trim() === "https";
}

function setSessionCookie(res, token, req) {
  const secure = isSecureRequest(req) ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    "lfi_session=" + token + "; Path=/; HttpOnly" + secure + "; SameSite=Lax; Max-Age=" + SESSION_TTL_SEC
  );
}

function clearSessionCookie(res, req) {
  const secure = isSecureRequest(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", "lfi_session=; Path=/; HttpOnly" + secure + "; SameSite=Lax; Max-Age=0");
}

async function rateLimit(key, max, windowSec) {
  if (!kvConfig()) return true;
  const n = await kv(["INCR", "lfi:rl:" + key]);
  if (n === 1) await kv(["EXPIRE", "lfi:rl:" + key, windowSec]);
  return n <= max;
}

/* ---------------- SSRF-Safe Badge Fetch & HTTP Helpers ---------------- */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v.startsWith("fe80") || v.startsWith("fc") || v.startsWith("fd") ||
    v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}

async function safeFetchText(rawUrl) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= 3; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw new Error("unsupported scheme");
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("blocked host");
    if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error("blocked address"); }
    else {
      const addrs = await dns.lookup(host, { all: true });
      if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("blocked address");
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    let res;
    try {
      res = await fetch(url.toString(), {
        redirect: "manual",
        signal: ctrl.signal,
        headers: { "User-Agent": "LookForItBadgeVerifier/1.0 (+https://lookforit.xyz/badge/)" },
      });
    } finally { clearTimeout(t); }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc || hop === 3) throw new Error("too many redirects");
      url = new URL(loc, url);
      continue;
    }
    if (!res.ok) throw new Error("site returned " + res.status);
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 512 * 1024) { try { await reader.cancel(); } catch (e) {} break; }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new Error("too many redirects");
}

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(obj));
}

async function readJson(req) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > 64 * 1024) throw new Error("too large");
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function readRawBody(req, maxBytes) {
  const cap = maxBytes || 128 * 1024;
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > cap) throw new Error("too large");
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/* ---------------- Founder Role & Email Verification ---------------- */
function isFounder(u) {
  return Boolean(u && u.role === "founder");
}

function isEmailVerified(u) {
  // Existing pre-rollout accounts (missing emailVerified field) are grandfathered as verified.
  // Founder accounts are always exempt from verification restrictions.
  return Boolean(u && (isFounder(u) || u.emailVerified !== false));
}

async function getUserByUsername(username) {
  if (!kvConfig() || !username) return null;
  return safeParseJson(await kv(["GET", "lfi:user:" + username]), null);
}

async function requireVerifiedUser(req, res) {
  const u = await sessionUser(req);
  if (!u) {
    json(res, 401, { error: "Sign in first." });
    return { ok: false };
  }
  const user = await getUserByUsername(u);
  if (!user) {
    json(res, 401, { error: "Sign in first." });
    return { ok: false };
  }
  if (!isEmailVerified(user)) {
    json(res, 403, {
      error: "Verify your email to unlock submissions, posts, comments, upvotes, and upgrades.",
      emailVerificationRequired: true,
    });
    return { ok: false };
  }
  return { ok: true, username: u, user, isFounder: isFounder(user) };
}

async function founderMapForUsernames(usernames) {
  const map = {};
  if (!kvConfig() || !Array.isArray(usernames) || !usernames.length) return map;
  const uniq = Array.from(new Set(usernames.filter((u) => typeof u === "string" && u.length > 0)));
  if (!uniq.length) return map;
  const raws = (await kv(["MGET"].concat(uniq.map((u) => "lfi:user:" + u)))) || [];
  for (let i = 0; i < uniq.length; i++) {
    const rec = safeParseJson(raws[i], null);
    map[uniq[i]] = isFounder(rec);
  }
  return map;
}

function verifyTokenSecret() {
  return String(
    process.env.EMAIL_VERIFY_SECRET ||
    process.env.ADMIN_PASSWORD ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    "lfi-verify-v1"
  );
}

function signVerifyRaw(raw) {
  return crypto.createHmac("sha256", verifyTokenSecret()).update("lfi:everify:" + raw, "utf8").digest("hex");
}

function hashVerifyToken(token) {
  return crypto.createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

async function createEmailVerifyToken(username, email, purpose) {
  if (!kvConfig() || !username || !email) return null;
  const raw = crypto.randomBytes(32).toString("hex");
  const sig = signVerifyRaw(raw);
  const token = raw + "." + sig;
  const hash = hashVerifyToken(token);
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPurpose = purpose === "email_change" ? "email_change" : "signup";

  // Invalidate any previous unused verification token for this user
  const prevHash = await kv(["GET", "lfi:everify_user:" + username]);
  if (prevHash) {
    await kv(["DEL", "lfi:everify:" + prevHash]);
  }

  const now = Date.now();
  const rec = {
    username,
    email: cleanEmail,
    purpose: cleanPurpose,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + EMAIL_VERIFY_TTL_SEC * 1000).toISOString(),
  };
  await kv(["SET", "lfi:everify:" + hash, JSON.stringify(rec), "EX", EMAIL_VERIFY_TTL_SEC]);
  await kv(["SET", "lfi:everify_user:" + username, hash, "EX", EMAIL_VERIFY_TTL_SEC]);
  return token;
}

async function consumeEmailVerifyToken(token) {
  const s = String(token || "").trim();
  const m = s.match(/^([a-f0-9]{64})\.([a-f0-9]{64})$/);
  if (!m) {
    return { ok: false, error: "Invalid verification link. Please request a new one below." };
  }
  const expectedSig = signVerifyRaw(m[1]);
  if (!isSafeEqual(m[2], expectedSig)) {
    return { ok: false, error: "Invalid verification link. Please request a new one below." };
  }
  const hash = hashVerifyToken(s);
  const rawRec = await kv(["GET", "lfi:everify:" + hash]);
  if (!rawRec) {
    return { ok: false, error: "This verification link is invalid, already used, or has expired." };
  }
  // Atomic single-use consumption: only one concurrent caller can win DEL === 1
  const deleted = Number(await kv(["DEL", "lfi:everify:" + hash]));
  if (deleted !== 1) {
    return { ok: false, error: "This verification link has already been used." };
  }
  const rec = safeParseJson(rawRec, null);
  if (!rec || !rec.username || !rec.email) {
    return { ok: false, error: "Verification token data is invalid." };
  }
  const currentPtr = await kv(["GET", "lfi:everify_user:" + rec.username]);
  if (currentPtr === hash) {
    await kv(["DEL", "lfi:everify_user:" + rec.username]);
  }
  const expMs = Date.parse(rec.expiresAt || "");
  if (!Number.isFinite(expMs) || Date.now() > expMs) {
    return { ok: false, expired: true, error: "This verification link has expired (24-hour limit). Request a new one below." };
  }
  return { ok: true, rec };
}

function stripPrivateUser(u) {
  if (!u) return null;
  const { passHash, passSalt, twoFactor, ...pub } = u;
  pub.role = pub.role || "user";
  pub.isFounder = isFounder(u);
  pub.emailVerified = isEmailVerified(u);
  const tfEnabled = Boolean(twoFactor && twoFactor.enabled && twoFactor.secretEnc);
  pub.twoFactorEnabled = tfEnabled;
  pub.twoFactor = tfEnabled
    ? {
        enabled: true,
        enabledAt: twoFactor.enabledAt || null,
        backupCodesRemaining: Array.isArray(twoFactor.backupCodeHashes)
          ? twoFactor.backupCodeHashes.filter((c) => c && c.hash && !c.usedAt).length
          : 0,
      }
    : { enabled: false, enabledAt: null, backupCodesRemaining: 0 };
  return pub;
}

module.exports = {
  CONSENT_VERSION, EMAIL_VERIFY_TTL_SEC, kvConfig, kv, kvPipeline, safeParseJson, isSafeEqual, safeUrl,
  clientIp, isBotHoneypot, hasDisallowedMedia,
  isBotUserAgent, todayUtc, lastNDaysUtc, statKey,
  checkCsrf, securityGuard,
  isIpBlocked, blockIp, unblockIp, listBlockedIps,
  isLockedOut, recordFailure, clearFailures, appendAudit, listAuditLog,
  saveSubmission, saveSubmissionIfNew, getSubmission, listSubmissions, listSubmissionsPage, listUserSubmissions,
  savePost, getPost, listUserPosts, listAllPosts, listApprovedPosts, deletePost,
  enrichPosts, togglePostUpvote, listPostComments, addPostComment,
  pushNotification, listNotifications, markNotificationsRead,
  toggleFollowMaker, getFollowCounts, notifyFollowersOfLaunch,
  saveQuestion, getQuestion, listToolQuestions, listUserQuestions, listAllQuestions, deleteQuestion,
  exportUserData, eraseUserData,
  isFounder, isEmailVerified, getUserByUsername, requireVerifiedUser, founderMapForUsernames,
  hashVerifyToken, createEmailVerifyToken, consumeEmailVerifyToken,
  hashPassword, verifyPassword, getSessionToken, createSession,
  sessionUser, destroySession, destroyAllUserSessions,
  setSessionCookie, clearSessionCookie, rateLimit,
  safeFetchText, json, readJson, readRawBody, stripPrivateUser,
};
