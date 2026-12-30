// Milestone 15: Optional per-user TOTP 2FA, AES-256-GCM secret encryption at rest,
// hashed single-use backup codes, replay protection, and 2FA login challenge tokens.
// Reuses RFC 6238 TOTP helpers from api/_admin_auth.js. Never logs secrets or codes.
const crypto = require("crypto");
const { kv, kvConfig, isSafeEqual, safeParseJson } = require("./_lib");
const { generateTotp, verifyTotp } = require("./_admin_auth");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BACKUP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No ambiguous 0/O/1/I
const BACKUP_CODE_COUNT = 8;
const PENDING_2FA_TTL_SEC = 600; // 10 min setup window
const LOGIN_CHALLENGE_TTL_SEC = 300; // 5 min 2FA login challenge

function encryptionKey() {
  const src = String(
    process.env.USER_2FA_SECRET ||
    process.env.EMAIL_VERIFY_SECRET ||
    process.env.ADMIN_SESSION_SECRET ||
    process.env.ADMIN_PASSWORD ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    "lfi-user-2fa-local-v1"
  );
  return crypto.createHash("sha256").update("lfi-user-2fa-enc-v1:" + src, "utf8").digest();
}

function generateBase32Secret(byteLen) {
  const bytes = crypto.randomBytes(byteLen || 20); // 160-bit default
  let value = 0;
  let bits = 0;
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function encryptSecret(plaintext) {
  const key = encryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return "v1:" + iv.toString("base64url") + ":" + tag.toString("base64url") + ":" + ct.toString("base64url");
}

function decryptSecret(encoded) {
  const s = String(encoded || "");
  const parts = s.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const key = encryptionKey();
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ct = Buffer.from(parts[3], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch (e) {
    return null;
  }
}

function normalizeBackupCode(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function hashBackupCode(normCode, salt) {
  return crypto.createHash("sha256").update("lfi-2fa-backup:" + salt + ":" + normCode, "utf8").digest("hex");
}

function generateBackupCodes(count) {
  const n = count || BACKUP_CODE_COUNT;
  const plaintext = [];
  const hashed = [];
  for (let i = 0; i < n; i++) {
    let raw = "";
    const bytes = crypto.randomBytes(8);
    for (let j = 0; j < 8; j++) {
      raw += BACKUP_ALPHABET[bytes[j] % BACKUP_ALPHABET.length];
    }
    const formatted = raw.slice(0, 4) + "-" + raw.slice(4);
    const salt = crypto.randomBytes(12).toString("hex");
    plaintext.push(formatted);
    hashed.push({
      id: "bc_" + crypto.randomBytes(4).toString("hex"),
      salt,
      hash: hashBackupCode(raw, salt),
      usedAt: null,
    });
  }
  return { plaintext, hashed };
}

function buildOtpauthUri(username, secretBase32) {
  const issuer = "LookForIt";
  const label = encodeURIComponent(issuer + ":" + String(username || "user"));
  return (
    "otpauth://totp/" + label +
    "?secret=" + encodeURIComponent(secretBase32) +
    "&issuer=" + encodeURIComponent(issuer) +
    "&algorithm=SHA1&digits=6&period=30"
  );
}

function isUserTwoFactorEnabled(user) {
  return Boolean(user && user.twoFactor && user.twoFactor.enabled && user.twoFactor.secretEnc);
}

function countRemainingBackupCodes(user) {
  if (!user || !user.twoFactor || !Array.isArray(user.twoFactor.backupCodeHashes)) return 0;
  return user.twoFactor.backupCodeHashes.filter((c) => c && c.hash && !c.usedAt).length;
}

async function savePendingTwoFactorSecret(username, secretBase32) {
  if (!kvConfig() || !username || !secretBase32) return false;
  const rec = {
    secretEnc: encryptSecret(secretBase32),
    createdAt: new Date().toISOString(),
  };
  await kv(["SET", "lfi:2fa_pending:" + username, JSON.stringify(rec), "EX", PENDING_2FA_TTL_SEC]);
  return true;
}

async function getPendingTwoFactorSecret(username) {
  if (!kvConfig() || !username) return null;
  const raw = await kv(["GET", "lfi:2fa_pending:" + username]);
  const rec = safeParseJson(raw, null);
  if (!rec || !rec.secretEnc) return null;
  return decryptSecret(rec.secretEnc);
}

async function deletePendingTwoFactorSecret(username) {
  if (!kvConfig() || !username) return;
  await kv(["DEL", "lfi:2fa_pending:" + username]);
}

async function verifyUserTotpWithReplay(username, secretBase32, code) {
  const res = verifyTotp(code, secretBase32);
  if (!res.ok) return { ok: false, reason: "invalid_totp" };
  if (kvConfig()) {
    const claimed = await kv(["SET", "lfi:2fa_used:" + username + ":" + res.step, "1", "EX", 120, "NX"]);
    if (!claimed) return { ok: false, reason: "replayed_totp" };
  }
  return { ok: true, step: res.step };
}

function consumeBackupCodeInPlace(user, rawCode) {
  const norm = normalizeBackupCode(rawCode);
  if (!norm || norm.length !== 8) return { ok: false };
  if (!user || !user.twoFactor || !Array.isArray(user.twoFactor.backupCodeHashes)) return { ok: false };
  const list = user.twoFactor.backupCodeHashes;
  let matchIdx = -1;
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (!entry || entry.usedAt || !entry.salt || !entry.hash) continue;
    const candidate = hashBackupCode(norm, entry.salt);
    if (isSafeEqual(candidate, entry.hash)) {
      matchIdx = i;
    }
  }
  if (matchIdx === -1) return { ok: false };
  // Permanently mark single-use backup code consumed
  list[matchIdx].usedAt = new Date().toISOString();
  return {
    ok: true,
    remaining: list.filter((c) => c && c.hash && !c.usedAt).length,
  };
}

async function verifyUserSecondFactor(username, user, rawCode) {
  if (!isUserTwoFactorEnabled(user)) return { ok: false, reason: "not_enabled" };
  const cleaned = String(rawCode || "").trim();
  if (!cleaned) return { ok: false, reason: "missing_code" };

  // 1. Try 6-digit TOTP first
  const digitsOnly = cleaned.replace(/\s+/g, "");
  if (/^\d{6}$/.test(digitsOnly)) {
    const secret = decryptSecret(user.twoFactor.secretEnc);
    if (!secret) return { ok: false, reason: "secret_decrypt_failed" };
    const tv = await verifyUserTotpWithReplay(username, secret, digitsOnly);
    if (tv.ok) return { ok: true, method: "totp", backupCodeUsed: false };
    return { ok: false, reason: tv.reason };
  }

  // 2. Try single-use backup code (8 alphanumeric chars, optional dash/space)
  const bc = consumeBackupCodeInPlace(user, cleaned);
  if (bc.ok) {
    return { ok: true, method: "backup_code", backupCodeUsed: true, backupCodesRemaining: bc.remaining };
  }
  return { ok: false, reason: "invalid_code" };
}

function hashChallengeToken(token) {
  return crypto.createHash("sha256").update("lfi-2fa-chal:" + String(token || ""), "utf8").digest("hex");
}

async function createLoginChallenge(username, loginId) {
  if (!kvConfig() || !username) return null;
  const token = crypto.randomBytes(24).toString("base64url");
  const hash = hashChallengeToken(token);
  const rec = {
    username,
    loginId: String(loginId || username).toLowerCase().trim(),
    createdAt: new Date().toISOString(),
  };
  await kv(["SET", "lfi:2fa_chal:" + hash, JSON.stringify(rec), "EX", LOGIN_CHALLENGE_TTL_SEC]);
  return token;
}

async function getLoginChallenge(token) {
  const s = String(token || "").trim();
  if (!s || s.length < 16 || !kvConfig()) return null;
  const raw = await kv(["GET", "lfi:2fa_chal:" + hashChallengeToken(s)]);
  return safeParseJson(raw, null);
}

async function deleteLoginChallenge(token) {
  const s = String(token || "").trim();
  if (!s || !kvConfig()) return;
  await kv(["DEL", "lfi:2fa_chal:" + hashChallengeToken(s)]);
}

module.exports = {
  BACKUP_CODE_COUNT,
  PENDING_2FA_TTL_SEC,
  LOGIN_CHALLENGE_TTL_SEC,
  generateBase32Secret,
  encryptSecret,
  decryptSecret,
  generateBackupCodes,
  buildOtpauthUri,
  isUserTwoFactorEnabled,
  countRemainingBackupCodes,
  savePendingTwoFactorSecret,
  getPendingTwoFactorSecret,
  deletePendingTwoFactorSecret,
  verifyUserTotpWithReplay,
  consumeBackupCodeInPlace,
  verifyUserSecondFactor,
  createLoginChallenge,
  getLoginChallenge,
  deleteLoginChallenge,
  generateTotp,
};
