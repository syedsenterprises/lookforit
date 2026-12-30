// Milestone 15 Regression Tests: Optional User TOTP 2FA, local SVG QR generation,
// AES-256-GCM secret encryption at rest, 8 hashed single-use backup codes, regeneration,
// combined login lockout (5 fails = 15 min), disable flow, email/password 2FA gating,
// founder unaffected, admin reset + Resend email notification, DPDP erasure, and zero secret leaks.
const assert = require("assert");
const http = require("http");
const { Readable } = require("stream");

const store = new Map();
const lists = new Map();
const sets = new Map();
const ttls = new Map();
const capturedEmails = [];

function purgeIfExpired(key) {
  const exp = ttls.get(key);
  if (exp && Date.now() >= exp) {
    store.delete(key); lists.delete(key); sets.delete(key); ttls.delete(key);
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
    if (exIdx !== -1 && cmd[3 + exIdx + 1]) ttls.set(key, Date.now() + Number(cmd[3 + exIdx + 1]) * 1000);
    else ttls.delete(key);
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
  if (op === "EXPIRE") { ttls.set(key, Date.now() + Number(cmd[2]) * 1000); return 1; }
  if (op === "LPUSH") {
    const arr = lists.get(key) || [];
    for (const v of cmd.slice(2)) arr.unshift(String(v));
    lists.set(key, arr);
    return arr.length;
  }
  if (op === "LTRIM") { lists.set(key, (lists.get(key) || []).slice(Number(cmd[2]), Number(cmd[3]) + 1)); return "OK"; }
  if (op === "LRANGE") return (lists.get(key) || []).slice(Number(cmd[2]), Number(cmd[3]) + 1);
  if (op === "LREM") {
    const arr = lists.get(key) || [];
    const target = String(cmd[3]);
    const next = arr.filter((x) => x !== target);
    lists.set(key, next);
    return arr.length - next.length;
  }
  if (op === "LLEN") return (lists.get(key) || []).length;
  if (op === "SMEMBERS") return Array.from(sets.get(key) || []);
  if (op === "SCARD") return (sets.get(key) || new Set()).size;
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
  if (op === "MGET") return cmd.slice(1).map((k) => { purgeIfExpired(k); return store.has(k) ? store.get(k) : null; });
  return null;
}

function makeReq({ method = "GET", url = "/", headers = {}, body = undefined, ip = "198.51.100.7" }) {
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
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return headers[String(k).toLowerCase()]; },
    end(chunk) { if (chunk) this.body += chunk.toString(); },
    json() { try { return JSON.parse(this.body); } catch (e) { return null; } },
    cookieValue(name) {
      const m = String(headers["set-cookie"] || "").match(new RegExp(name + "=([^;]+)"));
      return m ? m[1] : "";
    },
  };
  return res;
}

