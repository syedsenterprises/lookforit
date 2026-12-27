// Shared helpers for LookForIt launch API (Vercel serverless).
// Storage: Upstash/Vercel KV REST when KV_REST_API_URL + KV_REST_API_TOKEN
// (or UPSTASH_REDIS_REST_URL/TOKEN) are set. Without them, stored=false and
// the email flow remains authoritative — never fake persistence.
const dns = require("dns").promises;
const net = require("net");

function kvConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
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
  return (await r.json()).result;
}
async function saveSubmission(s) {
  if (!kvConfig()) return false;
  await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
  await kv(["LPUSH", "lfi:queue", s.ref]);
  return true;
}
async function getSubmission(ref) {
  if (!kvConfig()) return null;
  const raw = await kv(["GET", "lfi:sub:" + ref]);
  return raw ? JSON.parse(raw) : null;
}
async function listSubmissions(limit) {
  if (!kvConfig()) return null;
  const refs = (await kv(["LRANGE", "lfi:queue", 0, (limit || 100) - 1])) || [];
  const out = [];
  for (const ref of refs) { const s = await getSubmission(ref); if (s) out.push(s); }
  return out;
}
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
  return v === "::1" || v.startsWith("fe80") || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}
// SSRF-safe fetch: http/https only, DNS resolved + private IPs blocked,
// 8s timeout, 512KB cap, max 3 redirects revalidated each hop.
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
        redirect: "manual", signal: ctrl.signal,
        headers: { "User-Agent": "LookForItBadgeVerifier/1.0 (+https://lookforit.xyz/badge/)" },
      });
    } finally { clearTimeout(t); }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      if (!loc || hop === 3) throw new Error("too many redirects");
      url = new URL(loc, url); continue;
    }
    if (!res.ok) throw new Error("site returned " + res.status);
    const reader = res.body.getReader(); const chunks = []; let total = 0;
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
  const chunks = []; let total = 0;
  for await (const c of req) { total += c.length; if (total > 64 * 1024) throw new Error("too large"); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
module.exports = { kvConfig, saveSubmission, getSubmission, listSubmissions, safeFetchText, json, readJson };
// --- auth/session helpers (appended; re-exported below) ---
const crypto = require("crypto");
function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pw, salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(pw, salt, expected) {
  const { hash } = hashPassword(pw, salt);
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(expected, "hex"));
}
async function createSession(username) {
  const token = crypto.randomBytes(32).toString("hex");
  await kv(["SET", "lfi:sess:" + token, username, "EX", 60 * 60 * 24 * 30]);
  return token;
}
async function sessionUser(req) {
  const cookie = req.headers.cookie || "";
  const m = cookie.match(/lfi_session=([a-f0-9]{64})/);
  if (!m || !kvConfig()) return null;
  return await kv(["GET", "lfi:sess:" + m[1]]);
}
async function rateLimit(key, max, windowSec) {
  if (!kvConfig()) return true;
  const n = await kv(["INCR", "lfi:rl:" + key]);
  if (n === 1) await kv(["EXPIRE", "lfi:rl:" + key, windowSec]);
  return n <= max;
}
function setSessionCookie(res, token) {
  res.setHeader("Set-Cookie", "lfi_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + 60 * 60 * 24 * 30);
}
module.exports = Object.assign(module.exports, { kv, hashPassword, verifyPassword, createSession, sessionUser, rateLimit, setSessionCookie });
