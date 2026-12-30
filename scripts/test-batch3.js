// Regression tests for Fix Batch 3: Resend webhook suppression, email batching,
// submission pagination (>250), and pending product comments admin UI (zero network, zero real secrets).
// Run: node scripts/test-batch3.js
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

const store = new Map();
const lists = new Map();
const sets = new Map();
let sentEmails = [];
let lastMgetSize = 0;

function runRedisCmd(cmd) {
  const op = String(cmd[0] || "").toUpperCase();
  if (op === "GET") return store.has(cmd[1]) ? store.get(cmd[1]) : null;
  if (op === "MGET") {
    lastMgetSize = cmd.length - 1;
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
    lists.set(k, (lists.get(k) || []).filter((x) => x !== target));
    return 1;
  }
  if (op === "LRANGE") {
    const k = cmd[1];
    const start = Number(cmd[2]);
    const stop = Number(cmd[3]);
    const arr = lists.get(k) || [];
    return arr.slice(start, stop < 0 ? undefined : stop + 1);
  }
  if (op === "LLEN") return (lists.get(cmd[1]) || []).length;
  if (op === "LTRIM") {
    const k = cmd[1];
    lists.set(k, (lists.get(k) || []).slice(Number(cmd[2]), Number(cmd[3]) + 1));
    return "OK";
  }
  if (op === "SADD") {
    const s = sets.get(cmd[1]) || new Set();
    let added = 0;
    for (const v of cmd.slice(2)) {
      if (!s.has(String(v))) { s.add(String(v)); added++; }
    }
    sets.set(cmd[1], s);
    return added;
  }
  if (op === "SREM") {
    const s = sets.get(cmd[1]) || new Set();
    let rem = 0;
    for (const v of cmd.slice(2)) { if (s.delete(String(v))) rem++; }
    sets.set(cmd[1], s);
    return rem;
  }
  if (op === "SCARD") return (sets.get(cmd[1]) || new Set()).size;
  if (op === "SISMEMBER") return (sets.get(cmd[1]) || new Set()).has(String(cmd[2])) ? 1 : 0;
  if (op === "SMEMBERS") return Array.from(sets.get(cmd[1]) || new Set());
  return null;
}

const TEST_RAW_SECRET = Buffer.from("unit-test-svix-signing-key-32byt");
const TEST_WEBHOOK_SECRET = "whsec_" + TEST_RAW_SECRET.toString("base64");

process.env.UPSTASH_REDIS_REST_URL = "https://mock-redis.local";
process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
process.env.RESEND_API_KEY = "mock-resend-key";
process.env.EMAIL_FROM = "LookForIt <hello@lookforit.xyz>";
process.env.RESEND_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
process.env.ADMIN_PASSWORD = "mock-admin-password-b3";
process.env.VERCEL = "1";
process.env.NODE_ENV = "production";

global.fetch = async (url, opts) => {
  const u = String(url);
  if (u === "https://mock-redis.local") {
    return { ok: true, status: 200, json: async () => ({ result: runRedisCmd(JSON.parse(opts.body)) }) };
  }
  if (u === "https://mock-redis.local/pipeline") {
    const cmds = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => cmds.map((c) => ({ result: runRedisCmd(c) })) };
  }
  if (u === "https://api.resend.com/emails") {
    const payload = JSON.parse(opts.body);
    sentEmails.push(payload.to[0]);
    return { ok: true, status: 200, json: async () => ({ id: "msg_" + sentEmails.length }) };
  }
  throw new Error("Unexpected fetch: " + u);
};

