// Shared helpers for LookForIt platform API (Vercel serverless).
// Storage: Upstash Redis REST API via UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
// (also accepts legacy KV_REST_API_URL + KV_REST_API_TOKEN aliases).
// Without those env vars, kvConfig() returns null and endpoints report 503 / stored:false —
// never fake persistence.
const crypto = require("crypto");
const dns = require("dns").promises;
const net = require("net");

const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
const MAX_QUEUE_SCAN = 250;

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
  if (!r.ok) throw new Error("kv " + r.status);
  const data = await r.json();
  if (data && data.error) throw new Error("kv " + data.error);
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
  if (!r.ok) throw new Error("kv pipeline " + r.status);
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

// Reject embedded image/video/iframe/data-URI media outside text + code intent
function hasDisallowedMedia(text) {
  const s = String(text || "");
  if (/!\[[^\]]*\]\([^)]+\)/.test(s)) return true; // markdown image ![alt](url)
  if (/<\s*(img|video|audio|source|picture|iframe|object|embed)\b/i.test(s)) return true;
  if (/data\s*:\s*(image|video|audio)\//i.test(s)) return true;
  return false;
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
  // Legacy key cleanup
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
  // Defense-in-depth: strictly enforce approved status before public return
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
      upvotes,
      commentCount,
      viewerUpvoted,
    });
  });
}

async function togglePostUpvote(postId, username) {
  const isMember = Number(await kv(["SISMEMBER", "lfi:post_up:" + postId, username])) === 1;
  if (isMember) {
    await kv(["SREM", "lfi:post_up:" + postId, username]);
  } else {
    await kv(["SADD", "lfi:post_up:" + postId, username]);
  }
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
  const cookie = req.headers.cookie || "";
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

function stripPrivateUser(u) {
  if (!u) return null;
  const { passHash, passSalt, ...pub } = u;
  return pub;
}

module.exports = {
  kvConfig, kv, kvPipeline, safeParseJson, isSafeEqual, hasDisallowedMedia,
  saveSubmission, getSubmission, listSubmissions, listUserSubmissions,
  savePost, getPost, listUserPosts, listAllPosts, listApprovedPosts, deletePost,
  enrichPosts, togglePostUpvote, listPostComments, addPostComment,
  pushNotification, listNotifications, markNotificationsRead,
  hashPassword, verifyPassword, getSessionToken, createSession,
  sessionUser, destroySession, destroyAllUserSessions,
  setSessionCookie, clearSessionCookie, rateLimit,
  safeFetchText, json, readJson, stripPrivateUser,
};
