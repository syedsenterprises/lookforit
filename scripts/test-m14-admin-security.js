// Milestone 14 Regression Tests: Admin TOTP 2FA, Secret ADMIN_PATH, /admin/ 404,
// 2-hour signed HttpOnly SameSite=Strict sessions, logout revocation, combined lockout,
// hard login rate limit, replay protection, and zero secret logging.
const assert = require("assert");
const http = require("http");
const { Readable } = require("stream");

// --- In-memory mock Upstash Redis REST server ---
const store = new Map();
const lists = new Map();
const sets = new Map();
const ttls = new Map();

function purgeIfExpired(key) {
  const exp = ttls.get(key);
  if (exp && Date.now() >= exp) {
    store.delete(key);
    lists.delete(key);
    sets.delete(key);
    ttls.delete(key);
  }
}

function runRedisCmd(cmd) {
  const op = String(cmd[0] || "").toUpperCase();
  const key = cmd[1];
  purgeIfExpired(key);
  if (op === "GET") return store.has(key) ? store.get(key) : null;
  if (op === "SET") {
    const val = String(cmd[2]);
    const opts = cmd.slice(3).map((x) => String(x).toUpperCase());
    if (opts.includes("NX") && store.has(key)) return null;
    store.set(key, val);
    const exIdx = opts.indexOf("EX");
    if (exIdx !== -1 && cmd[3 + exIdx + 1]) {
      ttls.set(key, Date.now() + Number(cmd[3 + exIdx + 1]) * 1000);
    } else {
      ttls.delete(key);
    }
    return "OK";
  }
  if (op === "DEL") {
    let n = 0;
    for (const k of cmd.slice(1)) {
      if (store.delete(k) || lists.delete(k) || sets.delete(k)) n++;
      ttls.delete(k);
    }
    return n;
  }
  if (op === "INCR") {
    const cur = Number(store.get(key) || "0") + 1;
    store.set(key, String(cur));
    return cur;
  }
  if (op === "EXPIRE") {
    ttls.set(key, Date.now() + Number(cmd[2]) * 1000);
    return 1;
  }
  if (op === "LPUSH") {
    const arr = lists.get(key) || [];
    for (const v of cmd.slice(2)) arr.unshift(String(v));
    lists.set(key, arr);
    return arr.length;
  }
  if (op === "LTRIM") {
    const arr = lists.get(key) || [];
    lists.set(key, arr.slice(Number(cmd[2]), Number(cmd[3]) + 1));
    return "OK";
  }
  if (op === "LRANGE") {
    const arr = lists.get(key) || [];
    return arr.slice(Number(cmd[2]), Number(cmd[3]) + 1);
  }
  if (op === "LLEN") return (lists.get(key) || []).length;
  if (op === "SMEMBERS") return Array.from(sets.get(key) || []);
  if (op === "SISMEMBER") return (sets.get(key) || new Set()).has(String(cmd[2])) ? 1 : 0;
  if (op === "SADD") {
    const s = sets.get(key) || new Set();
    let added = 0;
    for (const v of cmd.slice(2)) { if (!s.has(String(v))) { s.add(String(v)); added++; } }
    sets.set(key, s);
    return added;
  }
  if (op === "SREM") {
    const s = sets.get(key);
    if (!s) return 0;
    let rem = 0;
    for (const v of cmd.slice(2)) { if (s.delete(String(v))) rem++; }
    return rem;
  }
  if (op === "MGET") {
    return cmd.slice(1).map((k) => { purgeIfExpired(k); return store.has(k) ? store.get(k) : null; });
  }
  return null;
}

function makeReq({ method = "GET", url = "/api/admin/", headers = {}, body = undefined, ip = "203.0.113.10" }) {
  const payload = body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : "";
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = url;
  req.headers = Object.assign({ "x-real-ip": ip, host: "lookforit.xyz" }, headers);
  if (body !== undefined && !req.headers["content-type"]) req.headers["content-type"] = "application/json";
  req.socket = { remoteAddress: ip };
  return req;
}

function makeRes() {
  const headers = {};
  const res = {
    statusCode: 200,
    headers,
    body: "",
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    end(chunk) { if (chunk) this.body += chunk.toString(); },
    json() { try { return JSON.parse(this.body); } catch (e) { return null; } },
  };
  return res;
}

function resetRateLimitsAndLocks() {
  for (const k of Array.from(store.keys())) {
    if (k.startsWith("lfi:rl:") || k.startsWith("lfi:fail:") || k.startsWith("lfi:lock:") || k.startsWith("lfi:admin:totp_used:")) {
      store.delete(k);
      ttls.delete(k);
    }
  }
}

