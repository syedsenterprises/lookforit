// Server-side PayPal REST v2 helper & upgrade engine for LookForIt.xyz.
// NEVER hardcode PayPal credentials or real account details.
// Required Vercel env vars:
//   PAYPAL_CLIENT_ID
//   PAYPAL_CLIENT_SECRET
//   PAYPAL_MODE ("sandbox" or "live", defaults to "sandbox")
// Optional:
//   PAYPAL_WEBHOOK_ID (enables verified server-to-server webhook handling)
const crypto = require("crypto");
const { kv, kvConfig, listSubmissions, safeParseJson } = require("./_lib");

const MAX_FEATURED_SLOTS = 5;

const PAYMENT_PLANS = {
  featured: {
    id: "featured",
    label: "Featured Slot (Sponsored)",
    shortLabel: "Featured",
    amount: "49.00",
    currency: "USD",
    billing: "one_time_30d",
    durationDays: 30,
    description: "Featured homepage & queue slot (always labelled Sponsored) — 30-day one-time payment, no auto-renewal.",
  },
  verified: {
    id: "verified",
    label: "Verified Listing Add-on",
    shortLabel: "Verified",
    amount: "9.00",
    currency: "USD",
    billing: "one_time_30d",
    durationDays: 30,
    description: "Verified badge displayed on your tool listing — 30-day one-time payment, no auto-renewal.",
  },
  nobadge: {
    id: "nobadge",
    label: "Standard Launch (no badge)",
    shortLabel: "No-badge Launch",
    amount: "19.00",
    currency: "USD",
    billing: "one_time",
    durationDays: 0,
    description: "One-time listing fee without placing the LookForIt badge on your site.",
  },
  fast: {
    id: "fast",
    label: "Skip the Queue Add-on",
    shortLabel: "Queue Skip",
    amount: "29.00",
    currency: "USD",
    billing: "one_time",
    durationDays: 0,
    description: "Moves your launch date up to within 48 hours after approval & payment.",
  },
};

function paypalConfig() {
  const clientId = String(process.env.PAYPAL_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.PAYPAL_CLIENT_SECRET || "").trim();
  const mode = String(process.env.PAYPAL_MODE || "sandbox").toLowerCase() === "live" ? "live" : "sandbox";
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, mode, webhookId: String(process.env.PAYPAL_WEBHOOK_ID || "").trim() };
}

function paypalApiBase(cfg) {
  // Test override is strictly ignored in production / Vercel!
  if (process.env.VERCEL !== "1" && process.env.NODE_ENV !== "production" && process.env.PAYPAL_API_BASE) {
    return String(process.env.PAYPAL_API_BASE).replace(/\/$/, "");
  }
  return cfg.mode === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

function allowedReturnBase(req) {
  const host = String((req && req.headers && req.headers.host) || "").toLowerCase();
  if (process.env.VERCEL !== "1" && process.env.NODE_ENV !== "production") {
    if (/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return "http://" + host;
  }
  return "https://lookforit.xyz";
}

let cachedToken = { token: "", expiresAt: 0, key: "" };

async function getPaypalAccessToken(cfg) {
  const base = paypalApiBase(cfg);
  const cacheKey = base + ":" + cfg.clientId;
  if (cachedToken.token && cachedToken.key === cacheKey && Date.now() < cachedToken.expiresAt - 30000) {
    return cachedToken.token;
  }
  const auth = Buffer.from(cfg.clientId + ":" + cfg.clientSecret).toString("base64");
  const r = await fetch(base + "/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + auth,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) throw new Error("PayPal authentication failed");
  const data = await r.json();
  if (!data || !data.access_token) throw new Error("PayPal token missing");
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 300) * 1000,
    key: cacheKey,
  };
  return data.access_token;
}

async function createPaypalOrder(cfg, req, { plan, ref, username, toolName }) {
  const token = await getPaypalAccessToken(cfg);
  const base = paypalApiBase(cfg);
  const returnBase = allowedReturnBase(req);
  const customId = ref + ":" + plan.id + ":" + username;
  const body = {
    intent: "CAPTURE",
    purchase_units: [
      {
        reference_id: ref + "-" + plan.id,
        custom_id: customId,
        description: ("LookForIt " + plan.label + " — " + toolName).slice(0, 120),
        amount: {
          currency_code: plan.currency,
          value: plan.amount,
        },
      },
    ],
    application_context: {
      brand_name: "LookForIt by Syeds Enterprises",
      landing_page: "LOGIN",
      user_action: "PAY_NOW",
      return_url: returnBase + "/dashboard/?paypal=return#billing",
      cancel_url: returnBase + "/dashboard/?paypal=cancel#billing",
    },
  };
  const r = await fetch(base + "/v2/checkout/orders", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      "PayPal-Request-Id": "lfi-" + crypto.randomBytes(12).toString("hex"),
    },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data || !data.id) {
    throw new Error("PayPal order creation failed");
  }
  const approveLink = Array.isArray(data.links)
    ? data.links.find((l) => l && l.rel === "approve" && typeof l.href === "string")
    : null;
  let approveUrl = "";
  if (approveLink && approveLink.href) {
    try {
      const u = new URL(approveLink.href);
      const okHost = u.hostname === "www.paypal.com" || u.hostname === "www.sandbox.paypal.com" ||
        (process.env.VERCEL !== "1" && process.env.NODE_ENV !== "production" && (u.hostname === "127.0.0.1" || u.hostname === "localhost"));
      if (okHost) approveUrl = u.toString();
    } catch (e) {}
  }
  return { orderId: String(data.id), status: String(data.status || "CREATED"), approveUrl };
}

