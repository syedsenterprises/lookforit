// Milestone 14: Admin TOTP 2FA, signed short-lived sessions, and secret ADMIN_PATH helpers.
// Uses pure Node.js crypto — zero external dependencies. Never logs passwords, TOTP codes, or secrets.
const crypto = require("crypto");
const { isSafeEqual } = require("./_lib");

const ADMIN_COOKIE_NAME = "lfi_admin_session";
const ADMIN_SESSION_TTL_SEC = 60 * 60 * 2; // 2 hours
const TOTP_STEP_SEC = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1; // +/- 1 step tolerance (30s before/after)
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const SECRET_PATH_RE = /^\/(?:control|ops|manage)-[A-Za-z0-9_-]{16,80}\/$/;

function decodeBase32(input) {
  const clean = String(input || "").toUpperCase().replace(/[\s-]+/g, "").replace(/=+$/, "");
  if (!clean || clean.length < 16) return null; // Reject weak/empty secrets (<80 bits)
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (out.length < 10) return null; // Minimum 80-bit key
  return Buffer.from(out);
}

function getTotpKey(secretOverride) {
  const raw = secretOverride !== undefined ? secretOverride : process.env.ADMIN_TOTP_SECRET;
  if (!raw || !String(raw).trim()) return null;
  return decodeBase32(raw);
}

function hotp(keyBuf, counter) {
  const buf = Buffer.alloc(8);
  let c = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    buf[i] = Number(c & 0xffn);
    c >>= 8n;
  }
  const hmac = crypto.createHmac("sha1", keyBuf).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** TOTP_DIGITS;
  return String(bin % mod).padStart(TOTP_DIGITS, "0");
}

function generateTotp(secretBase32, nowMs) {
  const key = decodeBase32(secretBase32);
  if (!key) return null;
  const step = Math.floor((nowMs !== undefined ? nowMs : Date.now()) / 1000 / TOTP_STEP_SEC);
  return hotp(key, step);
}

function verifyTotp(code, secretOverride, nowMs) {
  const key = getTotpKey(secretOverride);
  if (!key) return { ok: false, configured: false, step: null };
  const clean = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return { ok: false, configured: true, step: null };
  const currentStep = Math.floor((nowMs !== undefined ? nowMs : Date.now()) / 1000 / TOTP_STEP_SEC);
  let matchedStep = null;
  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta++) {
    const candidateStep = currentStep + delta;
    if (candidateStep < 0) continue;
    const expected = hotp(key, candidateStep);
    if (isSafeEqual(clean, expected)) {
      matchedStep = candidateStep;
    }
  }
  return { ok: matchedStep !== null, configured: true, step: matchedStep };
}

function signingSecret() {
  const explicit = String(process.env.ADMIN_SESSION_SECRET || "").trim();
  const pass = String(process.env.ADMIN_PASSWORD || "");
  const totp = String(process.env.ADMIN_TOTP_SECRET || "");
  if (!pass || !totp) return null;
  // Derive signing key from explicit secret + current credentials so rotating password/2FA invalidates sessions.
  return crypto
    .createHash("sha256")
    .update("lfi-admin-sess-v1:" + explicit + ":" + pass + ":" + totp)
    .digest();
}

function createAdminToken(nowMs) {
  const key = signingSecret();
  if (!key) return null;
  const nowSec = Math.floor((nowMs !== undefined ? nowMs : Date.now()) / 1000);
  const expSec = nowSec + ADMIN_SESSION_TTL_SEC;
  const sid = crypto.randomBytes(18).toString("base64url");
  const payload = {
    sub: "admin",
    sid,
    iat: nowSec,
    exp: expSec,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(body).digest("base64url");
  return {
    token: body + "." + sig,
    sid,
    iat: nowSec,
    exp: expSec,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

function verifyAdminToken(token, nowMs) {
  if (!token || typeof token !== "string") return null;
  const key = signingSecret();
  if (!key) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expectedSig = crypto.createHmac("sha256", key).update(parts[0]).digest("base64url");
  if (!isSafeEqual(parts[1], expectedSig)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch (e) {
    return null;
  }
  if (!payload || payload.sub !== "admin" || !payload.sid || !payload.exp) return null;
  const nowSec = Math.floor((nowMs !== undefined ? nowMs : Date.now()) / 1000);
  if (Number(payload.exp) <= nowSec) return null;
  return payload;
}

function parseCookies(req) {
  const out = {};
  const raw = req && req.headers && req.headers.cookie;
  if (!raw) return out;
  String(raw).split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function getAdminCookieToken(req) {
  const cookies = parseCookies(req);
  return cookies[ADMIN_COOKIE_NAME] || "";
}

function isSecureRequest(req) {
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") return true;
  const proto = req && req.headers && req.headers["x-forwarded-proto"];
  return String(proto || "").toLowerCase() === "https";
}

function appendSetCookie(res, cookieVal) {
  const prev = typeof res.getHeader === "function" ? res.getHeader("Set-Cookie") : undefined;
  if (!prev) {
    res.setHeader("Set-Cookie", cookieVal);
  } else if (Array.isArray(prev)) {
    res.setHeader("Set-Cookie", prev.concat(cookieVal));
  } else {
    res.setHeader("Set-Cookie", [String(prev), cookieVal]);
  }
}

function setAdminSessionCookie(req, res, token) {
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${ADMIN_SESSION_TTL_SEC}`,
    "HttpOnly",
    "SameSite=Strict",
  ];
  if (isSecureRequest(req)) parts.push("Secure");
  appendSetCookie(res, parts.join("; "));
}

function clearAdminSessionCookie(req, res) {
  const parts = [
    `${ADMIN_COOKIE_NAME}=`,
    "Path=/",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "HttpOnly",
    "SameSite=Strict",
  ];
  if (isSecureRequest(req)) parts.push("Secure");
  appendSetCookie(res, parts.join("; "));
}

function normalizeAdminPath(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.includes("..") || s.includes("?") || s.includes("#")) return "";
  let p = s.startsWith("/") ? s : "/" + s;
  p = p.endsWith("/") ? p : p + "/";
  if (p.includes("//")) return "";
  if (p.toLowerCase() === "/admin/") return "";
  if (!SECRET_PATH_RE.test(p)) return "";
  return p;
}

function isMatchingAdminUiPath(rawCandidate) {
  const expected = normalizeAdminPath(process.env.ADMIN_PATH);
  if (!expected) return false;
  const candidate = normalizeAdminPath(rawCandidate);
  if (!candidate) return false;
  return isSafeEqual(candidate, expected);
}

module.exports = {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_SEC,
  TOTP_STEP_SEC,
  TOTP_DIGITS,
  TOTP_WINDOW,
  decodeBase32,
  getTotpKey,
  generateTotp,
  verifyTotp,
  createAdminToken,
  verifyAdminToken,
  getAdminCookieToken,
  setAdminSessionCookie,
  clearAdminSessionCookie,
  normalizeAdminPath,
  isMatchingAdminUiPath,
};
