#!/usr/bin/env node
// E2E & security test suite for:
//   - Maker email verification (signed 24h single-use token, hashed at rest, resend 3/hr, email change)
//   - Grandfathered pre-rollout accounts (missing emailVerified field)
//   - Unverified server-side blocks (403 on submit/post/comment/upvote/QA/payments)
//   - Founder account (role: "founder", admin-only assignment, badge exposure, rate/verify exemptions)
// Never prints raw verification tokens or secrets.
"use strict";

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { Readable } = require("stream");

const ROOT = path.join(__dirname, "..");

function makeRedisMock() {
  const kv = new Map();
  const lists = new Map();
  const sets = new Map();

  function exec(cmd) {
    const op = String(cmd[0] || "").toUpperCase();
    const k = cmd[1];
    switch (op) {
      case "GET": return kv.has(k) ? kv.get(k) : null;
      case "MGET": return cmd.slice(1).map((key) => (kv.has(key) ? kv.get(key) : null));
      case "SET": {
        const val = String(cmd[2]);
        const args = cmd.slice(3).map((x) => String(x).toUpperCase());
        if (args.includes("NX") && kv.has(k)) return null;
        kv.set(k, val);
        return "OK";
      }
      case "DEL": {
        let n = 0;
        for (const key of cmd.slice(1)) {
          if (kv.delete(key)) n++;
          if (lists.delete(key)) n++;
          if (sets.delete(key)) n++;
        }
        return n;
      }
      case "EXPIRE": return 1;
      case "INCR": {
        const next = Number(kv.get(k) || 0) + 1;
        kv.set(k, String(next));
        return next;
      }
      case "LPUSH": {
        if (!lists.has(k)) lists.set(k, []);
        const arr = lists.get(k);
        for (const v of cmd.slice(2)) arr.unshift(String(v));
        return arr.length;
      }
      case "LTRIM": {
        const arr = lists.get(k) || [];
        const start = Number(cmd[2]);
        const stop = Number(cmd[3]);
        lists.set(k, arr.slice(start, stop + 1));
        return "OK";
      }
      case "LREM": {
        const arr = lists.get(k) || [];
        const target = String(cmd[3]);
        const next = arr.filter((x) => x !== target);
        lists.set(k, next);
        return arr.length - next.length;
      }
      case "LRANGE": {
        const arr = lists.get(k) || [];
        const start = Number(cmd[2]);
        const stop = Number(cmd[3]);
        return arr.slice(start, stop < 0 ? undefined : stop + 1);
      }
      case "LLEN": return (lists.get(k) || []).length;
      case "SADD": {
        if (!sets.has(k)) sets.set(k, new Set());
        const s = sets.get(k);
        let added = 0;
        for (const v of cmd.slice(2)) {
          const sv = String(v);
          if (!s.has(sv)) { s.add(sv); added++; }
        }
        return added;
      }
      case "SREM": {
        const s = sets.get(k);
        if (!s) return 0;
        let rem = 0;
        for (const v of cmd.slice(2)) if (s.delete(String(v))) rem++;
        return rem;
      }
      case "SISMEMBER": return sets.has(k) && sets.get(k).has(String(cmd[2])) ? 1 : 0;
      case "SCARD": return sets.has(k) ? sets.get(k).size : 0;
      case "SMEMBERS": return sets.has(k) ? Array.from(sets.get(k)) : [];
      default: throw new Error("Unsupported mock Redis command: " + op);
    }
  }

  return { kv, lists, sets, exec };
}

function makeReq({ method = "GET", url = "/", headers = {}, body = null }) {
  const payload = body === null ? "" : (typeof body === "string" ? body : JSON.stringify(body));
  const stream = Readable.from(payload ? [Buffer.from(payload, "utf8")] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = Object.assign({ host: "127.0.0.1:3000" }, headers);
  stream.socket = { remoteAddress: "203.0.113.10" };
  return stream;
}

function makeRes() {
  const headers = {};
  let raw = "";
  return {
    statusCode: 200,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return headers[String(k).toLowerCase()]; },
    end(chunk) { if (chunk) raw += String(chunk); },
    raw() { return raw; },
    json() { return raw ? JSON.parse(raw) : {}; },
    cookieValue(name) {
      const sc = headers["set-cookie"] || "";
      const m = String(sc).match(new RegExp(name + "=([^;]+)"));
      return m ? m[1] : "";
    },
  };
}

