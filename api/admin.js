const {
  kv, kvConfig, listSubmissions, getSubmission, isSafeEqual, pushNotification, json, readJson
} = require("./_lib");

module.exports = async (req, res) => {
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) {
    return json(res, 503, { error: "Admin not configured: set ADMIN_PASSWORD environment variable on Vercel." });
  }
  const provided = req.headers["x-admin-password"] || "";
  if (!provided || !isSafeEqual(provided, pass)) {
    return json(res, 401, { error: "Wrong admin password." });
  }
  if (!kvConfig()) {
    return json(res, 503, { error: "Storage not configured: add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN on Vercel." });
  }

  if (req.method === "POST") {
    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
    const s = await getSubmission(String(b.ref || "").toUpperCase());
    if (!s) return json(res, 404, { error: "Submission not found." });
    const map = {
      approve: "Approved — queued",
      reject: "Rejected",
      launch: "Launched",
      feature: "Launched — Featured (Sponsored)",
      whitelist: "Whitelisted — badge verified",
    };
    if (!map[b.action]) return json(res, 400, { error: "Unknown action" });
    s.status = map[b.action];
    if (b.launchDate && /^\d{4}-\d{2}-\d{2}$/.test(b.launchDate)) {
      s.launchDate = b.launchDate;
    }
    s.updatedAt = new Date().toISOString();
    await kv(["SET", "lfi:sub:" + s.ref, JSON.stringify(s)]);
    if (s.username) {
      await pushNotification(s.username, {
        title: s.name + " status updated",
        body: "Ref " + s.ref + " is now: " + s.status + (s.launchDate ? " (Launch: " + s.launchDate + ")" : ""),
        type: b.action === "reject" ? "warning" : "success",
        link: "/dashboard/#tools",
      });
    }
    return json(res, 200, { ok: true, ref: s.ref, status: s.status, launchDate: s.launchDate });
  }

  try {
    return json(res, 200, { submissions: await listSubmissions(150) });
  } catch (e) {
    return json(res, 500, { error: "Storage error." });
  }
};