function makeReq({ method = "GET", url = "/", headers = {}, body = null, rawBody = null }) {
  const raw = rawBody !== null ? rawBody : (body !== null ? JSON.stringify(body) : "");
  const req = Readable.from(raw ? [Buffer.from(raw)] : []);
  req.method = method;
  req.url = url;
  req.headers = Object.assign({ "x-real-ip": "203.0.113.55" }, headers);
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
function signSvix(id, ts, raw, secretBytes = TEST_RAW_SECRET) {
  const sig = crypto.createHmac("sha256", secretBytes).update(`${id}.${ts}.${raw}`, "utf8").digest("base64");
  return `v1,${sig}`;
}

const newsletterHandler = require("../api/newsletter");
const adminHandler = require("../api/admin");
const boardHandler = require("../api/_routes/board");
const { emailHash, saveSubscriber } = require("../api/_email");

async function main() {
  let passed = 0;
  function ok(name) { passed++; console.log("  PASS:", name); }

  process.env.ADMIN_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  const { generateTotp } = require("../api/_admin_auth");
  const admLoginRes = makeRes();
  await adminHandler(makeReq({
    method: "POST", url: "/api/admin/",
    body: { action: "login", password: process.env.ADMIN_PASSWORD, totp: generateTotp(process.env.ADMIN_TOTP_SECRET) },
  }), admLoginRes);
  assert.strictEqual(admLoginRes.statusCode, 200, "Admin 2FA login should succeed");
  const admCookie = String(admLoginRes.headers["set-cookie"] || "").split(";")[0];
  const adminHeaders = { cookie: admCookie };
  const nowSec = Math.floor(Date.now() / 1000);

  console.log("Item 1: Resend bounce/complaint webhook & suppression");
  // Missing secret -> 503
  delete process.env.RESEND_WEBHOOK_SECRET;
  const noSecRes = makeRes();
  await newsletterHandler(makeReq({ method: "POST", url: "/api/newsletter/?action=webhook", rawBody: "{}" }), noSecRes);
  assert.strictEqual(noSecRes.statusCode, 503);
  ok("Returns 503 when RESEND_WEBHOOK_SECRET is unset");
  process.env.RESEND_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;

  // Invalid signature -> 401
  const bounceEmail = "hardbounce@example.com";
  const complaintEmail = "complainer@example.com";
  const bounceEh = emailHash(bounceEmail);
  const complaintEh = emailHash(complaintEmail);
  await saveSubscriber(bounceEh, { email: bounceEmail, status: "confirmed", unsubToken: "1".repeat(48) });
  await saveSubscriber(complaintEh, { email: complaintEmail, status: "confirmed", unsubToken: "2".repeat(48) });
  // Also seed a launch reminder for bounceEmail
  store.set("lfi:nl:reminder:cool-app:" + bounceEh, JSON.stringify({ email: bounceEmail, slug: "cool-app", toolName: "Cool App", unsubToken: "1".repeat(48), unsubscribed: false }));
  runRedisCmd(["SADD", "lfi:launch_notify:cool-app", bounceEh]);
  runRedisCmd(["SADD", "lfi:nl:reminder_slugs", "cool-app"]);

  const rawBad = JSON.stringify({ type: "email.bounced", data: { to: [bounceEmail], bounce: { type: "Permanent" } } });
  const badSigRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=webhook",
    headers: { "svix-id": "msg_bad", "svix-timestamp": String(nowSec), "svix-signature": "v1,invalid==" },
    rawBody: rawBad,
  }), badSigRes);
  assert.strictEqual(badSigRes.statusCode, 401);
  assert.strictEqual(runRedisCmd(["SISMEMBER", "lfi:nl:suppressed", bounceEh]), 0);
  ok("Rejects invalid Svix signature (401) without suppressing");

  // Skewed timestamp -> 401
  const oldTs = String(nowSec - 600);
  const skewRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=webhook",
    headers: { "svix-id": "msg_skew", "svix-timestamp": oldTs, "svix-signature": signSvix("msg_skew", oldTs, rawBad) },
    rawBody: rawBad,
  }), skewRes);
  assert.strictEqual(skewRes.statusCode, 401);
  ok("Rejects stale Svix timestamp >300s (401)");

  // Transient/soft bounce -> NOT suppressed
  const rawSoft = JSON.stringify({ type: "email.bounced", data: { to: [bounceEmail], bounce: { type: "Transient" } } });
  const softRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=webhook",
    headers: { "svix-id": "msg_soft1", "svix-timestamp": String(nowSec), "svix-signature": signSvix("msg_soft1", String(nowSec), rawSoft) },
    rawBody: rawSoft,
  }), softRes);
  assert.strictEqual(softRes.statusCode, 200);
  assert.strictEqual(softRes.json().suppressed, 0);
  assert.strictEqual(runRedisCmd(["SISMEMBER", "lfi:nl:suppressed", bounceEh]), 0);
  ok("Ignores transient/soft bounce without permanent suppression");

  // Permanent hard bounce -> suppressed + removed from confirmed + reminder disabled
  const hardRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=webhook",
    headers: { "svix-id": "msg_hard1", "svix-timestamp": String(nowSec), "svix-signature": signSvix("msg_hard1", String(nowSec), rawBad) },
    rawBody: rawBad,
  }), hardRes);
  assert.strictEqual(hardRes.statusCode, 200);
  assert.strictEqual(hardRes.json().suppressed, 1);
  assert.strictEqual(runRedisCmd(["SISMEMBER", "lfi:nl:suppressed", bounceEh]), 1);
  assert.strictEqual(runRedisCmd(["SISMEMBER", "lfi:nl:confirmed", bounceEh]), 0);
  assert.strictEqual(JSON.parse(store.get("lfi:nl:reminder:cool-app:" + bounceEh)).unsubscribed, true);
  ok("Permanently suppresses hard bounce, removes from confirmed, disables reminders");

  // Duplicate event ID -> idempotent
  const dupRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=webhook",
    headers: { "svix-id": "msg_hard1", "svix-timestamp": String(nowSec), "svix-signature": signSvix("msg_hard1", String(nowSec), rawBad) },
    rawBody: rawBad,
  }), dupRes);
  assert.strictEqual(dupRes.statusCode, 200);
  assert.strictEqual(dupRes.json().duplicate, true);
  ok("Handles duplicate Resend webhook delivery idempotently");

  // Complaint -> suppressed
  const rawComp = JSON.stringify({ type: "email.complained", data: { to: [complaintEmail] } });
  const compRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=webhook",
    headers: { "svix-id": "msg_comp1", "svix-timestamp": String(nowSec), "svix-signature": signSvix("msg_comp1", String(nowSec), rawComp) },
    rawBody: rawComp,
  }), compRes);
  assert.strictEqual(compRes.statusCode, 200);
  assert.strictEqual(runRedisCmd(["SISMEMBER", "lfi:nl:suppressed", complaintEh]), 1);
  ok("Permanently suppresses email.complained recipient");

  // Re-subscribe / notify blocked for suppressed address
  const resubRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=subscribe",
    body: { email: bounceEmail, consent: true },
  }), resubRes);
  assert.strictEqual(resubRes.statusCode, 400);
  ok("Blocks re-subscription for permanently suppressed address (400)");

  const renotifyRes = makeRes();
  await newsletterHandler(makeReq({
    method: "POST",
    url: "/api/newsletter/?action=notify",
    body: { email: complaintEmail, slug: "cool-app", consent: true },
  }), renotifyRes);
  assert.strictEqual(renotifyRes.statusCode, 400);
  ok("Blocks launch reminder signup for suppressed address (400)");

  console.log("Item 8: Newsletter batching (max 25) & pagination (>250)");
  // Seed 30 valid confirmed subscribers (bounceEmail & complaintEmail already suppressed!)
  for (let i = 0; i < 30; i++) {
    const em = `user${i}@example.com`;
    const eh = emailHash(em);
    await saveSubscriber(eh, { email: em, status: "confirmed", unsubToken: String(i).padStart(48, "a") });
    store.set("lfi:nl:reminder:batch-app:" + eh, JSON.stringify({ email: em, slug: "batch-app", toolName: "Batch App", unsubToken: String(i).padStart(48, "b"), unsubscribed: false }));
    runRedisCmd(["SADD", "lfi:launch_notify:batch-app", eh]);
  }
  // Force suppressed email into confirmed/reminder sets directly to prove senders still skip it
  runRedisCmd(["SADD", "lfi:nl:confirmed", bounceEh]);
  runRedisCmd(["SADD", "lfi:launch_notify:batch-app", bounceEh]);

  sentEmails = [];
  const d1 = makeRes();
  await adminHandler(makeReq({
    method: "POST",
    url: "/api/admin/",
    headers: adminHeaders,
    body: { type: "newsletter", action: "send_digest", digestId: "2026-W53", batchSize: 100 }, // clamped to 25!
  }), d1);
  assert.strictEqual(d1.statusCode, 200);
  const dg1 = d1.json().digest;
  assert.strictEqual(dg1.batchCount, 25, "must clamp batch to 25");
  assert.strictEqual(dg1.hasMore, true);
  assert.strictEqual(dg1.nextCursor, 25);
  assert.ok(!sentEmails.includes(bounceEmail), "suppressed email must never receive digest");

  const d2 = makeRes();
  await adminHandler(makeReq({
    method: "POST",
    url: "/api/admin/",
    headers: adminHeaders,
    body: { type: "newsletter", action: "send_digest", digestId: "2026-W53", resume: true },
  }), d2);
  assert.strictEqual(d2.statusCode, 200);
  const dg2 = d2.json().digest;
  assert.strictEqual(dg2.batchCount, 6); // 30 valid + 1 forced suppressed = 31 total
  assert.strictEqual(dg2.hasMore, false);
  assert.strictEqual(sentEmails.length, 30);
  assert.ok(!sentEmails.includes(bounceEmail));
  ok("Digest clamps batches to <=25, resumes cursor, skips suppressed (30/30 sent)");

  // Idempotent repeat -> 0 additional sends
  const d3 = makeRes();
  await adminHandler(makeReq({
    method: "POST",
    url: "/api/admin/",
    headers: adminHeaders,
    body: { type: "newsletter", action: "send_digest", digestId: "2026-W53" },
  }), d3);
  assert.strictEqual(sentEmails.length, 30);
  ok("Digest preserves NX idempotency across repeat runs");

  // Reminder batching
  sentEmails = [];
  const r1 = makeRes();
  await adminHandler(makeReq({
    method: "POST",
    url: "/api/admin/",
    headers: adminHeaders,
    body: { type: "newsletter", action: "send_reminders", slug: "batch-app", batchSize: 99 },
  }), r1);
  assert.strictEqual(r1.json().batchCount, 25);
  assert.strictEqual(r1.json().hasMore, true);
  const r2 = makeRes();
  await adminHandler(makeReq({
    method: "POST",
    url: "/api/admin/",
    headers: adminHeaders,
    body: { type: "newsletter", action: "send_reminders", slug: "batch-app", resume: true },
  }), r2);
  assert.strictEqual(r2.json().batchCount, 6);
  assert.strictEqual(r2.json().hasMore, false);
  assert.strictEqual(sentEmails.length, 30);
  assert.ok(!sentEmails.includes(bounceEmail));
  ok("Reminder batches clamp to <=25, resume cursor, skip suppressed");

  // Pagination beyond 250 submissions (300 items)
  lists.set("lfi:queue", []);
  for (let i = 1; i <= 300; i++) {
    const ref = "LFI-P" + String(i).padStart(4, "0");
    runRedisCmd(["LPUSH", "lfi:queue", ref]);
    store.set("lfi:sub:" + ref, JSON.stringify({
      ref, name: "Tool " + i, slug: "tool-" + i, status: "Approved — queued", launchDate: "2027-02-01",
    }));
  }
  lastMgetSize = 0;
  const bPage1 = makeRes();
  await boardHandler(makeReq({ method: "GET", url: "/api/board/?limit=100&offset=0" }), bPage1);
  assert.strictEqual(bPage1.statusCode, 200);
  assert.strictEqual(bPage1.json().pagination.total, 300);
  assert.strictEqual(bPage1.json().pagination.hasMore, true);
  assert.strictEqual(bPage1.json().pagination.nextOffset, 100);
  assert.strictEqual(lastMgetSize, 100, "board must not load all 300 into memory");

  const bPage3 = makeRes();
  await boardHandler(makeReq({ method: "GET", url: "/api/board/?limit=100&offset=200" }), bPage3);
  const bp3 = bPage3.json();
  assert.strictEqual(bp3.pagination.hasMore, false);
  assert.strictEqual(bp3.today.length + bp3.thisWeek.length + bp3.upcoming.length, 102); // 100 DB + 2 static
  ok("Board API paginates 300 submissions cleanly (MGET size 100)");

  lastMgetSize = 0;
  const aPage = makeRes();
  await adminHandler(makeReq({ method: "GET", url: "/api/admin/?subsLimit=100&subsOffset=250", headers: adminHeaders }), aPage);
  assert.strictEqual(aPage.statusCode, 200);
  assert.strictEqual(aPage.json().submissions.length, 50);
  assert.strictEqual(aPage.json().submissionsPagination.total, 300);
  assert.strictEqual(aPage.json().submissionsPagination.hasMore, false);
  assert.strictEqual(lastMgetSize, 50, "admin must only load page slice");
  ok("Admin API paginates past 250 submissions (offset 250 -> 50 items)");

  console.log("Item 9: Admin pending product comments moderation UI");
  runRedisCmd(["LPUSH", "lfi:comments:demo-tool", JSON.stringify({ id: "pc_1", user: "alice", text: "Helpful tool!", status: "pending", at: "2026-12-29T10:00:00Z" })]);
  runRedisCmd(["LPUSH", "lfi:product_comments_pending", JSON.stringify({ id: "pc_1", slug: "demo-tool", user: "alice", text: "Helpful tool!", at: "2026-12-29T10:00:00Z" })]);

  const admGet = makeRes();
  await adminHandler(makeReq({ method: "GET", url: "/api/admin/", headers: adminHeaders }), admGet);
  assert.strictEqual(admGet.json().pendingProductCommentCount, 1);
  assert.strictEqual(admGet.json().productCommentsPending[0].id, "pc_1");

  const admMod = makeRes();
  await adminHandler(makeReq({
    method: "POST", url: "/api/admin/", headers: adminHeaders,
    body: { type: "product_comment", slug: "demo-tool", id: "pc_1", action: "approve" },
  }), admMod);
  assert.strictEqual(admMod.statusCode, 200);
  const admAfter = makeRes();
  await adminHandler(makeReq({ method: "GET", url: "/api/admin/", headers: adminHeaders }), admAfter);
  assert.strictEqual(admAfter.json().pendingProductCommentCount, 0);

  const launchJs = fs.readFileSync(path.join(__dirname, "../assets/js/launch.js"), "utf8");
  assert.ok(launchJs.includes('data-admin-tab="comments"'));
  assert.ok(launchJs.includes('type: "product_comment"'));
  assert.ok(launchJs.includes("subs-next-btn"));
  ok("Admin UI lists, approves, and clears pending product comments via Batch 1 handler");

  console.log(`\nALL ${passed} BATCH 3 TESTS PASSED.`);
}

main().catch((err) => { console.error("TEST FAILED:", err); process.exit(1); });
