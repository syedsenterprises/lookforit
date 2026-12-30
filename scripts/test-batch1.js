// Regression tests for Fix Batch 1 (zero network, zero real secrets).
// Run: node scripts/test-batch1.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");

// In-memory mock Upstash Redis REST server via global.fetch
const store = new Map();
const lists = new Map();
const sets = new Map();
let webhookVerifyValid = true;
let paypalOrderCalls = 0;

function runRedisCmd(cmd) {
  const op = String(cmd[0] || "").toUpperCase();
  if (op === "GET") {
    return store.has(cmd[1]) ? store.get(cmd[1]) : null;
  }
  if (op === "MGET") {
    return cmd.slice(1).map((k) => (store.has(k) ? store.get(k) : null));
  }
  if (op === "SET") {
    const key = cmd[1];
    const val = String(cmd[2]);
    const nx = cmd.slice(3).some((x) => String(x).toUpperCase() === "NX");
    if (nx && store.has(key)) return null;
    store.set(key, val);
    return "OK";
  }
  if (op === "DEL") {
    let n = 0;
    for (const k of cmd.slice(1)) {
      if (store.delete(k)) n++;
      if (lists.delete(k)) n++;
      if (sets.delete(k)) n++;
    }
    return n;
  }
  if (op === "EXPIRE") return 1;
  if (op === "INCR") {
    const k = cmd[1];
    const v = Number(store.get(k) || 0) + 1;
    store.set(k, String(v));
    return v;
  }
  if (op === "LPUSH") {
    const k = cmd[1];
    const arr = lists.get(k) || [];
    for (const v of cmd.slice(2)) arr.unshift(String(v));
    lists.set(k, arr);
    return arr.length;
  }
  if (op === "LREM") {
    const k = cmd[1];
    const target = String(cmd[3]);
    const arr = (lists.get(k) || []).filter((x) => x !== target);
    lists.set(k, arr);
    return 1;
  }
  if (op === "LRANGE") {
    const k = cmd[1];
    const start = Number(cmd[2]);
    const stop = Number(cmd[3]);
    const arr = lists.get(k) || [];
    return arr.slice(start, stop < 0 ? undefined : stop + 1);
  }
  if (op === "LTRIM") {
    const k = cmd[1];
    const start = Number(cmd[2]);
    const stop = Number(cmd[3]);
    const arr = lists.get(k) || [];
    lists.set(k, arr.slice(start, stop + 1));
    return "OK";
  }
  if (op === "SADD") {
    const k = cmd[1];
    const s = sets.get(k) || new Set();
    let added = 0;
    for (const v of cmd.slice(2)) {
      if (!s.has(String(v))) { s.add(String(v)); added++; }
    }
    sets.set(k, s);
    return added;
  }
  if (op === "SREM") {
    const k = cmd[1];
    const s = sets.get(k) || new Set();
    let rem = 0;
    for (const v of cmd.slice(2)) {
      if (s.delete(String(v))) rem++;
    }
    sets.set(k, s);
    return rem;
  }
  if (op === "SCARD") {
    const s = sets.get(cmd[1]);
    return s ? s.size : 0;
  }
  if (op === "SISMEMBER") {
    const s = sets.get(cmd[1]);
    return s && s.has(String(cmd[2])) ? 1 : 0;
  }
  if (op === "SMEMBERS") {
    const s = sets.get(cmd[1]);
    return s ? Array.from(s) : [];
  }
  return null;
}

process.env.UPSTASH_REDIS_REST_URL = "https://mock-redis.local";
process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
process.env.PAYPAL_CLIENT_ID = "mock-client";
process.env.PAYPAL_CLIENT_SECRET = "mock-secret";
process.env.PAYPAL_WEBHOOK_ID = "mock-webhook-id";
process.env.PAYPAL_MODE = "sandbox";
process.env.ADMIN_PASSWORD = "mock-admin-password-test";
process.env.VERCEL = "1";
process.env.NODE_ENV = "production";

