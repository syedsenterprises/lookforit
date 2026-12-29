const { safeFetchText, safeUrl, securityGuard, json, readJson } = require("../_lib");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "badge-ip", max: 15, windowSec: 3600 });
  if (!guard.ok) return;
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });

  let b;
  try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
  const target = safeUrl(b.url, 300);
  if (!target) return json(res, 400, { error: "Please provide a valid http(s) URL." });

  try {
    const html = await safeFetchText(target);
    const slug = String(b.slug || "").replace(/[^a-z0-9-]/gi, "");
    const verified = /lookforit\.xyz/i.test(html) && (!slug || html.toLowerCase().includes(slug.toLowerCase()) || /badge-(dark|light)\.svg/i.test(html));
    return json(res, 200, {
      verified,
      reason: verified ? "Badge link found." : "No LookForIt badge link found on homepage.",
    });
  } catch (e) {
    // Do not leak internal fetch/DNS/network exception strings
    return json(res, 200, {
      verified: false,
      reason: "Could not verify site automatically — manual verification pending.",
    });
  }
};
