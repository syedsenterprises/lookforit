#!/usr/bin/env node
/**
 * LookForIt Upstash Redis Restore Script (Zero dependencies)
 * Restores a backup created by scripts/backup-redis.js.
 *
 * Usage:
 *   UPSTASH_REDIS_REST_URL=... UPSTASH_REDIS_REST_TOKEN=... node scripts/restore-redis.js <backup.json> [--dry-run]
 */
const fs = require("fs");

const URL_BASE = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").replace(/\/$/, "");
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
const file = process.argv[2];
const dryRun = process.argv.includes("--dry-run");

if (!file || !fs.existsSync(file)) {
  console.error("Usage: node scripts/restore-redis.js <backup.json> [--dry-run]");
  process.exit(1);
}
if (!dryRun && (!URL_BASE || !TOKEN)) {
  console.error("Missing UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN in environment.");
  process.exit(1);
}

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
  const snap = JSON.parse(fs.readFileSync(file, "utf8"));
  const entries = Object.entries(snap.records || {});
  console.log(`${dryRun ? "[DRY RUN] " : ""}Restoring ${entries.length} keys from snapshot (${snap.exportedAt})...`);
  if (dryRun) {
    console.log("Sample keys:", entries.slice(0, 10).map(([k, v]) => `${k} (${v.type})`).join(", "));
    return;
  }
  for (const [k, rec] of entries) {
    if (!k.startsWith("lfi:")) continue; // safety guard: only restore LookForIt namespace
    if (rec.type === "string") {
      await kv(["SET", k, String(rec.value)]);
    } else if (rec.type === "list" && Array.isArray(rec.value)) {
      await kv(["DEL", k]);
      if (rec.value.length) await kv(["RPUSH", k, ...rec.value.map(String)]);
    } else if (rec.type === "set" && Array.isArray(rec.value)) {
      await kv(["DEL", k]);
      if (rec.value.length) await kv(["SADD", k, ...rec.value.map(String)]);
    }
  }
  console.log(`Restore complete: ${entries.length} keys processed.`);
})().catch((err) => {
  console.error("Restore failed:", err.message);
  process.exit(1);
});