global.fetch = async (url, opts) => {
  const u = String(url);
  if (u === "https://mock-redis.local") {
    const cmd = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ result: runRedisCmd(cmd) }) };
  }
  if (u === "https://mock-redis.local/pipeline") {
    const cmds = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => cmds.map((c) => ({ result: runRedisCmd(c) })) };
  }
  if (u.includes("/v1/oauth2/token")) {
    return { ok: true, status: 200, json: async () => ({ access_token: "mock-pp-tok", expires_in: 3600 }) };
  }
  if (u.includes("/v1/notifications/verify-webhook-signature")) {
    return {
      ok: true,
      status: 200,
      json: async () => ({ verification_status: webhookVerifyValid ? "SUCCESS" : "FAILURE" }),
    };
  }
  if (u.includes("/v2/checkout/orders")) {
    paypalOrderCalls++;
    return {
      ok: true,
      status: 201,
      json: async () => ({
        id: "ORDER" + paypalOrderCalls + "TEST",
        status: "CREATED",
        links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=ORDER1TEST" }],
      }),
    };
  }
  throw new Error("Unexpected fetch in unit test: " + u);
};

const { Readable } = require("stream");
function makeReq({ method = "GET", url = "/", headers = {}, body = null }) {
  const raw = body !== null ? JSON.stringify(body) : "";
  const req = Readable.from(raw ? [Buffer.from(raw)] : []);
  req.method = method;
  req.url = url;
  req.headers = Object.assign({ "x-real-ip": "203.0.113.10" }, headers);
  return req;
}
function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(s) { this.body = String(s || ""); },
    json() { return JSON.parse(this.body || "{}"); },
  };
}

const submitHandler = require("../api/_routes/submit");
const boardHandler = require("../api/_routes/board");
const paymentsHandler = require("../api/payments");
const adminHandler = require("../api/admin");
const productHandler = require("../api/_routes/product");
const { hasVisibleBadgeLink } = require("../api/_routes/verify-badge");
const { checkCsrf } = require("../api/_lib");
const { renderEmailWrap, postalAddress } = require("../api/_email");

