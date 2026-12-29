const {
  saveSubmission, kvConfig, sessionUser, securityGuard, isBotHoneypot,
  safeUrl, pushNotification, json, readJson
} = require("../_lib");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "submit-ip", max: 12, windowSec: 3600 });
  if (!guard.ok) return;
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });

  let b;
  try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
  if (isBotHoneypot(b)) return json(res, 400, { error: "Request blocked." });

  const reqFields = ["name", "url", "tagline", "description", "category", "pricing", "email", "path", "ref"];
  for (const f of reqFields) {
    if (!b[f] || String(b[f]).trim().length > 2000) {
      return json(res, 400, { error: "Missing or invalid: " + f });
    }
  }
  const cleanUrl = safeUrl(b.url, 300);
  const cleanEmail = String(b.email).trim().toLowerCase();
  const cleanRef = String(b.ref).trim().toUpperCase();
  if (!cleanUrl) return json(res, 400, { error: "URL must be a valid http(s) address." });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) return json(res, 400, { error: "Invalid email address." });
  if (!/^LFI-[A-Z0-9]{6}$/.test(cleanRef)) return json(res, 400, { error: "Invalid reference code." });

  try {
    const authedUser = await sessionUser(req);
    const safeLogo = safeUrl(b.logo, 300);
    const allowedPaths = {
      badge: "Free (badge — Monday queue)",
      nobadge: "$19 one-time (no badge)",
      "badge-fast": "+$29 fast-track (badge)",
      "nobadge-fast": "$48 ($19 + $29 fast-track)",
      featured: "$49/month Featured (Sponsored)",
      verified: "$9/month Verified listing add-on",
    };
    const pathKey = allowedPaths[b.path] ? b.path : "badge";

    const s = {
      ref: cleanRef,
      name: String(b.name).trim().slice(0, 80),
      url: cleanUrl,
      tagline: String(b.tagline).trim().slice(0, 140),
      description: String(b.description).trim().slice(0, 1500),
      category: String(b.category).trim().slice(0, 60),
      pricing: String(b.pricing).trim().slice(0, 40),
      email: cleanEmail,
      logo: safeLogo,
      path: pathKey,
      pathLabel: allowedPaths[pathKey],
      slug: String(b.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 80),
      username: authedUser || "",
      status: pathKey.indexOf("badge") === 0 ? "Whitelisted — verification pending" : "Waitlist — review pending",
      launchDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.launchDate || "")) ? String(b.launchDate) : "",
      submittedAt: new Date().toISOString(),
    };

    const stored = await saveSubmission(s);
    if (stored && s.username) {
      await pushNotification(s.username, {
        title: "Submission received: " + s.name,
        body: "Ref " + s.ref + " — " + s.status + (s.launchDate ? " (Est. launch: " + s.launchDate + ")" : ""),
        type: "submission",
        link: "/dashboard/#tools",
      });
    }

    return json(res, 200, {
      ok: true,
      ref: s.ref,
      stored,
      linkedToAccount: Boolean(stored && s.username),
      storageConfigured: Boolean(kvConfig()),
      note: stored
        ? "Saved directly to the Upstash Redis launch queue."
        : "Database not configured yet. Email fallback available.",
    });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