async function main() {
  const redisServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const parsed = JSON.parse(raw || "[]");
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url === "/pipeline") res.end(JSON.stringify(parsed.map((c) => ({ result: runRedisCmd(c) }))));
      else res.end(JSON.stringify({ result: runRedisCmd(parsed) }));
    });
  });
  const resendServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      capturedEmails.push(JSON.parse(raw || "{}"));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "re_mock_" + capturedEmails.length }));
    });
  });
  await new Promise((r) => redisServer.listen(0, "127.0.0.1", r));
  await new Promise((r) => resendServer.listen(0, "127.0.0.1", r));

  process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:" + redisServer.address().port;
  process.env.UPSTASH_REDIS_REST_TOKEN = "mock-redis-token";
  process.env.ADMIN_PASSWORD = "test-admin-password-m15";
  process.env.ADMIN_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  process.env.USER_2FA_SECRET = "test-user-2fa-encryption-key-32b";
  process.env.RESEND_API_KEY = "re_mock_m15";
  process.env.EMAIL_FROM = "LookForIt <hello@lookforit.xyz>";
  process.env.EMAIL_API_BASE = "http://127.0.0.1:" + resendServer.address().port;
  delete process.env.VERCEL;
  process.env.NODE_ENV = "test";

  const authHandler = require("../api/auth");
  const profileHandler = require("../api/_routes/profile");
  const adminHandler = require("../api/admin");
  const { generateTotp } = require("../api/_admin_auth");
  const { generateQrMatrix } = require("../api/_qr");

  let passed = 0;
  function ok(label) { passed++; console.log("  PASS:", label); }

  try {
    console.log("1. Local QR generator produces valid ISO matrix (zero external calls)");
    const uri = "otpauth://totp/LookForIt:alice?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=LookForIt&algorithm=SHA1&digits=6&period=30";
    const qr = generateQrMatrix(uri);
    assert.ok(qr.size >= 33 && qr.size <= 57, "Expected QR version 4-10 size, got " + qr.size);
    // Verify top-left finder pattern dark border & center
    assert.strictEqual(qr.mat[0][0], 1);
    assert.strictEqual(qr.mat[0][6], 1);
    assert.strictEqual(qr.mat[3][3], 1);
    assert.strictEqual(qr.mat[1][1], 0);
    // Verify top-right and bottom-left finders
    assert.strictEqual(qr.mat[0][qr.size - 1], 1);
    assert.strictEqual(qr.mat[qr.size - 1][0], 1);
    ok("Local QR matrix valid with all 3 finder patterns (size " + qr.size + "x" + qr.size + ")");

    console.log("2. Signup user + optional 2FA setup (encrypted secret + local SVG QR) + enable with 8 hashed backup codes");
    const sRes = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=signup",
      body: { username: "alice", name: "Alice Maker", email: "alice@example.com", password: "AlicePassword123!", consent: true },
    }), sRes);
    assert.strictEqual(sRes.statusCode, 200);
    let aliceCookie = "lfi_session=" + sRes.cookieValue("lfi_session");

    // Mark alice verified (email verification mandatory in PR #31)
    const aliceRaw = JSON.parse(store.get("lfi:user:alice"));
    aliceRaw.emailVerified = true;
    store.set("lfi:user:alice", JSON.stringify(aliceRaw));

    const setupRes = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=totp_setup", headers: { cookie: aliceCookie }, body: {} }), setupRes);
    assert.strictEqual(setupRes.statusCode, 200);
    const setupJson = setupRes.json();
    assert.match(setupJson.secret, /^[A-Z2-7]{32}$/);
    assert.match(setupJson.qrSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.ok(!setupJson.qrSvg.includes("http://api."), "QR must be local, never external");
    // Pending secret in Redis must be encrypted, NOT plaintext
    const pendingRaw = store.get("lfi:2fa_pending:alice");
    assert.ok(pendingRaw && !pendingRaw.includes(setupJson.secret), "Pending secret must be encrypted at rest");
    const aliceSecret = setupJson.secret;

    // Confirm with wrong code fails
    const badEnable = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=totp_enable", headers: { cookie: aliceCookie },
      body: { code: "000000" === generateTotp(aliceSecret) ? "999999" : "000000" },
    }), badEnable);
    assert.strictEqual(badEnable.statusCode, 401);

    // Confirm with valid code enables 2FA & returns 8 backup codes ONCE
    const enableCode = generateTotp(aliceSecret);
    const enRes = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=totp_enable", headers: { cookie: aliceCookie },
      body: { code: enableCode },
    }), enRes);
    assert.strictEqual(enRes.statusCode, 200);
    const enJson = enRes.json();
    assert.strictEqual(enJson.backupCodes.length, 8);
    assert.strictEqual(enJson.user.twoFactorEnabled, true);
    assert.strictEqual(enJson.user.twoFactor.backupCodesRemaining, 8);
    assert.ok(!enRes.body.includes(aliceSecret), "API response must never expose secret after enable");
    assert.ok(!enRes.body.includes("secretEnc"), "API response must never expose secretEnc");
    assert.ok(!enRes.body.includes("backupCodeHashes"), "API response must never expose backupCodeHashes");

    // Stored user record has encrypted secret & hashed backup codes only
    const storedAlice = store.get("lfi:user:alice");
    assert.ok(!storedAlice.includes(aliceSecret), "Stored secret must be AES-256-GCM encrypted");
    for (const bc of enJson.backupCodes) {
      assert.ok(!storedAlice.includes(bc), "Backup code must be stored hashed, never plaintext");
      assert.ok(!storedAlice.includes(bc.replace("-", "")), "Normalized backup code must not appear plaintext");
    }
    assert.strictEqual(store.get("lfi:2fa_pending:alice"), undefined, "Pending secret must be deleted after enable");

    // /api/auth/?action=me and /api/auth/?action=export must NEVER expose secret or hashes
    const meRes = makeRes();
    await authHandler(makeReq({ method: "GET", url: "/api/auth/?action=me", headers: { cookie: aliceCookie } }), meRes);
    assert.ok(!meRes.body.includes(aliceSecret) && !meRes.body.includes("secretEnc") && !meRes.body.includes("backupCodeHashes"));
    const expRes = makeRes();
    await authHandler(makeReq({ method: "GET", url: "/api/auth/?action=export", headers: { cookie: aliceCookie } }), expRes);
    assert.ok(!expRes.body.includes(aliceSecret) && !expRes.body.includes("secretEnc") && !expRes.body.includes("backupCodeHashes"));
    ok("Setup, local QR, confirm, AES-256-GCM encryption, 8 hashed backup codes, and zero secret leaks in API/export");

    console.log("3. Login with 2FA (password alone issues NO session; TOTP + backup single-use work)");
    const l1 = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login", ip: "198.51.100.51",
      body: { id: "alice", password: "AlicePassword123!" },
    }), l1);
    assert.strictEqual(l1.statusCode, 200);
    assert.strictEqual(l1.json().twoFactorRequired, true);
    assert.ok(l1.json().challengeToken);
    assert.strictEqual(l1.cookieValue("lfi_session"), "", "Session cookie MUST NOT be issued before 2FA passes");

    // Expired TOTP (90s old) rejected
    const lExp = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login_2fa", ip: "198.51.100.51",
      body: { challengeToken: l1.json().challengeToken, code: generateTotp(aliceSecret, Date.now() - 90_000) },
    }), lExp);
    assert.strictEqual(lExp.statusCode, 401);

    // Same TOTP step used at enable is blocked by replay guard; use +1 step (+30s) or backup code!
    const backup1 = enJson.backupCodes[0];
    const lBackup = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login_2fa", ip: "198.51.100.51",
      body: { challengeToken: l1.json().challengeToken, code: backup1 },
    }), lBackup);
    assert.strictEqual(lBackup.statusCode, 200);
    assert.strictEqual(lBackup.json().usedBackupCode, true);
    assert.strictEqual(lBackup.json().user.twoFactor.backupCodesRemaining, 7);
    assert.ok(lBackup.cookieValue("lfi_session"), "Session cookie issued after password + backup code");
    aliceCookie = "lfi_session=" + lBackup.cookieValue("lfi_session");

    // Reusing the same backup code MUST fail
    const l2 = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login", ip: "198.51.100.52",
      body: { id: "alice", password: "AlicePassword123!" },
    }), l2);
    const lReuse = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login_2fa", ip: "198.51.100.52",
      body: { challengeToken: l2.json().challengeToken, code: backup1 },
    }), lReuse);
    assert.strictEqual(lReuse.statusCode, 401);
    ok("Password-only issues no session; expired TOTP rejected; backup code works ONCE and decrements count");

    console.log("4. Backup code regeneration invalidates old codes; email & password change require 2FA");
    const regenFail = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=totp_regenerate_backups", headers: { cookie: aliceCookie },
      body: { password: "AlicePassword123!", code: "ZZZZ-ZZZZ" },
    }), regenFail);
    assert.strictEqual(regenFail.statusCode, 401);

    const regenOk = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=totp_regenerate_backups", headers: { cookie: aliceCookie },
      body: { password: "AlicePassword123!", code: enJson.backupCodes[1] },
    }), regenOk);
    assert.strictEqual(regenOk.statusCode, 200);
    const freshBackups = regenOk.json().backupCodes;
    assert.strictEqual(freshBackups.length, 8);
    assert.strictEqual(regenOk.json().user.twoFactor.backupCodesRemaining, 8);

    // Old unused backup code #2 must no longer work after regen
    const lOldBc = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login_2fa", ip: "198.51.100.52",
      body: { challengeToken: l2.json().challengeToken, code: enJson.backupCodes[2] },
    }), lOldBc);
    assert.strictEqual(lOldBc.statusCode, 401);

    // Email change without TOTP blocked (401)
    const emNo2fa = makeRes();
    await profileHandler(makeReq({
      method: "POST", url: "/api/profile/", headers: { cookie: aliceCookie },
      body: { name: "Alice Maker", email: "alice-new@example.com" },
    }), emNo2fa);
    assert.strictEqual(emNo2fa.statusCode, 401);

    // Email change WITH valid backup code succeeds
    const emOk = makeRes();
    await profileHandler(makeReq({
      method: "POST", url: "/api/profile/", headers: { cookie: aliceCookie },
      body: { name: "Alice Maker", email: "alice-new@example.com", totp: freshBackups[0] },
    }), emOk);
    assert.strictEqual(emOk.statusCode, 200);
    assert.strictEqual(emOk.json().emailChangeRequested, true);

    // Password change without TOTP blocked (401)
    const pwNo2fa = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=change_password", headers: { cookie: aliceCookie },
      body: { currentPassword: "AlicePassword123!", newPassword: "NewAlicePassword456!" },
    }), pwNo2fa);
    assert.strictEqual(pwNo2fa.statusCode, 401);

    // Password change WITH valid backup code succeeds
    const pwOk = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=change_password", headers: { cookie: aliceCookie },
      body: { currentPassword: "AlicePassword123!", newPassword: "NewAlicePassword456!", totp: freshBackups[1] },
    }), pwOk);
    assert.strictEqual(pwOk.statusCode, 200);
    aliceCookie = "lfi_session=" + pwOk.cookieValue("lfi_session");
    ok("Regeneration invalidates old codes; email change & password change gated by 2FA");

    console.log("5. Combined login lockout (5 mixed password + 2FA failures = 15 min)");
    store.delete("lfi:lock:login-acct:alice");
    store.delete("lfi:fail:login-acct:alice");
    const lockIp = "198.51.100.66";
    // 2 wrong passwords
    for (let i = 0; i < 2; i++) {
      const r = makeRes();
      await authHandler(makeReq({
        method: "POST", url: "/api/auth/?action=login", ip: lockIp,
        body: { id: "alice", password: "WrongPassword!" },
      }), r);
      assert.strictEqual(r.statusCode, 401);
    }
    // Get challenge with correct password
    const lc = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login", ip: lockIp,
      body: { id: "alice", password: "NewAlicePassword456!" },
    }), lc);
    assert.strictEqual(lc.json().twoFactorRequired, true);
    // 3 wrong 2FA codes -> 5th combined failure locks account for 15 min
    for (let i = 0; i < 3; i++) {
      const r = makeRes();
      await authHandler(makeReq({
        method: "POST", url: "/api/auth/?action=login_2fa", ip: lockIp,
        body: { challengeToken: lc.json().challengeToken, code: "123123" },
      }), r);
      assert.strictEqual(r.statusCode, i < 2 ? 401 : 429);
    }
    const rLocked = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login", ip: lockIp,
      body: { id: "alice", password: "NewAlicePassword456!", totp: freshBackups[2] },
    }), rLocked);
    assert.strictEqual(rLocked.statusCode, 429);
    ok("Combined lockout (2 wrong passwords + 3 wrong 2FA codes) locks account for 15 min (429)");

    console.log("6. Disable 2FA flow + Admin reset 2FA with audit log & Resend email");
    // Clear lockout for disable test
    store.delete("lfi:lock:login-acct:alice");
    store.delete("lfi:fail:login-acct:alice");
    const disBad = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=totp_disable", headers: { cookie: aliceCookie },
      body: { password: "NewAlicePassword456!", code: "BAD0-CODE" },
    }), disBad);
    assert.strictEqual(disBad.statusCode, 401);

    const disOk = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=totp_disable", headers: { cookie: aliceCookie },
      body: { password: "NewAlicePassword456!", code: freshBackups[2] },
    }), disOk);
    assert.strictEqual(disOk.statusCode, 200);
    assert.strictEqual(disOk.json().user.twoFactorEnabled, false);

    // Re-enable for admin reset test
    const st2 = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=totp_setup", headers: { cookie: aliceCookie }, body: {} }), st2);
    const sec2 = st2.json().secret;
    const en2 = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=totp_enable", headers: { cookie: aliceCookie },
      body: { code: generateTotp(sec2, Date.now() + 30_000) },
    }), en2);
    assert.strictEqual(en2.statusCode, 200);

    // Admin login with password + admin TOTP -> reset alice's 2FA
    const admLog = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: "198.51.100.99",
      body: { action: "login", password: process.env.ADMIN_PASSWORD, totp: generateTotp(process.env.ADMIN_TOTP_SECRET) },
    }), admLog);
    assert.strictEqual(admLog.statusCode, 200);
    const admCookie = "lfi_admin_session=" + admLog.cookieValue("lfi_admin_session");

    const emailCountBefore = capturedEmails.length;
    const admReset = makeRes();
    await adminHandler(makeReq({
      method: "POST", url: "/api/admin/", ip: "198.51.100.99", headers: { cookie: admCookie },
      body: { type: "user", action: "reset_2fa", username: "alice" },
    }), admReset);
    assert.strictEqual(admReset.statusCode, 200);
    assert.strictEqual(admReset.json().twoFactorEnabled, false);
    assert.strictEqual(admReset.json().emailSent, true);
    assert.strictEqual(capturedEmails.length, emailCountBefore + 1);
    assert.deepStrictEqual(capturedEmails[capturedEmails.length - 1].to, ["alice@example.com"]);
    assert.match(capturedEmails[capturedEmails.length - 1].subject, /2FA|two-factor/i);
    assert.ok((lists.get("lfi:audit") || []).join("\n").includes("user_2fa_reset"), "Audit log must record user_2fa_reset");
    assert.ok(!(lists.get("lfi:audit") || []).join("\n").includes(sec2), "Audit log must NEVER contain user TOTP secret");
    ok("Disable flow works; admin reset clears 2FA, audit-logs user_2fa_reset, and sends Resend email");

    console.log("7. Founder account unaffected (2FA optional, exemptions intact) + DPDP erasure deletes 2FA secret");
    const fRes = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=signup", ip: "198.51.100.77",
      body: { username: "syedsenterprises", name: "Syed", email: "founder@example.com", password: "FounderPassword123!", consent: true },
    }), fRes);
    const fObj = JSON.parse(store.get("lfi:user:syedsenterprises"));
    fObj.role = "founder";
    store.set("lfi:user:syedsenterprises", JSON.stringify(fObj));

    const fLogin = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=login", ip: "198.51.100.77",
      body: { id: "syedsenterprises", password: "FounderPassword123!" },
    }), fLogin);
    assert.strictEqual(fLogin.statusCode, 200);
    assert.strictEqual(fLogin.json().user.isFounder, true);
    assert.strictEqual(fLogin.json().user.twoFactorEnabled, false);
    assert.ok(fLogin.cookieValue("lfi_session"), "Founder can sign in without 2FA (optional)");

    // Pending 2FA secret is deleted on DPDP delete_account
    const aliceSt3 = makeRes();
    await authHandler(makeReq({ method: "POST", url: "/api/auth/?action=totp_setup", headers: { cookie: aliceCookie }, body: {} }), aliceSt3);
    assert.ok(store.get("lfi:2fa_pending:alice"));
    const delRes = makeRes();
    await authHandler(makeReq({
      method: "POST", url: "/api/auth/?action=delete_account", headers: { cookie: aliceCookie },
      body: { password: "NewAlicePassword456!" },
    }), delRes);
    assert.strictEqual(delRes.statusCode, 200);
    assert.strictEqual(store.get("lfi:user:alice"), undefined);
    assert.strictEqual(store.get("lfi:2fa_pending:alice"), undefined);
    ok("Founder stays optional/unrestricted; DPDP erasure deletes user + pending/active 2FA secrets");

    console.log(`\nALL ${passed} MILESTONE 15 TESTS PASSED.`);
  } finally {
    redisServer.close();
    resendServer.close();
  }
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