async function main() {
  let passed = 0;
  function ok(name) { passed++; console.log("  PASS:", name); }

  // Seed user sessions
  const aliceTok = "a".repeat(64);
  const bobTok = "b".repeat(64);
  store.set("lfi:sess:" + aliceTok, "alice");
  store.set("lfi:sess:" + bobTok, "bob");

  // --- Fix 1: Submit hijack prevention & DPDP consent ---
  console.log("Fix 1: submit hijack & DPDP consent");
  const noConsentRes = makeRes();
  await submitHandler(
    makeReq({
      method: "POST",
      url: "/api/submit/",
      body: { name: "ToolA", url: "https://toola.example", tagline: "Tag", description: "Desc", category: "AI", pricing: "Free", email: "a@example.com", path: "badge" },
    }),
    noConsentRes
  );
  assert.strictEqual(noConsentRes.statusCode, 400);
  assert.match(noConsentRes.json().error, /consent/i);
  ok("Rejects submission without DPDP consent (400)");

  const createRes = makeRes();
  await submitHandler(
    makeReq({
      method: "POST",
      url: "/api/submit/",
      headers: { cookie: "lfi_session=" + aliceTok },
      body: { name: "AliceTool", url: "https://alice.example", tagline: "Legit", description: "Desc", category: "AI", pricing: "Free", email: "alice@example.com", path: "badge", slug: "alice-tool", consent: true },
    }),
    createRes
  );
  assert.strictEqual(createRes.statusCode, 200);
  const created = createRes.json();
  assert.match(created.ref, /^LFI-[A-Z0-9]{6}$/);
  assert.strictEqual(created.stored, true);
  ok("Generates ref server-side for new submission (" + created.ref + ")");

  const hijackRes = makeRes();
  await submitHandler(
    makeReq({
      method: "POST",
      url: "/api/submit/",
      body: { ref: created.ref, name: "HACKED", url: "https://phish.example", tagline: "Bad", description: "Bad", category: "AI", pricing: "Free", email: "eve@example.com", path: "badge", consent: true },
    }),
    hijackRes
  );
  assert.strictEqual(hijackRes.statusCode, 409);
  const intact = JSON.parse(store.get("lfi:sub:" + created.ref));
  assert.strictEqual(intact.name, "AliceTool");
  assert.strictEqual(intact.url, "https://alice.example/");
  ok("Blocks unauthenticated overwrite via existing ref (409, record intact)");

  const arbRefRes = makeRes();
  await submitHandler(
    makeReq({
      method: "POST",
      url: "/api/submit/",
      body: { ref: "LFI-ZZZZZZ", name: "X", url: "https://x.example", tagline: "T", description: "D", category: "AI", pricing: "Free", email: "x@example.com", path: "badge", consent: true },
    }),
    arbRefRes
  );
  assert.strictEqual(arbRefRes.statusCode, 400);
  ok("Rejects client-supplied arbitrary ref on new submission (400)");

  const unauthUpd = makeRes();
  await submitHandler(
    makeReq({ method: "POST", url: "/api/submit/", body: { action: "update", ref: created.ref, name: "Evil" } }),
    unauthUpd
  );
  assert.strictEqual(unauthUpd.statusCode, 401);
  ok("Blocks unauthenticated update action (401)");

  const bobUpd = makeRes();
  await submitHandler(
    makeReq({ method: "POST", url: "/api/submit/", headers: { cookie: "lfi_session=" + bobTok }, body: { action: "update", ref: created.ref, name: "Evil" } }),
    bobUpd
  );
  assert.strictEqual(bobUpd.statusCode, 403);
  ok("Blocks cross-user update action (403)");

  const aliceUpd = makeRes();
  await submitHandler(
    makeReq({ method: "POST", url: "/api/submit/", headers: { cookie: "lfi_session=" + aliceTok }, body: { action: "update", ref: created.ref, name: "AliceTool v2" } }),
    aliceUpd
  );
  assert.strictEqual(aliceUpd.statusCode, 200);
  assert.strictEqual(JSON.parse(store.get("lfi:sub:" + created.ref)).name, "AliceTool v2");
  ok("Allows authenticated owner update while keeping ref/status intact");

  // --- Fix 2: Public board spam filtering & ref stripping ---
  console.log("Fix 2: /api/board/ filtering & ref stripping");
  // Seed pending, waitlist, rejected, approved, launched items
  const seedSubs = [
    { ref: "LFI-PEND01", slug: "spam-pending", name: "SpamPending", status: "Whitelisted — verification pending", launchDate: "2027-01-20" },
    { ref: "LFI-WAIT01", slug: "spam-wait", name: "SpamWait", status: "Waitlist — review pending", launchDate: "2027-01-21" },
    { ref: "LFI-REJ001", slug: "spam-rej", name: "SpamRej", status: "Rejected", launchDate: "2027-01-22" },
    { ref: "LFI-APPR01", slug: "good-appr", name: "GoodApproved", status: "Approved — queued", launchDate: "2027-01-25" },
    { ref: "LFI-LNCH01", slug: "good-lnch", name: "GoodLaunched", status: "Launched", launchDate: "2026-12-29" },
  ];
  for (const s of seedSubs) {
    store.set("lfi:sub:" + s.ref, JSON.stringify(s));
    runRedisCmd(["LPUSH", "lfi:queue", s.ref]);
  }
  const boardRes = makeRes();
  await boardHandler(makeReq({ method: "GET", url: "/api/board/" }), boardRes);
  assert.strictEqual(boardRes.statusCode, 200);
  const bj = boardRes.json();
  const allBoard = [].concat(bj.today, bj.thisWeek, bj.upcoming);
  const slugs = allBoard.map((x) => x.slug);
  assert.ok(!slugs.includes("spam-pending"), "pending must not be public");
  assert.ok(!slugs.includes("spam-wait"), "waitlist must not be public");
  assert.ok(!slugs.includes("spam-rej"), "rejected must not be public");
  assert.ok(!slugs.includes("alice-tool"), "unverified AliceTool must not be public");
  assert.ok(slugs.includes("good-appr"), "approved must be public");
  assert.ok(slugs.includes("good-lnch"), "launched must be public");
  assert.ok(slugs.includes("lobbyclip"), "LobbyClip static item must be public");
  assert.ok(slugs.includes("freeai-go"), "FreeAI Go static item must be public");
  assert.ok(allBoard.every((x) => x.ref === undefined), "No item may expose internal ref");
  ok("Exposes only approved/launched + LobbyClip/FreeAI Go and strips all ref codes");

  // --- Fix 5: PayPal approval gating ---
  console.log("Fix 5: checkout approval gating");
  const unapprPay = makeRes();
  await paymentsHandler(
    makeReq({ method: "POST", url: "/api/payments/?action=create", headers: { cookie: "lfi_session=" + aliceTok }, body: { ref: created.ref, plan: "featured" } }),
    unapprPay
  );
  assert.strictEqual(unapprPay.statusCode, 403);
  assert.strictEqual(unapprPay.json().awaitingApproval, true);
  assert.strictEqual(paypalOrderCalls, 0);
  ok("Blocks PayPal order creation on pending/unapproved submission (403)");

  // Approve AliceTool and verify PayPal order creation succeeds
  const aSub = JSON.parse(store.get("lfi:sub:" + created.ref));
  aSub.status = "Approved — queued";
  store.set("lfi:sub:" + created.ref, JSON.stringify(aSub));
  const apprPay = makeRes();
  await paymentsHandler(
    makeReq({ method: "POST", url: "/api/payments/?action=create", headers: { cookie: "lfi_session=" + aliceTok }, body: { ref: created.ref, plan: "featured" } }),
    apprPay
  );
  assert.strictEqual(apprPay.statusCode, 200);
  assert.strictEqual(paypalOrderCalls, 1);
  ok("Allows PayPal order creation once submission is approved (200)");

  // --- Fix 4: PayPal refund / reversal / dispute webhook revocation (idempotent) ---
  console.log("Fix 4: PayPal webhook signature, revocation & idempotency");
  function seedPaidOrder(orderId, capId, plan, ref) {
    const rec = {
      orderId, receiptNo: "LFI-RCPT-TEST", username: "alice", ref,
      toolName: "AliceTool", plan, planLabel: plan, amount: "49.00", currency: "USD",
      status: "completed", captureId: capId, createdAt: new Date().toISOString(),
    };
    store.set("lfi:pay:" + orderId, JSON.stringify(rec));
    store.set("lfi:pay_cap:" + capId, orderId);
    const sub = JSON.parse(store.get("lfi:sub:" + ref));
    if (plan === "featured") {
      sub.featured = true; sub.sponsored = true; sub.featuredPaymentId = orderId;
      sub.featuredUntil = new Date(Date.now() + 30 * 864e5).toISOString();
      sub.status = "Launched — Featured (Sponsored)";
    } else if (plan === "verified") {
      sub.verified = true; sub.verifiedPaymentId = orderId;
      sub.verifiedUntil = new Date(Date.now() + 30 * 864e5).toISOString();
    }
    store.set("lfi:sub:" + ref, JSON.stringify(sub));
  }

  // Bad signature -> 401
  webhookVerifyValid = false;
  const badSig = makeRes();
  await paymentsHandler(
    makeReq({ method: "POST", url: "/api/payments/?action=webhook", body: { id: "EVT-BAD", event_type: "PAYMENT.CAPTURE.REFUNDED" } }),
    badSig
  );
  assert.strictEqual(badSig.statusCode, 401);
  ok("Rejects webhook with invalid PayPal signature (401)");

  const ppHeaders = {
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://api.sandbox.paypal.com/cert",
    "paypal-transmission-id": "mock-tx-id",
    "paypal-transmission-sig": "mock-tx-sig",
    "paypal-transmission-time": "2026-12-29T19:00:00Z",
  };

  webhookVerifyValid = true;
  // PAYMENT.CAPTURE.REFUNDED (links rel=up)
  seedPaidOrder("ORD-REF-1", "CAP-REF-1", "featured", created.ref);
  const refEvt = {
    id: "EVT-REF-1",
    event_type: "PAYMENT.CAPTURE.REFUNDED",
    resource: { id: "REFUND-99", links: [{ rel: "up", href: "https://api-m.sandbox.paypal.com/v2/payments/captures/CAP-REF-1" }] },
  };
  const wh1 = makeRes();
  await paymentsHandler(makeReq({ method: "POST", url: "/api/payments/?action=webhook", headers: ppHeaders, body: refEvt }), wh1);
  assert.strictEqual(wh1.statusCode, 200);
  assert.strictEqual(wh1.json().revoked, true);
  assert.strictEqual(JSON.parse(store.get("lfi:sub:" + created.ref)).featured, false);
  assert.strictEqual(JSON.parse(store.get("lfi:pay:ORD-REF-1")).status, "revoked");
  ok("Revokes Featured on PAYMENT.CAPTURE.REFUNDED");

  // Duplicate event delivery -> idempotent 200
  const whDup = makeRes();
  await paymentsHandler(makeReq({ method: "POST", url: "/api/payments/?action=webhook", headers: ppHeaders, body: refEvt }), whDup);
  assert.strictEqual(whDup.statusCode, 200);
  assert.strictEqual(whDup.json().duplicate, true);
  ok("Handles duplicate webhook event idempotently");

  // PAYMENT.CAPTURE.REVERSED
  seedPaidOrder("ORD-REV-1", "CAP-REV-1", "verified", created.ref);
  const wh2 = makeRes();
  await paymentsHandler(
    makeReq({ method: "POST", url: "/api/payments/?action=webhook", headers: ppHeaders, body: { id: "EVT-REV-1", event_type: "PAYMENT.CAPTURE.REVERSED", resource: { id: "CAP-REV-1" } } }),
    wh2
  );
  assert.strictEqual(wh2.statusCode, 200);
  assert.strictEqual(wh2.json().revoked, true);
  assert.strictEqual(JSON.parse(store.get("lfi:sub:" + created.ref)).verified, false);
  ok("Revokes Verified on PAYMENT.CAPTURE.REVERSED");

  // CUSTOMER.DISPUTE.CREATED
  seedPaidOrder("ORD-DIS-1", "CAP-DIS-1", "featured", created.ref);
  const wh3 = makeRes();
  await paymentsHandler(
    makeReq({
      method: "POST",
      url: "/api/payments/?action=webhook",
      headers: ppHeaders,
      body: { id: "EVT-DIS-1", event_type: "CUSTOMER.DISPUTE.CREATED", resource: { disputed_transactions: [{ seller_transaction_id: "CAP-DIS-1" }] } },
    }),
    wh3
  );
  assert.strictEqual(wh3.statusCode, 200);
  assert.strictEqual(wh3.json().revoked, true);
  assert.strictEqual(JSON.parse(store.get("lfi:sub:" + created.ref)).featured, false);
  ok("Revokes Featured on CUSTOMER.DISPUTE.CREATED");

  // --- Fix 10: Hardening quick wins ---
  console.log("Fix 10: Hardening quick wins");
  // CSRF rejects arbitrary *.vercel.app
  assert.strictEqual(checkCsrf({ method: "POST", headers: { origin: "https://evil-attacker.vercel.app" } }), false);
  assert.strictEqual(checkCsrf({ method: "POST", headers: { origin: "https://lookforit.xyz" } }), true);
  ok("CSRF blocks arbitrary *.vercel.app and allows lookforit.xyz");

  // verify-badge rejects HTML comments & display:none, accepts visible badge anchor
  assert.strictEqual(hasVisibleBadgeLink('<!-- https://lookforit.xyz/assets/badge-dark.svg -->', "demo"), false);
  assert.strictEqual(hasVisibleBadgeLink('<div style="display:none"><a href="https://lookforit.xyz/tools/demo.html"><img src="https://lookforit.xyz/assets/badge-dark.svg"></a></div>', "demo"), false);
  assert.strictEqual(hasVisibleBadgeLink('<footer><a href="https://lookforit.xyz/tools/demo.html?ref=badge"><img src="https://lookforit.xyz/assets/badge-dark.svg" alt="Featured"></a></footer>', "demo"), true);
  assert.strictEqual(hasVisibleBadgeLink('<p>Listed on lookforit.xyz</p>', ""), false);
  ok("verify-badge blocks comments/hidden/plain text, accepts visible badge anchor");

  // admin.js feature enforces 5-slot cap
  for (let i = 1; i <= 5; i++) {
    const r = "LFI-FEAT0" + i;
    store.set("lfi:sub:" + r, JSON.stringify({
      ref: r, name: "Feat" + i, slug: "feat-" + i, featured: true, sponsored: true,
      featuredUntil: new Date(Date.now() + 20 * 864e5).toISOString(), status: "Launched — Featured (Sponsored)",
    }));
    runRedisCmd(["LPUSH", "lfi:queue", r]);
  }
  process.env.ADMIN_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  const { generateTotp } = require("../api/_admin_auth");
  const admBlocked = makeRes();
  await adminHandler(
    makeReq({
      method: "POST",
      url: "/api/admin/",
      headers: {
        "x-admin-password": "mock-admin-password-test",
        "x-admin-totp": generateTotp(process.env.ADMIN_TOTP_SECRET),
      },
      body: { ref: "LFI-APPR01", action: "feature" },
    }),
    admBlocked
  );
  assert.strictEqual(admBlocked.statusCode, 409);
  ok("admin.js feature action enforces 5-slot cap (409 when 5 active)");

  // product comment held for moderation & honeypot blocked
  const pcHp = makeRes();
  await productHandler(
    makeReq({ method: "POST", url: "/api/product/?slug=alice-tool", headers: { cookie: "lfi_session=" + bobTok }, body: { action: "comment", text: "spam", company_website_hp: "bot" } }),
    pcHp
  );
  assert.strictEqual(pcHp.statusCode, 400);
  const pcPost = makeRes();
  await productHandler(
    makeReq({ method: "POST", url: "/api/product/?slug=alice-tool", headers: { cookie: "lfi_session=" + bobTok }, body: { action: "comment", text: "Nice launch!" } }),
    pcPost
  );
  assert.strictEqual(pcPost.statusCode, 202);
  assert.strictEqual(pcPost.json().pending, true);
  const pcGet = makeRes();
  await productHandler(makeReq({ method: "GET", url: "/api/product/?slug=alice-tool" }), pcGet);
  assert.strictEqual(pcGet.json().comments.length, 0);
  ok("Product comments block honeypot and hold new comments pending moderation");

  // Email postal address env-driven
  delete process.env.EMAIL_POSTAL_ADDRESS;
  assert.strictEqual(postalAddress(), "");
  const htmlNoAddr = renderEmailWrap("Test", "<p>Hi</p>", "https://lookforit.xyz/api/newsletter/?action=unsubscribe&token=abc");
  assert.ok(!htmlNoAddr.includes("undefined"));
  process.env.EMAIL_POSTAL_ADDRESS = "Example Test Address Only";
  const htmlWithAddr = renderEmailWrap("Test", "<p>Hi</p>", "https://lookforit.xyz/api/newsletter/?action=unsubscribe&token=abc");
  assert.ok(htmlWithAddr.includes("Example Test Address Only"));
  delete process.env.EMAIL_POSTAL_ADDRESS;
  ok("Email footer includes EMAIL_POSTAL_ADDRESS only when env var is set");

  // Static assertions for deleted files & consent-gated main.js
  assert.strictEqual(fs.existsSync(path.join(__dirname, "../assets/js/consent.js")), false);
  assert.strictEqual(fs.existsSync(path.join(__dirname, "../_headers")), false);
  const mainJs = fs.readFileSync(path.join(__dirname, "../assets/js/main.js"), "utf8");
  assert.ok(mainJs.includes('if (getConsent() !== "accepted") return;'));
  assert.ok(mainJs.includes("lf-cookie-settings"));
  assert.ok(mainJs.includes('"/api/track/"'));
  ok("consent.js and _headers deleted; main.js gates ads on consent + has Cookie Settings + /api/track/");

  console.log(`\nALL ${passed} REGRESSION TESTS PASSED.`);
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
