const crypto = require("crypto");
const {
  kv, kvConfig, securityGuard, isBotUserAgent, todayUtc,
  statKey, json, readJson
} = require("../_lib");

const VALID_METRICS = { view: true, click: true, badge: true };

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "track-ip", max: 120, windowSec: 60, hashRateIp: true });
  if (!guard.ok) return;
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  if (!kvConfig()) return json(res, 200, { ok: true, counted: false, reason: "unconfigured" });

  // Bot filtering: do not count crawlers, scrapers, or empty automated UAs
  const ua = (req.headers && req.headers["user-agent"]) || "";
  if (isBotUserAgent(ua)) {
    return json(res, 200, { ok: true, counted: false, reason: "bot" });
  }

  let b;
  try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }

  const slug = String(b.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 80);
  const metric = String(b.metric || "").toLowerCase().trim();
  if (!slug || !VALID_METRICS[metric]) {
    return json(res, 400, { error: "Invalid slug or metric." });
  }

  try {
    const day = todayUtc();
    // Privacy-safe dedupe: truncated one-way SHA-256 hash only (NO raw IP stored!), 1-hour TTL
    const salt = process.env.ANALYTICS_SALT || "lfi-anon-v1";
    const anonHash = crypto.createHash("sha256").update(salt + ":" + guard.ip + ":" + slug + ":" + metric + ":" + day).digest("hex").slice(0, 16);
    const dedupeKey = "lfi:dedupe:" + metric + ":" + anonHash;
    const isNew = await kv(["SET", dedupeKey, "1", "EX", 3600, "NX"]);
    if (!isNew) {
      return json(res, 200, { ok: true, counted: false, reason: "duplicate" });
    }

    const key = statKey(slug, metric, day);
    const count = Number(await kv(["INCR", key]));
    if (count === 1) await kv(["EXPIRE", key, 60 * 60 * 24 * 45]); // 45-day retention TTL
    return json(res, 200, { ok: true, counted: true, slug, metric, day });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