async function main() {
  const redisServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const parsed = JSON.parse(raw || "[]");
      if (req.url === "/pipeline") {
        const result = parsed.map((c) => ({ result: runRedisCmd(c) }));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } else {
        const result = runRedisCmd(parsed);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ result }));
      }
    });
  });
  await new Promise((r) => redisServer.listen(0, "127.0.0.1", r));

  const TEST_PASS = "super-secret-admin-pass-m14";
  const TEST_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  const TEST_ADMIN_PATH = "/control-9f8e7d6c5b4a3210fedcba98/";

  process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:" + redisServer.address().port;
  process.env.UPSTASH_REDIS_REST_TOKEN = "mock-redis-token";
  process.env.ADMIN_PASSWORD = TEST_PASS;
  process.env.ADMIN_PATH = TEST_ADMIN_PATH;
  delete process.env.ADMIN_TOTP_SECRET;
  delete process.env.VERCEL;
  process.env.NODE_ENV = "test";

  const adminHandler = require("../api/admin");
  const { generateTotp, createAdminToken, verifyAdminToken, ADMIN_SESSION_TTL_SEC } = require("../api/_admin_auth");

  let passed = 0;
  function ok(label) {
    passed++;
    console.log("  PASS:", label);
  }

  try {
    console.log("1. Fail closed when ADMIN_TOTP_SECRET is missing or invalid");
    const rProbeUnset = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/?action=session" }), rProbeUnset);
    assert.strictEqual(rProbeUnset.statusCode, 200);
    assert.strictEqual(rProbeUnset.json().configured, false);
    assert.strictEqual(rProbeUnset.json().authenticated, false);
    assert.match(rProbeUnset.json().error, /ADMIN_TOTP_SECRET/);

    const rNoTotpEnv = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/",
      body: { action: "login", password: TEST_PASS },
    }), rNoTotpEnv);
    assert.strictEqual(rNoTotpEnv.statusCode, 503);
    assert.match(rNoTotpEnv.json().error, /ADMIN_TOTP_SECRET/);

    const rNoTotpEnvHdr = makeRes();
    await adminHandler(makeReq({
      method: "GET", url: "/api/admin/",
      headers: { "x-admin-password": TEST_PASS },
    }), rNoTotpEnvHdr);
    assert.strictEqual(rNoTotpEnvHdr.statusCode, 503);

    process.env.ADMIN_TOTP_SECRET = "NOT_VALID_BASE32!";
    const rBadTotpEnv = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/",
      body: { action: "login", password: TEST_PASS, totp: "123456" },
    }), rBadTotpEnv);
    assert.strictEqual(rBadTotpEnv.statusCode, 503);
    ok("Fails closed (503) when ADMIN_TOTP_SECRET is unset or malformed");

    // Enable valid TOTP secret for remaining tests
    process.env.ADMIN_TOTP_SECRET = TEST_TOTP_SECRET;

    console.log("2. Secret ADMIN_PATH UI gating and /admin/ plain 404");
    const rAdmin404 = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/?__denied=1" }), rAdmin404);
    assert.strictEqual(rAdmin404.statusCode, 404);
    assert.strictEqual(rAdmin404.headers["content-type"], "text/plain; charset=utf-8");
    assert.strictEqual(rAdmin404.body, "Not Found");

    const rWrongPath = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/?__ui=control-000000000000000000000000" }), rWrongPath);
    assert.strictEqual(rWrongPath.statusCode, 404);

    const rTooShortPath = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/?__ui=control-short" }), rTooShortPath);
    assert.strictEqual(rTooShortPath.statusCode, 404);

    const rGoodPath = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/?__ui=control-9f8e7d6c5b4a3210fedcba98" }), rGoodPath);
    assert.strictEqual(rGoodPath.statusCode, 200);
    assert.match(rGoodPath.headers["content-type"], /text\/html/);
    assert.strictEqual(rGoodPath.headers["cache-control"], "no-store, private");
    assert.strictEqual(rGoodPath.headers["x-frame-options"], "DENY");
    assert.match(rGoodPath.headers["x-robots-tag"], /noindex/);
    assert.match(rGoodPath.body, /id="admin-totp"/);
    assert.match(rGoodPath.body, /id="admin-logout-btn"/);

    delete process.env.ADMIN_PATH;
    const rUnsetPath = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/?__ui=control-9f8e7d6c5b4a3210fedcba98" }), rUnsetPath);
    assert.strictEqual(rUnsetPath.statusCode, 404);
    process.env.ADMIN_PATH = TEST_ADMIN_PATH;
    ok("/admin/, wrong paths, short paths, and unset ADMIN_PATH return plain 404; exact path serves hardened HTML");

    console.log("3. Password-only, wrong password, wrong/expired TOTP rejected");
    resetRateLimitsAndLocks();
    const ipReject = "198.51.100.11";
    const rPassOnly = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipReject,
      body: { action: "login", password: TEST_PASS },
    }), rPassOnly);
    assert.strictEqual(rPassOnly.statusCode, 401);

    const rPassOnlyHdr = makeRes();
    await adminHandler(makeReq({
      method: "GET", url: "/api/admin/", ip: ipReject,
      headers: { "x-admin-password": TEST_PASS },
    }), rPassOnlyHdr);
    assert.strictEqual(rPassOnlyHdr.statusCode, 401);

    const expiredCode = generateTotp(TEST_TOTP_SECRET, Date.now() - 90_000); // 3 steps ago (outside +/-1)
    const rExpiredTotp = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipReject,
      body: { action: "login", password: TEST_PASS, totp: expiredCode },
    }), rExpiredTotp);
    assert.strictEqual(rExpiredTotp.statusCode, 401);

    const rBadTotp = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipReject,
      body: { action: "login", password: TEST_PASS, totp: "000000" === generateTotp(TEST_TOTP_SECRET) ? "999999" : "000000" },
    }), rBadTotp);
    assert.strictEqual(rBadTotp.statusCode, 401);
    ok("Password-only (body & header), expired TOTP (90s old), and wrong TOTP all rejected (401)");

    console.log("4. Correct password + TOTP (+/-1 step), replay protection, HttpOnly SameSite=Strict 2h cookie, logout");
    resetRateLimitsAndLocks();
    const ipOk = "198.51.100.22";
    const prevStepCode = generateTotp(TEST_TOTP_SECRET, Date.now() - 30_000); // -1 step tolerance
    const rLoginOk = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipOk,
      headers: { "x-forwarded-proto": "https" },
      body: { action: "login", password: TEST_PASS, totp: prevStepCode },
    }), rLoginOk);
    assert.strictEqual(rLoginOk.statusCode, 200);
    const setCookie = String(rLoginOk.headers["set-cookie"] || "");
    assert.match(setCookie, /lfi_admin_session=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, new RegExp("Max-Age=" + ADMIN_SESSION_TTL_SEC));
    assert.strictEqual(ADMIN_SESSION_TTL_SEC, 7200);
    const cookiePair = setCookie.split(";")[0];

    // Replay of same code must be rejected
    const rReplay = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipOk,
      body: { action: "login", password: TEST_PASS, totp: prevStepCode },
    }), rReplay);
    assert.strictEqual(rReplay.statusCode, 401);

    // Session probe works with cookie
    const rSess = makeRes();
    await adminHandler(makeReq({
      method: "GET", url: "/api/admin/?action=session", ip: ipOk,
      headers: { cookie: cookiePair },
    }), rSess);
    assert.strictEqual(rSess.statusCode, 200);
    assert.strictEqual(rSess.json().authenticated, true);

    // Protected GET works with cookie alone (no password header!)
    const rData = makeRes();
    await adminHandler(makeReq({
      method: "GET", url: "/api/admin/", ip: ipOk,
      headers: { cookie: cookiePair },
    }), rData);
    assert.strictEqual(rData.statusCode, 200);
    assert.ok(Array.isArray(rData.json().audit));

    // Expired token (issued 2h + 1s ago) rejected
    const oldTok = createAdminToken(Date.now() - 7201_000);
    assert.strictEqual(verifyAdminToken(oldTok.token), null);
    const rExpSess = makeRes();
    await adminHandler(makeReq({
      method: "GET", url: "/api/admin/", ip: ipOk,
      headers: { cookie: "lfi_admin_session=" + oldTok.token },
    }), rExpSess);
    assert.strictEqual(rExpSess.statusCode, 401);

    // Tampered token signature rejected
    const rTamper = makeRes();
    await adminHandler(makeReq({
      method: "GET", url: "/api/admin/", ip: ipOk,
      headers: { cookie: cookiePair.slice(0, -3) + "XYZ" },
    }), rTamper);
    assert.strictEqual(rTamper.statusCode, 401);

    // Logout revokes server-side session immediately
    const rLogout = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipOk,
      headers: { cookie: cookiePair },
      body: { action: "logout" },
    }), rLogout);
    assert.strictEqual(rLogout.statusCode, 200);
    assert.match(String(rLogout.headers["set-cookie"] || ""), /Max-Age=0/);

    const rAfterLogout = makeRes();
    await adminHandler(makeReq({
      method: "GET", url: "/api/admin/", ip: ipOk,
      headers: { cookie: cookiePair },
    }), rAfterLogout);
    assert.strictEqual(rAfterLogout.statusCode, 401);
    ok("Password+TOTP login, replay guard, 2h HttpOnly/SameSite=Strict/Secure cookie, expiry, tamper check, and logout revocation all pass");

    console.log("5. Combined lockout (5 failed password + 2FA attempts = 15 min)");
    resetRateLimitsAndLocks();
    const ipLock = "198.51.100.33";
    // 2 wrong passwords
    for (let i = 0; i < 2; i++) {
      const r = makeRes();
      await adminHandler(makeReq({
        method: "POST", url: "/api/admin/", ip: ipLock,
        body: { action: "login", password: "wrong", totp: "123456" },
      }), r);
      assert.strictEqual(r.statusCode, 401);
    }
    // 3 wrong/missing TOTP with RIGHT password -> hits 5th combined failure -> 429 lockout
    for (let i = 0; i < 3; i++) {
      const r = makeRes();
      await adminHandler(makeReq({
        method: "POST", url: "/api/admin/", ip: ipLock,
        body: { action: "login", password: TEST_PASS, totp: i === 0 ? "" : "111111" },
      }), r);
      if (i < 2) assert.strictEqual(r.statusCode, 401);
      else {
        assert.strictEqual(r.statusCode, 429);
        assert.strictEqual(r.headers["retry-after"], "900");
      }
    }
    // Valid credentials must still be blocked during lockout!
    const rDuringLock = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipLock,
      body: { action: "login", password: TEST_PASS, totp: generateTotp(TEST_TOTP_SECRET) },
    }), rDuringLock);
    assert.strictEqual(rDuringLock.statusCode, 429);
    // Session probe must NOT fail or leak
    const rProbeLocked = makeRes();
    await adminHandler(makeReq({ method: "GET", url: "/api/admin/?action=session", ip: ipLock }), rProbeLocked);
    assert.strictEqual(rProbeLocked.statusCode, 200);
    assert.strictEqual(rProbeLocked.json().authenticated, false);
    ok("Combined 5-failure lockout (2 password + 3 2FA) locks IP for 15 min (429, Retry-After: 900)");

    console.log("6. Hard login rate limit (10 attempts / 15 min / IP)");
    resetRateLimitsAndLocks();
    const ipRl = "198.51.100.44";
    for (let i = 0; i < 10; i++) {
      // Clear lock between tries so we isolate the hard rate limit counter from the 5-fail lockout
      store.delete("lfi:lock:admin-lock:" + ipRl);
      store.delete("lfi:fail:admin-lock:" + ipRl);
      const r = makeRes();
      await adminHandler(makeReq({
        method: "POST", url: "/api/admin/", ip: ipRl,
        body: { action: "login", password: "wrong", totp: "000000" },
      }), r);
      assert.strictEqual(r.statusCode, 401, "attempt " + (i + 1) + " should be 401");
    }
    store.delete("lfi:lock:admin-lock:" + ipRl);
    const rRlBlocked = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: ipRl,
      body: { action: "login", password: TEST_PASS, totp: generateTotp(TEST_TOTP_SECRET) },
    }), rRlBlocked);
    assert.strictEqual(rRlBlocked.statusCode, 429);
    assert.strictEqual(rRlBlocked.headers["retry-after"], "900");
    ok("Hard login rate limit blocks 11th attempt within 15 min (429)");

    console.log("7. Zero secret leakage in audit log");
    const auditRaw = (lists.get("lfi:audit") || []).join("\n");
    assert.ok(auditRaw.length > 0, "Audit log should record login/failure/logout events");
    assert.ok(!auditRaw.includes(TEST_PASS), "Audit log must NEVER contain ADMIN_PASSWORD");
    assert.ok(!auditRaw.includes(TEST_TOTP_SECRET), "Audit log must NEVER contain ADMIN_TOTP_SECRET");
    assert.ok(!auditRaw.includes(prevStepCode), "Audit log must NEVER contain TOTP code");
    assert.ok(!auditRaw.includes(expiredCode), "Audit log must NEVER contain expired TOTP code");
    assert.ok(!auditRaw.includes("111111"), "Audit log must NEVER contain invalid TOTP code");
    ok("Audit log records events with zero password, TOTP code, or secret leakage");

    console.log(`\nALL ${passed} MILESTONE 14 TESTS PASSED.`);
  } finally {
    redisServer.close();
  }
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
