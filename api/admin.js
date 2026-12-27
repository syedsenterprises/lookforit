const { kv, kvConfig, listSubmissions, getSubmission, json, readJson } = require("./_lib");
module.exports = async (req, res) => {
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) return json(res, 503, { error: "Admin not configured: set ADMIN_PASSWORD environment variable on Vercel." });
  if ((req.headers["x-admin-password"] || "") !== pass) return json(res, 401, { error: "Wrong password." });
  if (!kvConfig()) return json(res, 503, { error: "Storage not configured: add Upstash Redis (KV) env vars. Submissions currently arrive by email." });
  if (req.method === "POST") {
    let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
    const s = await getSubmission(String(b.ref || ""));
    if (!s) return json(res, 404, { error: "Submission not found." });
    const map = { approve: "Approved — queued", reject: "Rejected", launch: "Launched", feature: "Launched — Featured (Sponsored)", whitelist: "Whitelisted — badge verified" };
    if (!map[b.action]) return json(res, 400, { error: "Unknown action" });
    s.status = map[b.action];
    await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
    return json(res, 200, { ok: true, ref: s.ref, status: s.status });
  }
  try { return json(res, 200, { submissions: await listSubmissions(100) }); }
  catch (e) { return json(res, 500, { error: "Storage error." }); }
};
