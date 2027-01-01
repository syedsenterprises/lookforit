#!/usr/bin/env node
// Milestone 17 regression tests: Founder review alerts via Resend to review@lookforit.xyz.
// Verifies submission, payment, and community post triggers, content fields,
// zero secret/admin-path leakage, HTML escaping, draft/edit dedupe, graceful failure
// handling (HTTP 500 + dropped connection + unconfigured), and function count = 9.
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
      case "LTRIM": {
        const arr = lists.get(k) || [];
        lists.set(k, arr.slice(Number(cmd[2]), Number(cmd[3]) + 1));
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
        const stop = Number(cmd[3]);
        return arr.slice(Number(cmd[2]), stop < 0 ? undefined : stop + 1);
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
  stream.socket = { remoteAddress: "203.0.113.42" };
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
    raw() { return raw; },
    headers,
  };
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

function assertNoSecrets(email, forbiddenValues) {
  const blob = JSON.stringify(email);
  for (const secret of forbiddenValues) {
    assert.ok(!blob.includes(secret), `Alert email must NEVER contain sensitive value: ${secret}`);
  }
}

async function main() {
  console.log("Milestone 17 — Founder review alerts (submission, payment, post)\n");

  const redis = makeRedisMock();
  const sentEmails = [];
  let resendMode = "ok"; // "ok" | "500" | "destroy"

  const redisServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/pipeline") {
        const cmds = JSON.parse(body || "[]");
        res.end(JSON.stringify(cmds.map((cmd) => ({ result: redis.exec(cmd) }))));
      } else {
        const cmd = JSON.parse(body || "[]");
        res.end(JSON.stringify({ result: redis.exec(cmd) }));
      }
    });
  });

  const resendServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (resendMode === "destroy") {
        req.socket.destroy();
        return;
      }
      if (resendMode === "500") {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ message: "simulated outage" }));
        return;
      }
      sentEmails.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body || "{}") });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: "re_alert_" + sentEmails.length }));
    });
  });

  let nextCaptureSeq = 1;
  const paypalServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/v1/oauth2/token") {
        res.end(JSON.stringify({ access_token: "mock-pp-token" }));
        return;
      }
      const capMatch = req.url.match(/^\/v2\/checkout\/orders\/([^/]+)\/capture$/);
      if (capMatch) {
        const orderId = capMatch[1];
        const saved = JSON.parse(redis.kv.get("lfi:pay:" + orderId) || "{}");
        const capId = "CAP-M17-" + String(nextCaptureSeq++).padStart(4, "0");
        res.end(JSON.stringify({
          id: orderId,
          status: "COMPLETED",
          purchase_units: [{
            custom_id: `${saved.ref}:${saved.plan}:${saved.username}`,
            payments: {
              captures: [{
                id: capId,
                status: "COMPLETED",
                custom_id: `${saved.ref}:${saved.plan}:${saved.username}`,
                amount: { value: saved.amount, currency_code: saved.currency },
              }],
            },
          }],
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not found" }));
    });
  });

  const [redisPort, resendPort, paypalPort] = await Promise.all([
    listen(redisServer),
    listen(resendServer),
    listen(paypalServer),
  ]);

  const ADMIN_PATH = "/control-supersecret-m17-path/";
  const ADMIN_PASSWORD = "AdminTestPassword-M17-NotReal";
  const RESEND_KEY = "re_test_m17_fake_key_000000";
  const PAYPAL_SECRET = "pp_test_m17_fake_secret_000000";

  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${redisPort}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "mock-redis-token";
  process.env.EMAIL_API_BASE = `http://127.0.0.1:${resendPort}`;
  process.env.RESEND_API_KEY = RESEND_KEY;
  process.env.EMAIL_FROM = "LookForIt <alerts@lookforit.xyz>";
  process.env.PAYPAL_API_BASE = `http://127.0.0.1:${paypalPort}`;
  process.env.PAYPAL_CLIENT_ID = "mock-pp-client";
  process.env.PAYPAL_CLIENT_SECRET = PAYPAL_SECRET;
  process.env.PAYPAL_MODE = "sandbox";
  process.env.SESSION_SECRET = "m17-session-secret-0123456789abcdef";
  process.env.ADMIN_PATH = ADMIN_PATH;
  process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;

  const FORBIDDEN = [ADMIN_PATH, "control-supersecret-m17-path", ADMIN_PASSWORD, RESEND_KEY, PAYPAL_SECRET, "mock-redis-token"];

  const lib = require("../api/_lib");
  const { REVIEW_ALERT_EMAIL } = require("../api/_email");
  const submitHandler = require("../api/_routes/submit");
  const paymentsHandler = require("../api/payments");
  const postsHandler = require("../api/_routes/posts");

  let passed = 0;
  function ok(msg) {
    passed++;
    console.log(`  PASS: ${msg}`);
  }

  // Silence expected [review-alert] error logs during simulated failure tests
  const origError = console.error;
  const origWarn = console.warn;

  try {
    // Seed a verified user + session cookie
    const user = {
      username: "maker17",
      name: "Maya Maker",
      email: "maya@example.com",
      emailVerified: true,
      role: "maker",
      createdAt: new Date().toISOString(),
    };
    redis.kv.set("lfi:user:maker17", JSON.stringify(user));
    const sessToken = await lib.createSession("maker17");
    const cookieHeader = `lfi_session=${sessToken}`;

    // 1. New tool submission triggers alert to review@lookforit.xyz with required details & zero leaks
    const subRes = makeRes();
    await submitHandler(
      makeReq({
        method: "POST",
        url: "/api/submit/",
        headers: { origin: "http://127.0.0.1:3000" },
        body: {
          name: "PromptLens <script>alert(1)</script>\r\nInjected",
          url: "https://promptlens.example.com/",
          tagline: "Inspect prompts before shipping.",
          description: "A test AI developer tool for M17 alert verification.",
          category: "Developer Tools",
          pricing: "Freemium",
          email: "founder@promptlens.example.com",
          path: "badge",
          launchDate: "2027-01-18",
          consent: true,
        },
      }),
      subRes
    );
    assert.strictEqual(subRes.statusCode, 200, `Expected 200 on submit, got ${subRes.statusCode}: ${subRes.raw()}`);
    assert.strictEqual(subRes.json().ok, true);
    const subRef = subRes.json().ref;
    assert.strictEqual(sentEmails.length, 1, "Expected exactly 1 alert email for new submission");
    const eSub = sentEmails[0].body;
    assert.deepStrictEqual(eSub.to, [REVIEW_ALERT_EMAIL]);
    assert.strictEqual(REVIEW_ALERT_EMAIL, "review@lookforit.xyz");
    assert.ok(!/[\r\n]/.test(eSub.subject), "Subject must not contain CR/LF");
    assert.ok(eSub.text.includes("PromptLens"), "Alert must include product name");
    assert.ok(eSub.text.includes("https://promptlens.example.com/"), "Alert must include product URL");
    assert.ok(eSub.text.includes("2027-01-18"), "Alert must include launch date");
    assert.ok(eSub.text.includes("founder@promptlens.example.com"), "Alert must include submitter email");
    assert.ok(eSub.text.includes(subRef), "Alert must include submission ref");
    assert.ok(/admin panel/i.test(eSub.text) && /review/i.test(eSub.text), "Alert must include admin review reminder");
    assert.ok(!eSub.html.includes("<script>"), "HTML body must escape untrusted input");
    assert.ok(eSub.html.includes("&lt;script&gt;"), "HTML body must contain escaped tag");
    assertNoSecrets(eSub, FORBIDDEN);
    ok("New tool submission sends escaped alert to review@lookforit.xyz with all fields & zero secret/admin-path leaks");

    // 2. Updating an existing submission must NOT send a duplicate review alert
    const ownedRef = "LFI-M17OWN";
    redis.kv.set(
      "lfi:sub:" + ownedRef,
      JSON.stringify({
        ref: ownedRef,
        name: "Owned Tool",
        url: "https://owned.example.com/",
        tagline: "Already submitted.",
        description: "Owned approved tool ready for upgrade.",
        category: "Productivity",
        pricing: "Paid",
        email: "maya@example.com",
        username: "maker17",
        path: "nobadge",
        status: "Approved — scheduled",
        launchDate: "2027-01-25",
        approvedAt: new Date().toISOString(),
      })
    );
    const updRes = makeRes();
    await submitHandler(
      makeReq({
        method: "POST",
        url: "/api/submit/",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: { action: "update", ref: ownedRef, tagline: "Updated tagline." },
      }),
      updRes
    );
    assert.strictEqual(updRes.statusCode, 200);
    assert.strictEqual(sentEmails.length, 1, "Submission update must NOT trigger a new review alert");
    ok("Updating an existing submission does not trigger a duplicate alert");

    // 3. Verified PayPal payment capture triggers alert to review@lookforit.xyz
    const orderId = "ORDER-M17-0001";
    redis.kv.set(
      "lfi:pay:" + orderId,
      JSON.stringify({
        orderId,
        receiptNo: "LFI-REC-M17-0001",
        username: "maker17",
        ref: ownedRef,
        slug: "owned-tool",
        toolName: "Owned Tool",
        plan: "verified",
        planLabel: "Verified listing add-on",
        billing: "30-day one-time",
        amount: "9.00",
        currency: "USD",
        mode: "sandbox",
        status: "created",
        captureId: "",
        createdAt: new Date().toISOString(),
        completedAt: null,
      })
    );
    const payRes = makeRes();
    await paymentsHandler(
      makeReq({
        method: "POST",
        url: "/api/payments/?action=capture",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: { orderId },
      }),
      payRes
    );
    assert.strictEqual(payRes.statusCode, 200, `Expected 200 on payment capture, got ${payRes.statusCode}: ${payRes.raw()}`);
    assert.strictEqual(payRes.json().ok, true);
    assert.strictEqual(sentEmails.length, 2, "Expected alert email for completed payment");
    const ePay = sentEmails[1].body;
    assert.deepStrictEqual(ePay.to, [REVIEW_ALERT_EMAIL]);
    assert.ok(ePay.text.includes("Owned Tool"), "Payment alert must include product name");
    assert.ok(ePay.text.includes("9.00 USD"), "Payment alert must include amount & currency");
    assert.ok(ePay.text.includes("LFI-REC-M17-0001"), "Payment alert must include receipt number");
    assert.ok(ePay.text.includes("maya@example.com"), "Payment alert must include submitter email");
    assert.ok(ePay.text.includes("2027-01-25"), "Payment alert must include launch date");
    assert.ok(/admin panel/i.test(ePay.text), "Payment alert must include admin review reminder");
    assertNoSecrets(ePay, FORBIDDEN);
    ok("Verified PayPal payment capture sends alert to review@lookforit.xyz with zero secret/admin-path leaks");

    // 4. Draft community post does NOT alert; new pending post DOES; draft->pending DOES; pending edit does NOT
    const draftRes = makeRes();
    await postsHandler(
      makeReq({
        method: "POST",
        url: "/api/posts/",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: { title: "Private Draft", body: "Not ready yet.", status: "draft" },
      }),
      draftRes
    );
    assert.strictEqual(draftRes.statusCode, 200);
    assert.strictEqual(sentEmails.length, 2, "Private draft must NOT trigger review alert");
    const draftId = draftRes.json().post.id;

    const postRes = makeRes();
    await postsHandler(
      makeReq({
        method: "POST",
        url: "/api/posts/",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: {
          title: "Launch lessons from shipping v1",
          body: "Here is what we learned during our first Monday launch on LookForIt.",
          url: "https://maya.example.com/lessons",
          status: "pending",
        },
      }),
      postRes
    );
    assert.strictEqual(postRes.statusCode, 200);
    assert.strictEqual(sentEmails.length, 3, "New pending post must trigger review alert");
    const postId = postRes.json().post.id;
    const ePost = sentEmails[2].body;
    assert.deepStrictEqual(ePost.to, [REVIEW_ALERT_EMAIL]);
    assert.ok(ePost.text.includes("Launch lessons from shipping v1"), "Post alert must include title");
    assert.ok(ePost.text.includes("maya@example.com"), "Post alert must include author email");
    assert.ok(ePost.text.includes("https://maya.example.com/lessons"), "Post alert must include URL");
    assert.ok(/admin panel/i.test(ePost.text), "Post alert must include admin review reminder");
    assertNoSecrets(ePost, FORBIDDEN);

    // Promote draft -> pending triggers alert once
    const promoteRes = makeRes();
    await postsHandler(
      makeReq({
        method: "POST",
        url: "/api/posts/",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: { id: draftId, title: "Private Draft Now Ready", body: "Ready for review.", status: "pending" },
      }),
      promoteRes
    );
    assert.strictEqual(promoteRes.statusCode, 200);
    assert.strictEqual(sentEmails.length, 4, "Draft promoted to pending must trigger review alert");

    // Editing already-pending post does NOT send duplicate alert
    const editPendingRes = makeRes();
    await postsHandler(
      makeReq({
        method: "POST",
        url: "/api/posts/",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: { id: postId, title: "Launch lessons (typo fix)", body: "Updated body text.", status: "pending" },
      }),
      editPendingRes
    );
    assert.strictEqual(editPendingRes.statusCode, 200);
    assert.strictEqual(sentEmails.length, 4, "Editing already-pending post must NOT duplicate alert");
    ok("Community posts: draft skipped, new pending alerts, draft->pending alerts, pending edit deduped");

    // 5. Alert failures (HTTP 500, dropped connection, unconfigured) MUST never break any flow
    const loggedErrors = [];
    console.error = (...args) => loggedErrors.push(args.join(" "));
    console.warn = () => {};

    // 5a. Submission with Resend 500
    resendMode = "500";
    const subFailRes = makeRes();
    await submitHandler(
      makeReq({
        method: "POST",
        url: "/api/submit/",
        headers: { origin: "http://127.0.0.1:3000" },
        body: {
          name: "ResilientTool",
          url: "https://resilient.example.com/",
          tagline: "Still saves even if email is down.",
          description: "Testing 500 alert resilience.",
          category: "Automation",
          pricing: "Free",
          email: "resilient@example.com",
          path: "badge",
          consent: true,
        },
      }),
      subFailRes
    );
    assert.strictEqual(subFailRes.statusCode, 200);
    assert.strictEqual(subFailRes.json().ok, true);
    assert.strictEqual(subFailRes.json().stored, true);

    // 5b. Payment with dropped Resend connection
    resendMode = "destroy";
    const orderId2 = "ORDER-M17-0002";
    redis.kv.set(
      "lfi:pay:" + orderId2,
      JSON.stringify({
        orderId: orderId2,
        receiptNo: "LFI-REC-M17-0002",
        username: "maker17",
        ref: ownedRef,
        slug: "owned-tool",
        toolName: "Owned Tool",
        plan: "verified",
        planLabel: "Verified listing add-on",
        billing: "30-day one-time",
        amount: "9.00",
        currency: "USD",
        mode: "sandbox",
        status: "created",
        captureId: "",
        createdAt: new Date().toISOString(),
        completedAt: null,
      })
    );
    const payFailRes = makeRes();
    await paymentsHandler(
      makeReq({
        method: "POST",
        url: "/api/payments/?action=capture",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: { orderId: orderId2 },
      }),
      payFailRes
    );
    assert.strictEqual(payFailRes.statusCode, 200);
    assert.strictEqual(payFailRes.json().ok, true);

    // 5c. Community post with Resend 500
    resendMode = "500";
    const postFailRes = makeRes();
    await postsHandler(
      makeReq({
        method: "POST",
        url: "/api/posts/",
        headers: { origin: "http://127.0.0.1:3000", cookie: cookieHeader },
        body: { title: "Resilient post", body: "Email outage must not block posting.", status: "pending" },
      }),
      postFailRes
    );
    assert.strictEqual(postFailRes.statusCode, 200);
    assert.strictEqual(postFailRes.json().ok, true);

    // 5d. Submission with Resend env vars unset
    const savedKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    const subNoEmailRes = makeRes();
    await submitHandler(
      makeReq({
        method: "POST",
        url: "/api/submit/",
        headers: { origin: "http://127.0.0.1:3000" },
        body: {
          name: "UnconfiguredEmailTool",
          url: "https://noemail.example.com/",
          tagline: "Still saves without Resend key.",
          description: "Testing missing env resilience.",
          category: "Writing",
          pricing: "Paid",
          email: "noemail@example.com",
          path: "nobadge",
          consent: true,
        },
      }),
      subNoEmailRes
    );
    process.env.RESEND_API_KEY = savedKey;
    assert.strictEqual(subNoEmailRes.statusCode, 200);
    assert.strictEqual(subNoEmailRes.json().ok, true);
    assert.ok(loggedErrors.length >= 3, `Expected error logs for failed alerts, got ${loggedErrors.length}`);
    console.error = origError;
    console.warn = origWarn;
    ok("Alert failures (HTTP 500, dropped socket, missing env) log errors and never break submit, payment, or post");

    // 6. Deployable function count remains 9
    const apiFns = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
    assert.strictEqual(apiFns.length, 10, `Expected 10 deployable API functions (9 core + /api/mcp), got ${apiFns.length}`);
    ok(`Deployable api/ function count = ${apiFns.length}`);

    console.log(`\nALL ${passed} MILESTONE 17 TESTS PASSED.`);
  } finally {
    console.error = origError;
    console.warn = origWarn;
    redisServer.close();
    resendServer.close();
    paypalServer.close();
    void lib;
  }
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
