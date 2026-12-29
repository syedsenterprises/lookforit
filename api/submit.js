const {
  saveSubmission, kvConfig, sessionUser, rateLimit, pushNotification, json, readJson
} = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  let b;
  try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }

  const ip = (req.headers["x-forwarded-for"] || req.socket && req.socket.remoteAddress || "unknown").split(",")[0].trim();
  if (!(await rateLimit("submit:" + ip, 15, 3600))) {
    return json(res, 429, { error: "Too many submissions from this network. Please try again later." });
  }

  const reqFields = ["name", "url", "tagline", "description", "category", "pricing", "email", "path", "ref"];
  for (const f of reqFields) {
    if (!b[f] || String(b[f]).trim().length > 2000) {
      return json(res, 400, { error: "Missing or invalid: " + f });
    }
  }
  const cleanUrl = String(b.url).trim();
  const cleanEmail = String(b.email).trim().toLowerCase();
  const cleanRef = String(b.ref).trim().toUpperCase();
  if (!/^https?:\/\//.test(cleanUrl)) return json(res, 400, { error: "URL must start with http(s)://" });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) return json(res, 400, { error: "Invalid email" });
  if (!/^LFI-[A-Z0-9]{6}$/.test(cleanRef)) return json(res, 400, { error: "Invalid reference" });

  // Authoritative session user prevents spoofing another maker's account
  const authedUser = await sessionUser(req);
  const logoRaw = String(b.logo || "").trim();
  const safeLogo = /^https?:\/\//.test(logoRaw) ? logoRaw.slice(0, 300) : "";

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
    url: cleanUrl.slice(0, 300),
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
    launchDate: String(b.launchDate || "").slice(0, 10),
    submittedAt: new Date().toISOString(),
  };

  let stored = false;
  try { stored = await saveSubmission(s); } catch (e) { stored = false; }
  if (stored && s.username) {
    try {
      await pushNotification(s.username, {
        title: "Submission received: " + s.name,
        body: "Ref " + s.ref + " — " + s.status + (s.launchDate ? " (Est. launch: " + s.launchDate + ")" : ""),
        type: "submission",
        link: "/dashboard/#tools",
      });
    } catch (e) {}
  }

  return json(res, 200, {
    ok: true,
    ref: s.ref,
    stored,
    linkedToAccount: Boolean(stored && s.username),
    storageConfigured: Boolean(kvConfig()),
    note: stored
      ? "Saved directly to the Upstash Redis launch queue."
      : "Database not configured yet (add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN on Vercel). Email fallback available.",
  });
};
