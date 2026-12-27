const { saveSubmission, kvConfig, json, readJson } = require("./_lib");
module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
  const reqFields = ["name","url","tagline","description","category","pricing","email","path","ref"];
  for (const f of reqFields) if (!b[f] || String(b[f]).length > 2000) return json(res, 400, { error: "Missing or invalid: " + f });
  if (!/^https?:\/\//.test(b.url)) return json(res, 400, { error: "URL must start with http(s)://" });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email)) return json(res, 400, { error: "Invalid email" });
  if (!/^LFI-[A-Z0-9]{6}$/.test(b.ref)) return json(res, 400, { error: "Invalid reference" });
  const s = { ref:b.ref, name:b.name, url:b.url, tagline:b.tagline, description:b.description,
    category:b.category, pricing:b.pricing, email:b.email, logo:b.logo||"", path:b.path,
    slug:b.slug||"", username:String(b.username||"").toLowerCase().slice(0,24), status:b.status||"Waitlist — review pending",
    launchDate:b.launchDate||"", submittedAt:b.submittedAt||new Date().toISOString() };
  let stored = false;
  try { stored = await saveSubmission(s); } catch (e) { stored = false; }
  return json(res, 200, { ok:true, ref:s.ref, stored, storageConfigured: !!kvConfig(),
    note: stored ? "Saved to server queue." : "Server storage not configured; email confirmation completes submission." });
};