async function capturePaypalOrder(cfg, orderId) {
  const token = await getPaypalAccessToken(cfg);
  const base = paypalApiBase(cfg);
  const r = await fetch(base + "/v2/checkout/orders/" + encodeURIComponent(orderId) + "/capture", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      "PayPal-Request-Id": "cap-" + orderId,
    },
    body: "{}",
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function verifyPaypalWebhook(cfg, headers, rawEvent) {
  if (!cfg || !cfg.webhookId) return false;
  const token = await getPaypalAccessToken(cfg);
  const base = paypalApiBase(cfg);
  const body = {
    auth_algo: headers["paypal-auth-algo"] || "",
    cert_url: headers["paypal-cert-url"] || "",
    transmission_id: headers["paypal-transmission-id"] || "",
    transmission_sig: headers["paypal-transmission-sig"] || "",
    transmission_time: headers["paypal-transmission-time"] || "",
    webhook_id: cfg.webhookId,
    webhook_event: rawEvent,
  };
  if (!body.transmission_id || !body.transmission_sig) return false;
  const r = await fetch(base + "/v1/notifications/verify-webhook-signature", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return r.ok && data && data.verification_status === "SUCCESS";
}

/* ---------------- Redis Payment Storage ---------------- */
async function savePayment(rec) {
  if (!kvConfig()) return false;
  await kv(["SET", "lfi:pay:" + rec.orderId, JSON.stringify(rec)]);
  await kv(["LREM", "lfi:payments_all", 0, rec.orderId]);
  await kv(["LPUSH", "lfi:payments_all", rec.orderId]);
  if (rec.username && rec.username !== "erased_user") {
    await kv(["LREM", "lfi:user_payments:" + rec.username, 0, rec.orderId]);
    await kv(["LPUSH", "lfi:user_payments:" + rec.username, rec.orderId]);
  }
  return true;
}

async function getPayment(orderId) {
  if (!kvConfig() || !orderId) return null;
  return safeParseJson(await kv(["GET", "lfi:pay:" + orderId]), null);
}

async function listUserPayments(username) {
  if (!kvConfig() || !username) return [];
  const ids = (await kv(["LRANGE", "lfi:user_payments:" + username, 0, 99])) || [];
  if (!ids.length) return [];
  const raws = (await kv(["MGET"].concat(ids.map((id) => "lfi:pay:" + id)))) || [];
  return raws.map((r) => safeParseJson(r, null)).filter(Boolean);
}

async function listAllPayments(limit) {
  if (!kvConfig()) return [];
  const max = Math.min(Math.max(Number(limit) || 150, 1), 300);
  const ids = (await kv(["LRANGE", "lfi:payments_all", 0, max - 1])) || [];
  if (!ids.length) return [];
  const seen = new Set();
  const uniq = ids.filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const raws = (await kv(["MGET"].concat(uniq.map((id) => "lfi:pay:" + id)))) || [];
  return raws.map((r) => safeParseJson(r, null)).filter(Boolean);
}

/* ---------------- Automatic Upgrade & Revoke / Refund Logic ---------------- */
function addDaysIso(days) {
  return new Date(Date.now() + days * 864e5).toISOString();
}

function fastTrackDateIso() {
  return new Date(Date.now() + 48 * 3600 * 1000).toISOString().slice(0, 10);
}

function applyUpgradeToSubmission(s, planId, orderId) {
  const now = new Date().toISOString();
  const plan = PAYMENT_PLANS[planId];
  if (!plan) return s;

  if (planId === "featured") {
    s.previousStatusBeforeFeatured = s.status || "";
    s.featured = true;
    s.sponsored = true;
    s.featuredUntil = addDaysIso(30);
    s.featuredPaymentId = orderId;
    s.status = /launch/i.test(s.status || "")
      ? "Launched — Featured (Sponsored)"
      : "Approved — Featured (Sponsored)";
  } else if (planId === "verified") {
    s.verified = true;
    s.verifiedUntil = addDaysIso(30);
    s.verifiedPaymentId = orderId;
  } else if (planId === "nobadge") {
    s.previousStatusBeforeNoBadge = s.status || "";
    s.paidNoBadge = true;
    s.nobadgePaymentId = orderId;
    s.path = "nobadge";
    s.pathLabel = "$19 one-time (no badge)";
    if (/waitlist|review pending/i.test(s.status || "")) {
      s.status = "Waitlist — paid (no badge), review pending";
    }
  } else if (planId === "fast") {
    s.previousLaunchDate = s.launchDate || "";
    s.fastTrack = true;
    s.fastTrackPaymentId = orderId;
    s.launchDate = fastTrackDateIso();
    if (!/fast-track/i.test(s.status || "")) {
      s.status = (s.status || "Approved") + " — Fast-track";
    }
  }
  s.updatedAt = now;
  return s;
}

function revokeUpgradeFromSubmission(s, planId, orderId) {
  const now = new Date().toISOString();
  if (planId === "featured" && (!s.featuredPaymentId || s.featuredPaymentId === orderId)) {
    s.featured = false;
    s.sponsored = false;
    s.featuredUntil = null;
    s.featuredPaymentId = null;
    s.status = s.previousStatusBeforeFeatured || (/launched/i.test(s.status || "") ? "Launched" : "Approved — queued");
  } else if (planId === "verified" && (!s.verifiedPaymentId || s.verifiedPaymentId === orderId)) {
    s.verified = false;
    s.verifiedUntil = null;
    s.verifiedPaymentId = null;
  } else if (planId === "nobadge" && (!s.nobadgePaymentId || s.nobadgePaymentId === orderId)) {
    s.paidNoBadge = false;
    s.nobadgePaymentId = null;
    s.status = s.previousStatusBeforeNoBadge || "Waitlist — review pending";
  } else if (planId === "fast" && (!s.fastTrackPaymentId || s.fastTrackPaymentId === orderId)) {
    s.fastTrack = false;
    s.fastTrackPaymentId = null;
    if (s.previousLaunchDate) s.launchDate = s.previousLaunchDate;
    s.status = String(s.status || "").replace(/\s*—\s*Fast-track/i, "") || "Approved — queued";
  }
  s.updatedAt = now;
  return s;
}

function receiptNumber(orderId) {
  const h = crypto.createHash("sha256").update(String(orderId)).digest("hex").slice(0, 8).toUpperCase();
  return "LFI-RCPT-" + h;
}

/* ---------------- Featured Slot Cap (Max 5 Active) & Honest Waitlist ---------------- */
async function listFeaturedWaitlist() {
  if (!kvConfig()) return [];
  const raws = (await kv(["LRANGE", "lfi:featured_waitlist", 0, 199])) || [];
  return raws.map((r) => safeParseJson(r, null)).filter(Boolean);
}

async function addToFeaturedWaitlist(entry) {
  if (!kvConfig() || !entry || !entry.ref) return false;
  const existing = await listFeaturedWaitlist();
  if (existing.some((w) => w && w.ref === entry.ref)) return false;
  await kv(["LPUSH", "lfi:featured_waitlist", JSON.stringify(entry)]);
  await kv(["LTRIM", "lfi:featured_waitlist", 0, 199]);
  return true;
}

async function getFeaturedSlotStatus(excludeRef) {
  const nowIso = new Date().toISOString();
  const [subs, waitlist] = await Promise.all([
    listSubmissions(250),
    listFeaturedWaitlist(),
  ]);
  const active = (subs || []).filter((s) => {
    if (!s || (excludeRef && s.ref === excludeRef)) return false;
    if (/reject/i.test(s.status || "")) return false;
    if (!(s.featured || s.sponsored)) return false;
    if (s.featuredUntil && s.featuredUntil <= nowIso) return false;
    return true;
  });
  const used = active.length;
  const available = Math.max(0, MAX_FEATURED_SLOTS - used);
  return {
    max: MAX_FEATURED_SLOTS,
    used,
    available,
    full: used >= MAX_FEATURED_SLOTS,
    activeRefs: active.map((s) => ({ ref: s.ref, name: s.name, slug: s.slug || "", featuredUntil: s.featuredUntil || null })),
    waitlistCount: waitlist.length,
    waitlist,
  };
}

function isSubmissionApprovedForPayment(s) {
  if (!s) return false;
  const st = String(s.status || "");
  if (/reject|pending|waitlist/i.test(st)) return false;
  return /^(approved|launched|whitelisted — badge verified)\b/i.test(st);
}

async function findOrderIdForPaypalEvent(event) {
  if (!event || typeof event !== "object") return "";
  const r = event.resource || {};
  const candidateCapIds = [];
  const candidateOrderIds = [];

  // PAYMENT.CAPTURE.REVERSED or resource itself is a capture
  if (r.id && /^PAYMENT\.CAPTURE\.REVERSED$/i.test(event.event_type || "")) {
    candidateCapIds.push(String(r.id));
  }
  // PAYMENT.CAPTURE.REFUNDED: resource is a refund object; rel="up" link points to /v2/payments/captures/<id>
  if (Array.isArray(r.links)) {
    for (const l of r.links) {
      if (l && l.rel === "up" && typeof l.href === "string") {
        const m = l.href.match(/\/captures\/([A-Z0-9-]+)/i);
        if (m) candidateCapIds.push(m[1]);
      }
    }
  }
  // Related IDs on capture/refund resources
  if (r.supplementary_data && r.supplementary_data.related_ids) {
    if (r.supplementary_data.related_ids.order_id) {
      candidateOrderIds.push(String(r.supplementary_data.related_ids.order_id));
    }
    if (r.supplementary_data.related_ids.capture_id) {
      candidateCapIds.push(String(r.supplementary_data.related_ids.capture_id));
    }
  }
  // CUSTOMER.DISPUTE.CREATED: disputed_transactions[].seller_transaction_id is the capture ID
  if (Array.isArray(r.disputed_transactions)) {
    for (const tx of r.disputed_transactions) {
      if (tx && tx.seller_transaction_id) candidateCapIds.push(String(tx.seller_transaction_id));
    }
  }
  // Fallback: direct capture ID
  if (r.id && /^PAYMENT\.CAPTURE\.REFUNDED$/i.test(event.event_type || "")) {
    candidateCapIds.push(String(r.id));
  }

  for (const oid of candidateOrderIds) {
    const rec = await getPayment(oid);
    if (rec) return rec.orderId;
  }
  for (const cid of candidateCapIds) {
    const mapped = await kv(["GET", "lfi:pay_cap:" + cid]);
    if (mapped) return String(mapped);
  }
  return "";
}

async function revokePaymentAndUpgrade({ orderId, reason, eventId, ip, appendAudit, pushNotification, getSubmission }) {
  const rec = await getPayment(orderId);
  if (!rec) return { found: false, revoked: false, alreadyRevoked: false };
  if (rec.status === "revoked") {
    return { found: true, revoked: false, alreadyRevoked: true, orderId: rec.orderId };
  }

  const sub = await getSubmission(rec.ref);
  if (sub) {
    revokeUpgradeFromSubmission(sub, rec.plan, rec.orderId);
    await kv(["SET", "lfi:sub:" + sub.ref, JSON.stringify(sub)]);
  }

  rec.status = "revoked";
  rec.revokedAt = new Date().toISOString();
  rec.revokeReason = String(reason || "Revoked via PayPal webhook").slice(0, 240);
  if (eventId) rec.webhookEventId = String(eventId).slice(0, 80);
  await savePayment(rec);

  if (typeof appendAudit === "function") {
    await appendAudit({
      action: "payment_revoked_webhook",
      target: rec.orderId,
      ip: ip || "",
      detail: "@" + rec.username + " | " + rec.ref + " | " + rec.plan + " | " + rec.revokeReason,
    });
  }
  if (typeof pushNotification === "function" && rec.username && rec.username !== "erased_user") {
    await pushNotification(rec.username, {
      title: "Upgrade revoked: " + rec.planLabel,
      body: rec.toolName + " (" + rec.ref + ") — " + rec.revokeReason + " (Receipt " + rec.receiptNo + ").",
      type: "warning",
      link: "/dashboard/#billing",
    });
  }
  return { found: true, revoked: true, alreadyRevoked: false, orderId: rec.orderId, submission: sub || null };
}

module.exports = {
  MAX_FEATURED_SLOTS,
  PAYMENT_PLANS,
  paypalConfig,
  createPaypalOrder,
  capturePaypalOrder,
  verifyPaypalWebhook,
  savePayment,
  getPayment,
  listUserPayments,
  listAllPayments,
  listFeaturedWaitlist,
  addToFeaturedWaitlist,
  getFeaturedSlotStatus,
  applyUpgradeToSubmission,
  revokeUpgradeFromSubmission,
  isSubmissionApprovedForPayment,
  findOrderIdForPaypalEvent,
  revokePaymentAndUpgrade,
  receiptNumber,
};