function extractTokenFromEmail(email) {
  const text = String((email && email.text) || "");
  const m = text.match(/\/verify\/\?token=([a-f0-9]{64}\.[a-f0-9]{64})/);
  return m ? m[1] : "";
}

async function main() {
  const redis = makeRedisMock();
  const capturedEmails = [];

  const redisServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      try {
        const parsed = JSON.parse(body || "[]");
        if (req.url === "/pipeline") {
          const out = parsed.map((cmd) => ({ result: redis.exec(cmd) }));
          return res.end(JSON.stringify(out));
        }
        return res.end(JSON.stringify({ result: redis.exec(parsed) }));
      } catch (e) {
        res.statusCode = 500;
        return res.end(JSON.stringify({ error: e.message }));
      }
    });
  });

  const resendServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const payload = JSON.parse(body || "{}");
      capturedEmails.push(payload);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: "em_" + capturedEmails.length }));
    });
  });

  await new Promise((r) => redisServer.listen(0, "127.0.0.1", r));
  await new Promise((r) => resendServer.listen(0, "127.0.0.1", r));
  const redisUrl = "http://127.0.0.1:" + redisServer.address().port;
  const resendUrl = "http://127.0.0.1:" + resendServer.address().port;

  process.env.UPSTASH_REDIS_REST_URL = redisUrl;
  process.env.UPSTASH_REDIS_REST_TOKEN = "mock-redis-token";
  process.env.ADMIN_PASSWORD = "test-admin-password-strong";
  process.env.EMAIL_VERIFY_SECRET = "test-verify-secret-32bytes-local";
  process.env.RESEND_API_KEY = "re_mock_local";
  process.env.EMAIL_FROM = "LookForIt <hello@lookforit.xyz>";
  process.env.EMAIL_API_BASE = resendUrl;
  delete process.env.VERCEL;
  process.env.NODE_ENV = "test";

  const authHandler = require("../api/auth");
  const adminHandler = require("../api/admin");
  const paymentsHandler = require("../api/payments");
  const submitHandler = require("../api/_routes/submit");
  const postsHandler = require("../api/_routes/posts");
  const communityHandler = require("../api/_routes/community");
  const productHandler = require("../api/_routes/product");
  const qaHandler = require("../api/_routes/qa");
  const profileHandler = require("../api/_routes/profile");
  const { hashVerifyToken, hashPassword } = require("../api/_lib");

  let passed = 0;
  function ok(msg) {
    passed++;
    console.log("  PASS:", msg);
  }

  try {
    process.env.ADMIN_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    const { generateTotp } = require("../api/_admin_auth");
    const admLoginRes = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/",
      body: { action: "login", password: process.env.ADMIN_PASSWORD, totp: generateTotp(process.env.ADMIN_TOTP_SECRET) },
    }), admLoginRes);
    assert.strictEqual(admLoginRes.statusCode, 200, "Admin 2FA login should succeed");
    const adminHeaders = { cookie: "lfi_admin_session=" + admLoginRes.cookieValue("lfi_admin_session") };

    // --- 1. Signup + Verification email + Hashed at rest + Role lockout ---
    console.log("1. Signup, verification email, token hashing, role lockout");
    const sRes = makeRes();
    await authHandler(makeReq({
      method: "POST",
      url: "/api/auth/?action=signup",
      body: {
        username: "newmaker",
        name: "New Maker",
        email: "newmaker@example.com",
        password: "Password123!",
        consent: true,
        role: "founder", // Attempted privilege escalation!
        isFounder: true,
        emailVerified: true,
      },
    }), sRes);
    assert.strictEqual(sRes.statusCode, 200);
    const sJson = sRes.json();
    assert.strictEqual(sJson.verificationSent, true);
    assert.strictEqual(sJson.user.emailVerified, false, "new signup must be unverified");
    assert.strictEqual(sJson.user.role, "user", "signup must NEVER allow self-assigned founder role");
    assert.strictEqual(sJson.user.isFounder, false);
    const newCookie = "lfi_session=" + sRes.cookieValue("lfi_session");
    assert.ok(capturedEmails.length === 1, "verification email must be sent on signup");
    assert.strictEqual(capturedEmails[0].to[0], "newmaker@example.com");
    const rawTok1 = extractTokenFromEmail(capturedEmails[0]);
    assert.ok(rawTok1.length > 100, "email must include signed token link");

    // Verify raw token is NOT stored anywhere in Redis (hashed at rest!)
    const expectedHash = hashVerifyToken(rawTok1);
    assert.ok(redis.kv.has("lfi:everify:" + expectedHash), "hashed token must exist in Redis");
    for (const [k, v] of redis.kv.entries()) {
      assert.ok(!k.includes(rawTok1), "raw token must never appear in Redis keys");
      assert.ok(!String(v).includes(rawTok1), "raw token must never appear in Redis values");
    }
    ok("Signup creates unverified user, blocks founder escalation, sends email, hashes token at rest");

    // Seed an approved community post & approved product so we can test upvotes/comments/QA/payments
    const seedPost = {
      id: "p_seed01",
      username: "legacy_maker",
      authorName: "Legacy Maker",
      title: "Seed Post",
      body: "Hello community!",
      status: "approved",
      tag: "Community",
      createdAt: "2026-12-28T00:00:00Z",
      approvedAt: "2026-12-28T01:00:00Z",
    };
    redis.kv.set("lfi:post:p_seed01", JSON.stringify(seedPost));
    redis.exec(["LPUSH", "lfi:community_feed", "p_seed01"]);
    redis.exec(["LPUSH", "lfi:posts_all", "p_seed01"]);
    redis.exec(["LPUSH", "lfi:user_posts:legacy_maker", "p_seed01"]);

    const seedSub = {
      ref: "LFI-NEWM01",
      slug: "newmaker-tool",
      name: "NewMakerTool",
      url: "https://example.com",
      tagline: "A test tool",
      description: "Desc",
      category: "AI",
      pricing: "Free",
      email: "newmaker@example.com",
      path: "badge",
      username: "newmaker",
      status: "Approved — queued",
      launchDate: "2027-01-12",
    };
    redis.kv.set("lfi:sub:LFI-NEWM01", JSON.stringify(seedSub));
    redis.exec(["LPUSH", "lfi:queue", "LFI-NEWM01"]);
    redis.exec(["LPUSH", "lfi:user_subs:newmaker", "LFI-NEWM01"]);

    // --- 2. Unverified server-side blocks (403) ---
    console.log("2. Unverified account server-side blocks (403)");
    const meRes = makeRes();
    await authHandler(makeReq({ method: "GET", url: "/api/auth/?action=me", headers: { cookie: newCookie } }), meRes);
    assert.strictEqual(meRes.statusCode, 200);
    assert.strictEqual(meRes.json().user.emailVerified, false);

    const subBlock = makeRes();
    await submitHandler(makeReq({
      method: "POST", url: "/api/submit/", headers: { cookie: newCookie },
      body: { name: "BlockedTool", url: "https://example.com", tagline: "t", description: "d", category: "AI", pricing: "Free", email: "newmaker@example.com", path: "badge", consent: true },
    }), subBlock);
    assert.strictEqual(subBlock.statusCode, 403);
    assert.strictEqual(subBlock.json().emailVerificationRequired, true);

    const postBlock = makeRes();
    await postsHandler(makeReq({
      method: "POST", url: "/api/posts/", headers: { cookie: newCookie },
      body: { title: "Blocked Post", body: "Should fail" },
    }), postBlock);
    assert.strictEqual(postBlock.statusCode, 403);

    const commUpBlock = makeRes();
    await communityHandler(makeReq({
      method: "POST", url: "/api/community/", headers: { cookie: newCookie },
      body: { action: "upvote", id: "p_seed01" },
    }), commUpBlock);
    assert.strictEqual(commUpBlock.statusCode, 403);

    const commCmtBlock = makeRes();
    await communityHandler(makeReq({
      method: "POST", url: "/api/community/", headers: { cookie: newCookie },
      body: { action: "comment", id: "p_seed01", text: "Blocked comment" },
    }), commCmtBlock);
    assert.strictEqual(commCmtBlock.statusCode, 403);

    const prodUpBlock = makeRes();
    await productHandler(makeReq({
      method: "POST", url: "/api/product/?slug=newmaker-tool", headers: { cookie: newCookie },
      body: { action: "upvote" },
    }), prodUpBlock);
    assert.strictEqual(prodUpBlock.statusCode, 403);

    const prodCmtBlock = makeRes();
    await productHandler(makeReq({
      method: "POST", url: "/api/product/?slug=newmaker-tool", headers: { cookie: newCookie },
      body: { action: "comment", text: "Blocked product comment" },
    }), prodCmtBlock);
    assert.strictEqual(prodCmtBlock.statusCode, 403);

    const qaBlock = makeRes();
    await qaHandler(makeReq({
      method: "POST", url: "/api/qa/?action=ask", headers: { cookie: newCookie },
      body: { slug: "newmaker-tool", question: "Should be blocked?" },
    }), qaBlock);
    assert.strictEqual(qaBlock.statusCode, 403);

    const payFeatBlock = makeRes();
    await paymentsHandler(makeReq({
      method: "POST", url: "/api/payments/?action=create", headers: { cookie: newCookie },
      body: { ref: "LFI-NEWM01", plan: "featured" },
    }), payFeatBlock);
    assert.strictEqual(payFeatBlock.statusCode, 403);

    const payVerBlock = makeRes();
    await paymentsHandler(makeReq({
      method: "POST", url: "/api/payments/?action=create", headers: { cookie: newCookie },
      body: { ref: "LFI-NEWM01", plan: "verified" },
    }), payVerBlock);
    assert.strictEqual(payVerBlock.statusCode, 403);
    ok("Unverified account blocked server-side (403) on submit, post, comment, upvote, Q&A, Featured & Verified");

    // --- 3. Tampered / Expired / Single-use tokens & Resend 3/hr rate limit ---
    console.log("3. Tampered, expired, single-use tokens & resend rate limit (3/hr)");
    const badSig = makeRes();
    const tamperedTok = rawTok1.slice(0, -2) + (rawTok1.endsWith("00") ? "11" : "00");
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=verify_email", body: { token: tamperedTok } }), badSig);
    assert.strictEqual(badSig.statusCode, 400);

    // Honeypot check on resend
    const hpRes = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=resend_verification",
      headers: { cookie: newCookie }, body: { hp: "spam-bot" },
    }), hpRes);
    assert.strictEqual(hpRes.statusCode, 400);

    // Resend 1, 2, 3 succeed; 4th hits 429
    let latestTok = rawTok1;
    for (let i = 1; i <= 3; i++) {
      const rRes = makeRes();
      await authHandler(makeReq({
        method: "POST", url: "/api/auth/?action=resend_verification",
        headers: { cookie: newCookie }, body: {},
      }), rRes);
      assert.strictEqual(rRes.statusCode, 200, "resend #" + i + " must succeed");
      latestTok = extractTokenFromEmail(capturedEmails[capturedEmails.length - 1]);
    }
    const r4 = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=resend_verification",
      headers: { cookie: newCookie }, body: {},
    }), r4);
    assert.strictEqual(r4.statusCode, 429, "4th resend within 1h must return 429");

    // Old token #1 must be invalidated by resend!
    const oldTokUse = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=verify_email", body: { token: rawTok1 } }), oldTokUse);
    assert.strictEqual(oldTokUse.statusCode, 400);

    // Test expired token
    const latestHash = hashVerifyToken(latestTok);
    const savedRec = JSON.parse(redis.kv.get("lfi:everify:" + latestHash));
    const expiredRec = Object.assign({}, savedRec, { expiresAt: new Date(Date.now() - 60000).toISOString() });
    redis.kv.set("lfi:everify:" + latestHash, JSON.stringify(expiredRec));
    const expRes = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=verify_email", body: { token: latestTok } }), expRes);
    assert.strictEqual(expRes.statusCode, 400);
    assert.strictEqual(expRes.json().expired, true);

    // Restore valid expiry and verify single-use success + replay block
    redis.kv.set("lfi:everify:" + latestHash, JSON.stringify(savedRec));
    const verOk = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=verify_email", body: { token: latestTok } }), verOk);
    assert.strictEqual(verOk.statusCode, 200);
    assert.strictEqual(verOk.json().emailVerified, true);

    const replayRes = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=verify_email", body: { token: latestTok } }), replayRes);
    assert.strictEqual(replayRes.statusCode, 400, "reusing consumed token must fail (400)");
    ok("Tampered, invalidated, expired, and replayed tokens blocked; resend rate limit 3/hr enforced (4th=429)");

    // --- 4. Verified user unlocked ---
    console.log("4. Verified user unlocked");
    const subOk = makeRes();
    await submitHandler(makeReq({
      method: "POST", url: "/api/submit/", headers: { cookie: newCookie },
      body: { name: "AllowedTool", url: "https://example.com/a", tagline: "t", description: "d", category: "AI", pricing: "Free", email: "newmaker@example.com", path: "badge", consent: true },
    }), subOk);
    assert.strictEqual(subOk.statusCode, 200);

    const postOk = makeRes();
    await postsHandler(makeReq({
      method: "POST", url: "/api/posts/", headers: { cookie: newCookie },
      body: { title: "Allowed Post", body: "Now verified!" },
    }), postOk);
    assert.strictEqual(postOk.statusCode, 200);

    const payUnconf = makeRes();
    await paymentsHandler(makeReq({
      method: "POST", url: "/api/payments/?action=create", headers: { cookie: newCookie },
      body: { ref: "LFI-NEWM01", plan: "featured" },
    }), payUnconf);
    assert.strictEqual(payUnconf.statusCode, 503, "verified user passes email gate (reaches PayPal unconfigured 503, not 403)");
    ok("Verified user can submit, post, and pass email gate for checkout");

    // --- 5. Grandfathered pre-rollout account ---
    console.log("5. Grandfathered account (missing emailVerified field)");
    const { salt: lgSalt, hash: lgHash } = hashPassword("LegacyPass123!");
    redis.kv.set("lfi:user:legacy_maker", JSON.stringify({
      username: "legacy_maker",
      email: "legacy@example.com",
      name: "Legacy Maker",
      role: "user",
      createdAt: "2026-12-20T00:00:00Z",
      passSalt: lgSalt,
      passHash: lgHash,
      // Notice: NO emailVerified property!
    }));
    redis.kv.set("lfi:email:legacy@example.com", "legacy_maker");
    const lgLogin = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login",
      body: { id: "legacy_maker", password: "LegacyPass123!" },
    }), lgLogin);
    assert.strictEqual(lgLogin.statusCode, 200);
    assert.strictEqual(lgLogin.json().user.emailVerified, true, "grandfathered account must be treated as verified");
    const lgCookie = "lfi_session=" + lgLogin.cookieValue("lfi_session");
    const lgPost = makeRes();
    await postsHandler(makeReq({
      method: "POST", url: "/api/posts/", headers: { cookie: lgCookie },
      body: { title: "Legacy Post", body: "No lockout!" },
    }), lgPost);
    assert.strictEqual(lgPost.statusCode, 200);
    ok("Grandfathered account without emailVerified field remains verified and unrestricted");

    // --- 6. Email change requires verifying NEW address before replacing OLD ---
    console.log("6. Email change verification flow");
    // Reset resend bucket for newmaker so test can request email change
    redis.kv.delete("lfi:rl:verify-resend:newmaker");
    const dupEmail = makeRes();
    await profileHandler(makeReq({
      method: "POST", url: "/api/profile/", headers: { cookie: newCookie },
      body: { name: "New Maker", email: "legacy@example.com" },
    }), dupEmail);
    assert.strictEqual(dupEmail.statusCode, 409, "duplicate email must be rejected");

    const chRes = makeRes();
    await profileHandler(makeReq({
      method: "POST", url: "/api/profile/", headers: { cookie: newCookie },
      body: { name: "New Maker", email: "changed@example.com", role: "founder", isFounder: true },
    }), chRes);
    assert.strictEqual(chRes.statusCode, 200);
    assert.strictEqual(chRes.json().emailChangeRequested, true);
    assert.strictEqual(chRes.json().pendingEmailSent, true);
    assert.strictEqual(chRes.json().user.email, "newmaker@example.com", "old email MUST stay active until verified");
    assert.strictEqual(chRes.json().user.pendingEmail, "changed@example.com");
    assert.strictEqual(chRes.json().user.role, "user", "profile edit must NEVER allow role escalation");
    assert.strictEqual(chRes.json().user.isFounder, false);

    // Public profile must strip email AND pendingEmail
    const pubProf = makeRes();
    await profileHandler(makeReq({ method: "GET", url: "/api/profile/?username=newmaker" }), pubProf);
    assert.strictEqual(pubProf.statusCode, 200);
    assert.strictEqual(pubProf.json().profile.email, undefined);
    assert.strictEqual(pubProf.json().profile.pendingEmail, undefined);

    const chTok = extractTokenFromEmail(capturedEmails[capturedEmails.length - 1]);
    assert.strictEqual(capturedEmails[capturedEmails.length - 1].to[0], "changed@example.com");
    const chVer = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=verify_email", body: { token: chTok } }), chVer);
    assert.strictEqual(chVer.statusCode, 200);
    assert.strictEqual(chVer.json().purpose, "email_change");
    const updatedUser = JSON.parse(redis.kv.get("lfi:user:newmaker"));
    assert.strictEqual(updatedUser.email, "changed@example.com");
    assert.strictEqual(updatedUser.pendingEmail, "");
    assert.strictEqual(redis.kv.get("lfi:email:newmaker@example.com"), undefined);
    assert.strictEqual(redis.kv.get("lfi:email:changed@example.com"), "newmaker");
    ok("Email change keeps old email active until new link verifies, rejects duplicates, and strips pendingEmail publicly");

    // --- 7. Founder account (admin-assigned only, badges, full exemptions) ---
    console.log("7. Founder role (admin-only), badges across pages, and rate/verification exemptions");
    const { salt: fSalt, hash: fHash } = hashPassword("FounderPass123!");
    redis.kv.set("lfi:user:syedsenterprises", JSON.stringify({
      username: "syedsenterprises",
      email: "founder@syedsenterprises.org",
      emailVerified: false, // Even if explicitly false, founder MUST bypass verification!
      name: "Syeds Enterprises",
      role: "user",
      createdAt: "2026-12-01T00:00:00Z",
      passSalt: fSalt,
      passHash: fHash,
    }));
    redis.kv.set("lfi:email:founder@syedsenterprises.org", "syedsenterprises");

    // Promote via admin API (only supported mechanism besides DB seed)
    const promRes = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", headers: adminHeaders,
      body: { type: "user", action: "set_role", username: "syedsenterprises", role: "founder" },
    }), promRes);
    assert.strictEqual(promRes.statusCode, 200);
    assert.strictEqual(promRes.json().isFounder, true);

    const fLogin = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login",
      body: { id: "syedsenterprises", password: "FounderPass123!" },
    }), fLogin);
    assert.strictEqual(fLogin.statusCode, 200);
    assert.strictEqual(fLogin.json().user.isFounder, true);
    assert.strictEqual(fLogin.json().user.emailVerified, true, "founder bypasses email verification");
    const fCookie = "lfi_session=" + fLogin.cookieValue("lfi_session");

    // Founder posts >10 posts (exceeds 10/hr cap for normal users)
    for (let i = 1; i <= 12; i++) {
      const fp = makeRes();
      await postsHandler(makeReq({
        method: "POST", url: "/api/posts/", headers: { cookie: fCookie },
        body: { title: "Founder Post " + i, body: "Update " + i },
      }), fp);
      assert.strictEqual(fp.statusCode, 200, "founder post #" + i + " must bypass 10/hr limit");
    }

    // Founder submits >12 tools (exceeds 12/hr IP cap!)
    for (let i = 1; i <= 14; i++) {
      const fsRes = makeRes();
      await submitHandler(makeReq({
        method: "POST", url: "/api/submit/", headers: { cookie: fCookie },
        body: {
          name: "FounderTool " + i, slug: "founder-tool-" + i,
          url: "https://lookforit.xyz", tagline: "Founder tool", description: "Official tool",
          category: "AI", pricing: "Free", email: "founder@syedsenterprises.org", path: "badge", consent: true,
        },
      }), fsRes);
      assert.strictEqual(fsRes.statusCode, 200, "founder submit #" + i + " must bypass IP & verify limits");
    }

    // Founder comment on community post & product page returns authorIsFounder: true
    const fCommCmt = makeRes();
    await communityHandler(makeReq({
      method: "POST", url: "/api/community/", headers: { cookie: fCookie },
      body: { action: "comment", id: "p_seed01", text: "Official founder note" },
    }), fCommCmt);
    assert.strictEqual(fCommCmt.statusCode, 200);
    assert.strictEqual(fCommCmt.json().comment.authorIsFounder, true);

    const fCommGet = makeRes();
    await communityHandler(makeReq({ method: "GET", url: "/api/community/?id=p_seed01" }), fCommGet);
    assert.strictEqual(fCommGet.statusCode, 200);
    assert.strictEqual(fCommGet.json().comments[0].authorIsFounder, true);

    const fProdGet = makeRes();
    await productHandler(makeReq({ method: "GET", url: "/api/product/?slug=founder-tool-1" }), fProdGet);
    assert.strictEqual(fProdGet.statusCode, 200);
    assert.strictEqual(fProdGet.json().product.makerIsFounder, true);

    const fProfGet = makeRes();
    await profileHandler(makeReq({ method: "GET", url: "/api/profile/?username=syedsenterprises" }), fProfGet);
    assert.strictEqual(fProfGet.statusCode, 200);
    assert.strictEqual(fProfGet.json().profile.isFounder, true);

    // Admin Users GET includes safe fields only (no passHash/passSalt)
    const admGet = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/", headers: adminHeaders }), admGet);
    assert.strictEqual(admGet.statusCode, 200);
    const admFounder = (admGet.json().users || []).find((u) => u.username === "syedsenterprises");
    assert.ok(admFounder && admFounder.isFounder === true);
    assert.strictEqual(admFounder.passHash, undefined);
    assert.strictEqual(admFounder.passSalt, undefined);

    // Revoke founder immediately removes badge everywhere
    const revRes = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", headers: adminHeaders,
      body: { type: "user", action: "set_role", username: "syedsenterprises", role: "user" },
    }), revRes);
    assert.strictEqual(revRes.statusCode, 200);
    const fProfAfter = makeRes();
    await profileHandler(makeReq({ method: "GET", url: "/api/profile/?username=syedsenterprises" }), fProfAfter);
    assert.strictEqual(fProfAfter.json().profile.isFounder, false);
    const fCommAfter = makeRes();
    await communityHandler(makeReq({ method: "GET", url: "/api/community/?id=p_seed01" }), fCommAfter);
    assert.strictEqual(fCommAfter.json().comments[0].authorIsFounder, false);
    ok("Founder role is admin-only, exempt from verify/rate limits, exposes live badge, and revokes cleanly");

    // --- 8. Invariants ---
    console.log("8. Repo invariants");
    const apiFiles = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
    assert.strictEqual(apiFiles.length, 10, "deployable api/ function count must stay 10 (9 core + /api/mcp, within Hobby limit of 12)");
    const verifyHtml = fs.readFileSync(path.join(ROOT, "verify/index.html"), "utf8");
    assert.ok(verifyHtml.includes('noindex, nofollow'), "verify page must have noindex");
    assert.ok(verifyHtml.includes("Syeds Enterprises"));
    const lobbyHtml = fs.readFileSync(path.join(ROOT, "tools/lobbyclip/index.html"), "utf8");
    const freeaiHtml = fs.readFileSync(path.join(ROOT, "tools/freeai-go/index.html"), "utf8");
    assert.ok(lobbyHtml.includes("noindex, follow"));
    assert.ok(freeaiHtml.includes("noindex, follow"));
    ok("Function count=9, verify noindex, badge pages noindex, Syeds Enterprises branding intact");

    console.log(`\nALL ${passed} EMAIL VERIFICATION & FOUNDER TESTS PASSED.`);
  } finally {
    redisServer.close();
    resendServer.close();
  }
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
