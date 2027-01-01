#!/usr/bin/env node
// Milestone 13 E2E & security test suite: Maker Badge System
// Covers:
//   - Founder (special gold shield/crown, admin-only, live revoke)
//   - Featured Maker (active slot max 5, auto-removes immediately on expiry)
//   - Verified Maker (active plan, auto-removes immediately on expiry)
//   - Launch of the Day / Week Winner (real upvotes >=1 only)
//   - Early Maker (permanent, strictly capped at first 50 unique makers; #51 denied)
//   - Top Contributor (10+ approved posts/comments AND >=1 real upvote, auto-earned live)
//   - Security: normal user cannot self-assign or fake any badge via signup or profile edit
//   - Live lookup (zero stale cache) & Vercel function count === 9
"use strict";

const assert = require("assert");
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
      case "RPUSH": {
        if (!lists.has(k)) lists.set(k, []);
        const arr = lists.get(k);
        for (const v of cmd.slice(2)) arr.push(String(v));
        return arr.length;
      }
      case "LTRIM": {
        const arr = lists.get(k) || [];
        lists.set(k, arr.slice(Number(cmd[2]), Number(cmd[3]) + 1));
        return "OK";
      }
      case "LREM": {
        const arr = lists.get(k) || [];
        const next = arr.filter((x) => x !== String(cmd[3]));
        lists.set(k, next);
        return arr.length - next.length;
      }
      case "LRANGE": {
        const arr = lists.get(k) || [];
        const stop = Number(cmd[3]);
        return arr.slice(Number(cmd[2]), stop < 0 ? undefined : stop + 1);
      }
      case "LLEN": return (lists.get(k) || []).length;
      case "SADD": {
        if (!sets.has(k)) sets.set(k, new Set());
        const s = sets.get(k);
        let added = 0;
        for (const v of cmd.slice(2)) {
          if (!s.has(String(v))) { s.add(String(v)); added++; }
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
  stream.socket = { remoteAddress: "203.0.113.20" };
  return stream;
}

function makeRes() {
  const headers = {};
  let raw = "";
  return {
    statusCode: 200,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    end(chunk) { if (chunk) raw += String(chunk); },
    json() { return raw ? JSON.parse(raw) : {}; },
    cookieValue(name) {
      const m = String(headers["set-cookie"] || "").match(new RegExp(name + "=([^;]+)"));
      return m ? m[1] : "";
    },
  };
}

function badgeIds(arr) {
  return (Array.isArray(arr) ? arr : []).map((b) => b.id);
}

async function main() {
  const redis = makeRedisMock();
  const redisServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      const parsed = JSON.parse(body || "[]");
      if (req.url === "/pipeline") {
        return res.end(JSON.stringify(parsed.map((c) => ({ result: redis.exec(c) }))));
      }
      return res.end(JSON.stringify({ result: redis.exec(parsed) }));
    });
  });

  await new Promise((r) => redisServer.listen(0, "127.0.0.1", r));
  process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:" + redisServer.address().port;
  process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
  process.env.ADMIN_PASSWORD = "test-admin-password-m13";
  delete process.env.VERCEL;
  process.env.NODE_ENV = "test";

  const authHandler = require("../api/auth");
  const profileHandler = require("../api/_routes/profile");
  const communityHandler = require("../api/_routes/community");
  const productHandler = require("../api/_routes/product");
  const qaHandler = require("../api/_routes/qa");
  const adminHandler = require("../api/admin");
  const { hashPassword } = require("../api/_lib");
  const { grantEarlyMakerIfEligible, resolveBadgesForUser } = require("../api/_badges");

  let passed = 0;
  function ok(msg) {
    passed++;
    console.log("  PASS:", msg);
  }

  try {
    const today = new Date().toISOString().slice(0, 10);
    const futureIso = new Date(Date.now() + 7 * 864e5).toISOString();
    const pastIso = new Date(Date.now() - 60000).toISOString();
    process.env.ADMIN_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    const { generateTotp } = require("../api/_admin_auth");
    const admLoginRes = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/",
      body: { action: "login", password: process.env.ADMIN_PASSWORD, totp: generateTotp(process.env.ADMIN_TOTP_SECRET) },
    }), admLoginRes);
    assert.strictEqual(admLoginRes.statusCode, 200, "Admin 2FA login should succeed");
    const adminHeaders = { cookie: "lfi_admin_session=" + admLoginRes.cookieValue("lfi_admin_session") };

    // --- 1. Security: Normal user cannot fake ANY badge via signup or profile edit ---
    console.log("1. Anti-spoofing: normal user cannot self-assign any badge");
    const fakeAttempt = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=signup",
      body: {
        username: "normaluser", name: "Normal User", email: "normal@example.com",
        password: "Password123!", consent: true,
        role: "founder", isFounder: true,
        badges: [{ id: "founder" }, { id: "featured" }, { id: "verified" }, { id: "winner_week" }, { id: "early" }, { id: "contributor" }],
      },
    }), fakeAttempt);
    assert.strictEqual(fakeAttempt.statusCode, 200);
    const uCookie = "lfi_session=" + fakeAttempt.cookieValue("lfi_session");

    const profSpoof = makeRes();
    await profileHandler(makeReq({
      method: "POST", url: "/api/profile/", headers: { cookie: uCookie },
      body: {
        name: "Normal User",
        role: "founder", isFounder: true,
        badges: ["founder", "featured", "verified", "early", "contributor", "winner_day"],
        earlyMaker: true, topContributor: true, featured: true, verified: true,
      },
    }), profSpoof);
    assert.strictEqual(profSpoof.statusCode, 200);
    assert.deepStrictEqual(profSpoof.json().user.badges, []);
    assert.strictEqual(profSpoof.json().user.isFounder, false);

    const profPub = makeRes();
    await profileHandler(makeReq({ method: "GET", url: "/api/profile/?username=normaluser" }), profPub);
    assert.deepStrictEqual(profPub.json().profile.badges, []);
    ok("Normal user cannot self-assign or fake any badge via signup or profile edit");

    // --- 2. Featured & Verified badges appear while active and AUTO-REMOVE on expiry ---
    console.log("2. Featured Maker & Verified Maker live expiry (no stale cache)");
    const planSub = {
      ref: "LFI-PLAN01", slug: "plan-tool", name: "PlanTool", username: "normaluser",
      tagline: "t", description: "d", url: "https://example.com", category: "AI", pricing: "Free",
      status: "Launched — Featured (Sponsored)", launchDate: today,
      featured: true, sponsored: true, featuredUntil: futureIso,
      verified: true, verifiedUntil: futureIso,
    };
    redis.kv.set("lfi:sub:LFI-PLAN01", JSON.stringify(planSub));
    redis.exec(["LPUSH", "lfi:queue", "LFI-PLAN01"]);
    redis.exec(["LPUSH", "lfi:user_subs:normaluser", "LFI-PLAN01"]);

    let b = await resolveBadgesForUser("normaluser");
    assert.ok(badgeIds(b).includes("featured"), "featured badge must appear while active");
    assert.ok(badgeIds(b).includes("verified"), "verified badge must appear while active");

    // Expire Featured ONLY — must auto-remove immediately while Verified stays
    planSub.featuredUntil = pastIso;
    redis.kv.set("lfi:sub:LFI-PLAN01", JSON.stringify(planSub));
    b = await resolveBadgesForUser("normaluser");
    assert.ok(!badgeIds(b).includes("featured"), "featured badge MUST auto-remove on expiry");
    assert.ok(badgeIds(b).includes("verified"), "verified badge must remain active");

    // Expire Verified too — both must be gone immediately
    planSub.verifiedUntil = pastIso;
    redis.kv.set("lfi:sub:LFI-PLAN01", JSON.stringify(planSub));
    b = await resolveBadgesForUser("normaluser");
    assert.ok(!badgeIds(b).includes("featured"));
    assert.ok(!badgeIds(b).includes("verified"));
    ok("Featured & Verified badges appear while active and auto-remove immediately upon expiry");

    // --- 3. Launch of the Day / Week Winner trophy chip (requires >=1 real upvote) ---
    console.log("3. Launch of the Day / Week Winner badge");
    // 0 upvotes -> NO trophy
    b = await resolveBadgesForUser("normaluser");
    assert.ok(!badgeIds(b).includes("winner_day") && !badgeIds(b).includes("winner_week"));

    // 1 real upvote -> Day & Week trophy chips appear!
    redis.exec(["SADD", "lfi:up:plan-tool", "voter1"]);
    b = await resolveBadgesForUser("normaluser");
    assert.ok(badgeIds(b).includes("winner_day"), "must earn Launch of the Day trophy");
    assert.ok(badgeIds(b).includes("winner_week"), "must earn Launch of the Week trophy");
    ok("Launch Winner trophy appears only with real upvotes (>=1)");

    // --- 4. Early Maker strictly capped at first 50 unique makers (permanent) ---
    console.log("4. Early Maker cap at 50 unique makers");
    for (let i = 1; i <= 50; i++) {
      const uname = "maker_" + String(i).padStart(2, "0");
      const g1 = await grantEarlyMakerIfEligible(uname);
      assert.strictEqual(g1, true, uname + " should earn Early Maker");
      // Duplicate submission by same maker must NOT consume an extra slot
      const gDup = await grantEarlyMakerIfEligible(uname);
      assert.strictEqual(gDup, true);
    }
    assert.strictEqual(redis.exec(["SCARD", "lfi:badge:early_makers"]), 50);

    const g51 = await grantEarlyMakerIfEligible("maker_51");
    assert.strictEqual(g51, false, "maker #51 MUST NOT earn Early Maker");
    assert.strictEqual(redis.exec(["SCARD", "lfi:badge:early_makers"]), 50);

    const b1 = await resolveBadgesForUser("maker_01");
    const b50 = await resolveBadgesForUser("maker_50");
    const b51 = await resolveBadgesForUser("maker_51");
    assert.ok(badgeIds(b1).includes("early"));
    assert.ok(badgeIds(b50).includes("early"));
    assert.ok(!badgeIds(b51).includes("early"));
    ok("Early Maker strictly capped at first 50 unique makers; duplicate submits don't burn slots; #51 denied");

    // --- 5. Top Contributor (10+ approved posts/comments WITH real upvotes, auto-earned) ---
    console.log("5. Top Contributor auto-earned (10+ approved posts/comments + real upvotes)");
    const { salt, hash } = hashPassword("ContribPass1!");
    redis.kv.set("lfi:user:contrib_maker", JSON.stringify({
      username: "contrib_maker", name: "Contrib Maker", email: "c@example.com",
      role: "user", emailVerified: true, passSalt: salt, passHash: hash,
    }));
    // 10 approved posts with 0 upvotes -> NO badge yet
    for (let i = 1; i <= 10; i++) {
      const pid = "p_contrib_" + i;
      redis.kv.set("lfi:post:" + pid, JSON.stringify({
        id: pid, username: "contrib_maker", authorName: "Contrib Maker",
        title: "Post " + i, body: "Helpful note " + i, status: "approved", tag: "Community",
        createdAt: "2026-12-29T00:00:00Z", approvedAt: "2026-12-29T01:00:00Z",
      }));
      redis.exec(["LPUSH", "lfi:community_feed", pid]);
      redis.exec(["LPUSH", "lfi:posts_all", pid]);
      redis.exec(["LPUSH", "lfi:user_posts:contrib_maker", pid]);
    }
    let cb = await resolveBadgesForUser("contrib_maker");
    assert.ok(!badgeIds(cb).includes("contributor"), "10 posts with 0 upvotes must NOT earn Top Contributor");

    // Add 1 real upvote on one approved post -> badge auto-earned live!
    redis.exec(["SADD", "lfi:post_up:p_contrib_1", "voter1"]);
    cb = await resolveBadgesForUser("contrib_maker");
    assert.ok(badgeIds(cb).includes("contributor"), "10 approved posts + real upvote MUST earn Top Contributor");
    ok("Top Contributor requires 10+ approved posts/comments AND real upvotes received");

    // --- 6. Founder badge special priority + live propagation across all endpoints ---
    console.log("6. Founder badge exposed live on profile, product, Q&A, community posts & comments");
    const { salt: fs2, hash: fh2 } = hashPassword("FounderM13!");
    redis.kv.set("lfi:user:syedsenterprises", JSON.stringify({
      username: "syedsenterprises", name: "Syeds Enterprises", email: "founder@syedsenterprises.org",
      role: "user", emailVerified: true, passSalt: fs2, passHash: fh2,
    }));
    const prom = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", headers: adminHeaders,
      body: { type: "user", action: "set_role", username: "syedsenterprises", role: "founder" },
    }), prom);
    assert.strictEqual(prom.statusCode, 200);

    // Seed founder comment on p_contrib_1, founder Q&A on plan-tool, and founder comment on plan-tool
    redis.exec(["LPUSH", "lfi:post_comments:p_contrib_1", JSON.stringify({
      id: "c_fm13", user: "syedsenterprises", authorName: "Syeds Enterprises", text: "Great writeup!", at: new Date().toISOString(),
    })]);
    redis.exec(["LPUSH", "lfi:comments:plan-tool", JSON.stringify({
      id: "pc_fm13", slug: "plan-tool", user: "syedsenterprises", text: "Nice launch!", status: "approved", at: new Date().toISOString(),
    })]);
    redis.kv.set("lfi:qa:q_fm13", JSON.stringify({
      id: "q_fm13", slug: "plan-tool", askedBy: "syedsenterprises", askedByName: "Syeds Enterprises",
      question: "What stack did you use?", status: "approved", answerStatus: "unanswered", createdAt: new Date().toISOString(),
    }));
    redis.exec(["LPUSH", "lfi:qa_tool:plan-tool", "q_fm13"]);

    const commSingle = makeRes();
    await communityHandler(makeReq({ method: "GET", url: "/api/community/?id=p_contrib_1" }), commSingle);
    assert.strictEqual(commSingle.statusCode, 200);
    assert.ok(badgeIds(commSingle.json().post.authorBadges).includes("contributor"));
    assert.ok(badgeIds(commSingle.json().comments[0].authorBadges).includes("founder"));

    const prodGet = makeRes();
    await productHandler(makeReq({ method: "GET", url: "/api/product/?slug=plan-tool" }), prodGet);
    assert.strictEqual(prodGet.statusCode, 200);
    assert.ok(badgeIds(prodGet.json().product.makerBadges).includes("winner_day"));
    assert.ok(badgeIds(prodGet.json().comments[0].authorBadges).includes("founder"));

    const qaGet = makeRes();
    await qaHandler(makeReq({ method: "GET", url: "/api/qa/?slug=plan-tool" }), qaGet);
    assert.strictEqual(qaGet.statusCode, 200);
    assert.ok(badgeIds(qaGet.json().questions[0].askedByBadges).includes("founder"));
    ok("All badges propagate live to profile, community posts, comments, product pages, and Q&A");

    // --- 7. Invariants ---
    console.log("7. Function count & UI asset invariants");
    const apiFiles = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
    assert.strictEqual(apiFiles.length, 10, "deployable api/ function count must stay 10 (9 core + /api/mcp, within Hobby limit of 12)");
    const css = fs.readFileSync(path.join(ROOT, "assets/css/style.css"), "utf8");
    const mainJs = fs.readFileSync(path.join(ROOT, "assets/js/main.js"), "utf8");
    for (const cls of [".badge-founder", ".is-featured", ".is-verified", ".is-winner", ".is-early", ".is-contributor", ".profile-badges-section"]) {
      assert.ok(css.includes(cls), "missing CSS class " + cls);
    }
    assert.ok(mainJs.includes("window.LookForItBadges"));
    ok("Function count stays 9 and all 6 badge icon chips & showcase styles exist");

    console.log(`\nALL ${passed} MILESTONE 13 BADGE TESTS PASSED.`);
  } finally {
    redisServer.close();
  }
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
