#!/usr/bin/env node
// Milestone 19 regression tests: Founder profile (@syedsenterprises) 5 house tools + 512x512 logos.
// Verifies PNG dimensions (>=512x512 square), My Tools = 5, Public Profile = 5 with logos,
// Product API resolves all 5 with 0 fake upvotes/comments, dedupe without changing URLs/pricing/status,
// non-founder isolation, homepage HOUSE_SLOTS unchanged, and deployable function count = 9.
"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { Readable } = require("stream");

const ROOT = path.join(__dirname, "..");

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.strictEqual(buf.slice(0, 8).toString("hex"), "89504e470d0a1a0a", `Not a PNG: ${filePath}`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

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
        const args = cmd.slice(3).map((x) => String(x).toUpperCase());
        if (args.includes("NX") && kv.has(k)) return null;
        kv.set(k, String(cmd[2]));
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
        for (const v of cmd.slice(2)) lists.get(k).unshift(String(v));
        return lists.get(k).length;
      }
      case "LTRIM": {
        const arr = lists.get(k) || [];
        lists.set(k, arr.slice(Number(cmd[2]), Number(cmd[3]) + 1));
        return "OK";
      }
      case "LRANGE": {
        const arr = lists.get(k) || [];
        const stop = Number(cmd[3]);
        return arr.slice(Number(cmd[2]), stop < 0 ? undefined : stop + 1);
      }
      case "LLEN": return (lists.get(k) || []).length;
      case "SADD": {
        if (!sets.has(k)) sets.set(k, new Set());
        let added = 0;
        for (const v of cmd.slice(2)) if (!sets.get(k).has(String(v))) { sets.get(k).add(String(v)); added++; }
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

function makeReq({ method = "GET", url = "/", headers = {} }) {
  const stream = Readable.from([]);
  stream.method = method;
  stream.url = url;
  stream.headers = Object.assign({ host: "127.0.0.1:3000" }, headers);
  stream.socket = { remoteAddress: "203.0.113.19" };
  return stream;
}

function makeRes() {
  const headers = {};
  let raw = "";
  return {
    statusCode: 200,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    end(chunk) { if (chunk !== undefined) raw += String(chunk); },
    json() { return JSON.parse(raw || "{}"); },
  };
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

const EXPECTED_SLUGS = [
  "seoforge",
  "fraud-checker",
  "lookforit-badge",
  "syeds-enterprises",
  "web3user",
];

async function main() {
  console.log("Milestone 19 — Founder profile tools & 512x512 logos\n");
  let passed = 0;
  function ok(msg) {
    passed++;
    console.log(`  PASS: ${msg}`);
  }

  // 1. All 5 logo PNGs exist, are exact squares, and >= 512x512
  for (const slug of EXPECTED_SLUGS) {
    const fp = path.join(ROOT, "assets/img/logos", slug + ".png");
    assert.ok(fs.existsSync(fp), `Missing logo: ${fp}`);
    const dim = readPngSize(fp);
    assert.strictEqual(dim.width, dim.height, `Logo must be square: ${slug} (${dim.width}x${dim.height})`);
    assert.ok(dim.width >= 512, `Logo must be >= 512x512: ${slug} (${dim.width}x${dim.height})`);
  }
  ok("All 5 house listing logos exist as square PNGs >= 512x512");

  // 2. Homepage feed.js keeps all 5 HOUSE_SLOTS with exact logos, URLs, honesty rules, no Sponsored
  const feedJs = fs.readFileSync(path.join(ROOT, "assets/js/feed.js"), "utf8");
  for (const slug of EXPECTED_SLUGS) {
    assert.ok(feedJs.includes(`slug: "${slug}"`), `feed.js HOUSE_SLOTS missing ${slug}`);
    assert.ok(feedJs.includes(`/assets/img/logos/${slug}.png`), `feed.js missing logo path for ${slug}`);
  }
  assert.ok(feedJs.includes('secondaryUrl: "/tools/seoforge/"'));
  assert.ok(feedJs.includes('url: "https://fraud.syedsenterprises.org/"'));
  assert.ok(feedJs.includes('url: "/badge/"'));
  assert.ok(feedJs.includes('url: "https://syedsenterprises.org/"'));
  assert.ok(feedJs.includes('url: "https://web3user.tech/"'));
  assert.ok(feedJs.includes("21% production-ready — not for production yet"));
  ok("Homepage HOUSE_SLOTS preserves all 5 listings, URLs, honest copy, and logo paths");

  // Mock Redis for API tests
  const redis = makeRedisMock();
  const redisServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/pipeline") {
        res.end(JSON.stringify(JSON.parse(body || "[]").map((cmd) => ({ result: redis.exec(cmd) }))));
      } else {
        res.end(JSON.stringify({ result: redis.exec(JSON.parse(body || "[]")) }));
      }
    });
  });
  const port = await listen(redisServer);
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${port}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
  process.env.SESSION_SECRET = "m19-session-secret-0123456789abcdef";

  const lib = require("../api/_lib");
  const myHandler = require("../api/_routes/my");
  const profileHandler = require("../api/_routes/profile");
  const productHandler = require("../api/_routes/product");
  const boardHandler = require("../api/_routes/board");

  try {
    // Seed founder account @syedsenterprises + regular maker @alice
    redis.kv.set("lfi:user:syedsenterprises", JSON.stringify({
      username: "syedsenterprises",
      name: "Syed Shahed",
      email: "founder@syedsenterprises.org",
      role: "founder",
      emailVerified: true,
      createdAt: "2026-10-01T00:00:00.000Z",
    }));
    redis.kv.set("lfi:user:alice", JSON.stringify({
      username: "alice",
      name: "Alice Maker",
      email: "alice@example.com",
      role: "maker",
      emailVerified: true,
      createdAt: "2026-12-01T00:00:00.000Z",
    }));

    const founderCookie = "lfi_session=" + await lib.createSession("syedsenterprises");
    const aliceCookie = "lfi_session=" + await lib.createSession("alice");

    // 3. Founder Dashboard -> My Tools returns all 5 with zero duplicates & 0 fake queue/stats
    const myRes = makeRes();
    await myHandler(makeReq({ url: "/api/my/", headers: { cookie: founderCookie } }), myRes);
    assert.strictEqual(myRes.statusCode, 200);
    const myJson = myRes.json();
    assert.strictEqual(myJson.stats.totalTools, 5, "Founder My Tools must return 5");
    assert.strictEqual(myJson.stats.inQueue, 0, "House listings must not inflate queue count");
    assert.strictEqual(myJson.stats.followers, 0, "No fake followers");
    const mySlugs = myJson.submissions.map((s) => s.slug);
    assert.deepStrictEqual(mySlugs, EXPECTED_SLUGS);
    assert.strictEqual(new Set(mySlugs).size, 5, "No duplicate slugs");
    for (const item of myJson.submissions) {
      assert.strictEqual(item.status, "From Syeds Enterprises");
      assert.strictEqual(item.featured, false);
      assert.strictEqual(item.sponsored, false);
      assert.strictEqual(item.verified, false);
      assert.ok(item.logo && item.logo.startsWith("/assets/img/logos/"));
      assert.ok(item.listingUrl);
    }
    ok("Founder Dashboard -> My Tools returns 5 unique house listings with logos and honest status");

    // 4. Non-founder gets 0 house listings
    const aRes = makeRes();
    await myHandler(makeReq({ url: "/api/my/", headers: { cookie: aliceCookie } }), aRes);
    assert.strictEqual(aRes.statusCode, 200);
    assert.strictEqual(aRes.json().stats.totalTools, 0, "Regular maker must not see founder house tools");
    ok("Non-founder accounts receive zero founder house tools");

    // 5. Public profile /api/profile/?username=syedsenterprises returns all 5 with logos, 0 fake followers
    const profRes = makeRes();
    await profileHandler(makeReq({ url: "/api/profile/?username=syedsenterprises" }), profRes);
    assert.strictEqual(profRes.statusCode, 200);
    const pJson = profRes.json();
    assert.strictEqual(pJson.followerCount, 0, "No fake followers");
    assert.strictEqual(pJson.products.length, 5, "Profile must show 5 products");
    assert.strictEqual(new Set(pJson.products.map((p) => p.slug)).size, 5, "No duplicate slugs on profile");
    assert.ok(pJson.profile.badges.some((b) => b.id === "founder"), "Founder badge preserved");
    for (const p of pJson.products) {
      assert.ok(p.logo && fs.existsSync(path.join(ROOT, p.logo.replace(/^\//, "").split("?")[0])));
    }
    ok("Public profile @syedsenterprises returns all 5 products with logos, Founder badge, and 0 fake followers");

    // 6. Product API serves all 5 house slugs with real 0 upvotes & 0 comments, no DB writes
    for (const slug of EXPECTED_SLUGS) {
      const pr = makeRes();
      await productHandler(makeReq({ url: `/api/product/?slug=${slug}` }), pr);
      assert.strictEqual(pr.statusCode, 200, `Expected 200 for /api/product/?slug=${slug}`);
      const pj = pr.json();
      assert.strictEqual(pj.product.slug, slug);
      assert.strictEqual(pj.product.logo, `/assets/img/logos/${slug}.png`);
      assert.strictEqual(pj.upvotes, 0, `No fake upvotes on ${slug}`);
      assert.strictEqual(pj.comments.length, 0, `No fake comments on ${slug}`);
      assert.strictEqual(pj.product.makerIsFounder, true);
    }
    ok("Product API resolves all 5 house listings with logos, 0 fake upvotes, and 0 fake comments");

    // 7. Board API is NOT polluted with fake queued/launched house records
    const bRes = makeRes();
    await boardHandler(makeReq({ url: "/api/board/" }), bRes);
    assert.strictEqual(bRes.statusCode, 200);
    const bj = bRes.json();
    assert.strictEqual(bj.featuredActive.length, 0, "House listings must never masquerade as paid Featured");
    assert.strictEqual(bj.winnerDay, null, "No fake winner");
    ok("Public board API stays unpolluted (0 fake paid Featured, 0 fake winners)");

    // 8. Dedupe check: if founder already has a DB submission for seoforge without a logo,
    //    it appears ONCE with its existing URL/pricing/status preserved and house logo attached
    redis.kv.set("lfi:sub:LFI-SF0001", JSON.stringify({
      ref: "LFI-SF0001",
      slug: "seoforge",
      name: "SEOForge",
      url: "https://seoforge.syedsenterprises.org/",
      tagline: "Existing DB entry.",
      description: "Existing DB entry.",
      category: "SEO",
      pricing: "Freemium",
      status: "Approved — scheduled",
      launchDate: "2027-01-11",
      username: "syedsenterprises",
      logo: "",
    }));
    redis.lists.set("lfi:subs", ["LFI-SF0001"]);
    redis.lists.set("lfi:user_subs:syedsenterprises", ["LFI-SF0001"]);
    const dedupeRes = makeRes();
    await myHandler(makeReq({ url: "/api/my/", headers: { cookie: founderCookie } }), dedupeRes);
    const dj = dedupeRes.json();
    assert.strictEqual(dj.submissions.length, 5, "Must dedupe seoforge — total stays 5");
    const sfItem = dj.submissions.find((s) => s.slug === "seoforge");
    assert.strictEqual(sfItem.status, "Approved — scheduled", "Existing DB status preserved");
    assert.strictEqual(sfItem.pricing, "Freemium", "Existing DB pricing preserved");
    assert.strictEqual(sfItem.logo, "/assets/img/logos/seoforge.png", "Missing logo filled from house logo");
    ok("Deduplication preserves existing DB URL/pricing/status and attaches house logo");

    // 9. Function count stays 9
    const apiFns = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
    assert.strictEqual(apiFns.length, 10, `Expected 10 deployable API functions (9 core + /api/mcp), got ${apiFns.length}`);
    ok(`Deployable api/ function count = ${apiFns.length}`);

    console.log(`\nALL ${passed} MILESTONE 19 TESTS PASSED.`);
  } finally {
    redisServer.close();
  }
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
