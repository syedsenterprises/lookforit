#!/usr/bin/env node
/**
 * LookForIt Upstash Redis Backup Script (Zero dependencies)
 * Exports all `lfi:*` keys (excluding ephemeral `lfi:rl:*` / `lfi:fail:*` / `lfi:lock:*`)
 * to a local JSON file with 0600 permissions.
 *
 * Usage:
 *   UPSTASH_REDIS_REST_URL=... UPSTASH_REDIS_REST_TOKEN=... node scripts/backup-redis.js [output.json]
 *
 * NEVER commit generated backup JSON files to git.
 */
const fs = require("fs");
const path = require("path");

const URL_BASE = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").replace(/\/$/, "");
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";

if (!URL_BASE || !TOKEN) {
  console.error("Missing UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN in environment.");
  process.exit(1);
}

const outPath = process.argv[2] || `lookforit-redis-backup-${new Date().toISOString().slice(0, 10)}.json`;

async function kv(cmd) {
  const r = await fetch(URL_BASE, {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`Redis REST HTTP ${r.status}`);
  const d = await r.json();
  if (d.error) throw new Error(d.error);
  return d.result;
}

(async () => {
  const keys = [];
  let cursor = "0";
  do {
    const [nextCursor, batch] = await kv(["SCAN", cursor, "MATCH", "lfi:*", "COUNT", "200"]);
    cursor = String(nextCursor);
    for (const k of batch || []) {
      if (/^lfi:(rl|fail|lock|sess):/.test(k)) continue; // skip ephemeral counters & active session tokens
      keys.push(k);
    }
  } while (cursor !== "0");

  const records = {};
  for (const k of keys.sort()) {
    const type = await kv(["TYPE", k]);
    if (type === "string") records[k] = { type, value: await kv(["GET", k]) };
    else if (type === "list") records[k] = { type, value: await kv(["LRANGE", k, 0, -1]) };
    else if (type === "set") records[k] = { type, value: await kv(["SMEMBERS", k]) };
  }

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({
    exportedAt: new Date().toISOString(),
    keyCount: Object.keys(records).length,
    records,
  }, null, 2), { mode: 0o600 });

  console.log(`Backed up ${Object.keys(records).length} keys to ${outPath} (mode 0600). Store encrypted & never commit.`);
})().catch((err) => {
  console.error("Backup failed:", err.message);
  process.exit(1);
});
