// Server-side email & newsletter helper for LookForIt.xyz (Syeds Enterprises).
// Provider: Resend (free plan: 3,000 emails/mo, zero npm deps — REST API only).
// NEVER hardcode API keys or sender secrets.
// Required Vercel env vars:
//   RESEND_API_KEY
//   EMAIL_FROM   (e.g. "LookForIt <hello@lookforit.xyz>")
const crypto = require("crypto");
const { kv, kvConfig, safeParseJson } = require("./_lib");

function emailConfig() {
  const apiKey = String(process.env.RESEND_API_KEY || "").trim();
  const from = String(process.env.EMAIL_FROM || "").trim();
  if (!apiKey || !from) return null;
  return { apiKey, from };
}

function emailApiBase() {
  // Test override is strictly ignored in production / Vercel!
  if (process.env.VERCEL !== "1" && process.env.NODE_ENV !== "production" && process.env.EMAIL_API_BASE) {
    return String(process.env.EMAIL_API_BASE).replace(/\/$/, "");
  }
  return "https://api.resend.com";
}

function emailHash(email) {
  return crypto.createHash("sha256").update(String(email || "").trim().toLowerCase()).digest("hex").slice(0, 24);
}

function publicBaseUrl(req) {
  const host = String((req && req.headers && req.headers.host) || "").toLowerCase();
  if (process.env.VERCEL !== "1" && process.env.NODE_ENV !== "production") {
    if (/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return "http://" + host;
  }
  return "https://lookforit.xyz";
}

function escHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function currentIsoWeekId() {
  const d = new Date();
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return utc.getUTCFullYear() + "-W" + String(weekNo).padStart(2, "0");
}

async function sendEmail(cfg, { to, subject, html, text, unsubscribeUrl, timeoutMs }) {
  if (!cfg) return { ok: false, error: "Email provider not configured." };
  const cleanSubject = String(subject || "").replace(/[\r\n]+/g, " ").trim().slice(0, 180);
  const payload = {
    from: cfg.from,
    to: [to],
    subject: cleanSubject,
    html: String(html || ""),
    text: String(text || ""),
  };
  if (unsubscribeUrl) {
    payload.headers = {
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    };
  }
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;
  const controller = hasTimeout ? new AbortController() : null;
  const timer = hasTimeout ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const r = await fetch(emailApiBase() + "/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + cfg.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, error: "Email provider rejected request." };
    return { ok: true, id: String((data && data.id) || "") };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ---------------- Redis Newsletter Storage ---------------- */
async function getSubscriberByHash(eh) {
  if (!kvConfig() || !eh) return null;
  return safeParseJson(await kv(["GET", "lfi:nl:sub:" + eh]), null);
}

async function saveSubscriber(eh, rec) {
  if (!kvConfig() || !eh) return false;
  await kv(["SET", "lfi:nl:sub:" + eh, JSON.stringify(rec)]);
  if (rec.status === "confirmed") {
    await kv(["SADD", "lfi:nl:confirmed", eh]);
    await kv(["SREM", "lfi:nl:pending", eh]);
    await kv(["SREM", "lfi:nl:unsubscribed", eh]);
  } else if (rec.status === "unsubscribed") {
    await kv(["SADD", "lfi:nl:unsubscribed", eh]);
    await kv(["SREM", "lfi:nl:confirmed", eh]);
    await kv(["SREM", "lfi:nl:pending", eh]);
  } else {
    await kv(["SADD", "lfi:nl:pending", eh]);
    await kv(["SREM", "lfi:nl:confirmed", eh]);
    await kv(["SREM", "lfi:nl:unsubscribed", eh]);
  }
  return true;
}

async function isUnsubscribed(eh) {
  if (!kvConfig() || !eh) return false;
  const [unsub, supp] = await Promise.all([
    kv(["SISMEMBER", "lfi:nl:unsubscribed", eh]),
    kv(["SISMEMBER", "lfi:nl:suppressed", eh]),
  ]);
  return Number(unsub) === 1 || Number(supp) === 1;
}

async function isSuppressed(eh) {
  if (!kvConfig() || !eh) return false;
  return Number(await kv(["SISMEMBER", "lfi:nl:suppressed", eh])) === 1;
}

async function suppressEmail(eh, info) {
  if (!kvConfig() || !eh) return false;
  const meta = {
    reason: String((info && info.reason) || "bounce_or_complaint").slice(0, 64),
    eventType: String((info && info.eventType) || "").slice(0, 64),
    at: String((info && info.at) || new Date().toISOString()),
  };
  await kv(["SADD", "lfi:nl:suppressed", eh]);
  await kv(["SADD", "lfi:nl:unsubscribed", eh]);
  await kv(["SREM", "lfi:nl:confirmed", eh]);
  await kv(["SREM", "lfi:nl:pending", eh]);
  await kv(["SET", "lfi:nl:suppressed_info:" + eh, JSON.stringify(meta)]);
  const rec = await getSubscriberByHash(eh);
  if (rec) {
    rec.status = "suppressed";
    rec.suppressedAt = meta.at;
    rec.suppressedReason = meta.reason;
    rec.unsubscribedAt = rec.unsubscribedAt || meta.at;
    await kv(["SET", "lfi:nl:sub:" + eh, JSON.stringify(rec)]);
  }
  const slugs = (await kv(["SMEMBERS", "lfi:nl:reminder_slugs"])) || [];
  for (const slug of slugs) {
    const remKey = "lfi:nl:reminder:" + slug + ":" + eh;
    const rem = safeParseJson(await kv(["GET", remKey]), null);
    if (rem && !rem.unsubscribed) {
      rem.unsubscribed = true;
      rem.suppressed = true;
      await kv(["SET", remKey, JSON.stringify(rem)]);
    }
  }
  return true;
}

function verifyResendWebhookSignature(rawBody, headers, secret) {
  if (!secret || typeof rawBody !== "string") return { ok: false, reason: "missing_secret_or_body" };
  const h = headers || {};
  const svixId = String(h["svix-id"] || "").trim();
  const svixTs = String(h["svix-timestamp"] || "").trim();
  const svixSig = String(h["svix-signature"] || "").trim();
  if (!svixId || !svixTs || !svixSig) return { ok: false, reason: "missing_headers" };
  if (!/^\d+$/.test(svixTs)) return { ok: false, reason: "invalid_timestamp" };
  const tsNum = Number(svixTs);
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 300) return { ok: false, reason: "timestamp_out_of_tolerance" };

  const cleanSecret = String(secret).trim().replace(/^whsec_/, "");
  let keyBytes;
  try {
    keyBytes = Buffer.from(cleanSecret, "base64");
  } catch (e) {
    return { ok: false, reason: "invalid_secret" };
  }
  if (!keyBytes.length) return { ok: false, reason: "empty_secret" };

  const signedContent = `${svixId}.${svixTs}.${rawBody}`;
  const expected = crypto.createHmac("sha256", keyBytes).update(signedContent, "utf8").digest("base64");
  const expectedBuf = Buffer.from(expected, "utf8");

  const candidates = svixSig.split(/\s+/).filter(Boolean);
  for (const part of candidates) {
    const idx = part.indexOf(",");
    if (idx === -1) continue;
    const version = part.slice(0, idx);
    const sigVal = part.slice(idx + 1);
    if (version !== "v1" || !sigVal) continue;
    const candBuf = Buffer.from(sigVal, "utf8");
    if (candBuf.length === expectedBuf.length && crypto.timingSafeEqual(candBuf, expectedBuf)) {
      return { ok: true, id: svixId };
    }
  }
  return { ok: false, reason: "signature_mismatch" };
}

async function listNewsletterStats() {
  if (!kvConfig()) {
    return {
      emailConfigured: Boolean(emailConfig()),
      confirmedCount: 0,
      pendingCount: 0,
      unsubscribedCount: 0,
      suppressedCount: 0,
      reminderCount: 0,
      reminderSlugs: [],
      recentDigests: [],
    };
  }
  const [confirmedCount, pendingCount, unsubscribedCount, suppressedCount, slugs, digestRaws] = await Promise.all([
    kv(["SCARD", "lfi:nl:confirmed"]),
    kv(["SCARD", "lfi:nl:pending"]),
    kv(["SCARD", "lfi:nl:unsubscribed"]),
    kv(["SCARD", "lfi:nl:suppressed"]),
    kv(["SMEMBERS", "lfi:nl:reminder_slugs"]),
    kv(["LRANGE", "lfi:nl:digests", 0, 14]),
  ]);

  const slugList = Array.isArray(slugs) ? slugs : [];
  let reminderCount = 0;
  const reminderSlugs = [];
  for (const slug of slugList) {
    const cnt = Number((await kv(["SCARD", "lfi:launch_notify:" + slug])) || 0);
    const sentCnt = Number((await kv(["SCARD", "lfi:launch_notify_sent_set:" + slug])) || 0);
    if (cnt > 0) {
      reminderCount += cnt;
      reminderSlugs.push({ slug, count: cnt, sentCount: sentCnt });
    }
  }
  reminderSlugs.sort((a, b) => b.count - a.count);

  const recentDigests = (Array.isArray(digestRaws) ? digestRaws : [])
    .map((r) => safeParseJson(r, null))
    .filter(Boolean);

  return {
    emailConfigured: Boolean(emailConfig()),
    confirmedCount: Number(confirmedCount || 0),
    pendingCount: Number(pendingCount || 0),
    unsubscribedCount: Number(unsubscribedCount || 0),
    suppressedCount: Number(suppressedCount || 0),
    reminderCount,
    reminderSlugs,
    recentDigests,
  };
}

function postalAddress() {
  return String(process.env.EMAIL_POSTAL_ADDRESS || "").trim().slice(0, 300);
}

function renderEmailWrap(title, bodyInner, unsubscribeUrl, footerNote) {
  const addr = postalAddress();
  const noteText = footerNote || "You received this email because you opted in on LookForIt.xyz (Syeds Enterprises, Hyderabad, India).";
  return `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:24px;background:#f6f4f0;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#161614;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e0d8;border-radius:14px;padding:26px;">
    <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#c2410c;">LookForIt.xyz &middot; Syeds Enterprises</p>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#161614;">${escHtml(title)}</h1>
    ${bodyInner}
    <hr style="border:0;border-top:1px solid #e5e0d8;margin:22px 0 14px;" />
    <p style="margin:0;font-size:12px;color:#6b6a66;line-height:1.5;">
      ${escHtml(noteText)}<br />
      ${addr ? `${escHtml(addr)}<br />` : ""}
      ${unsubscribeUrl ? `<a href="${escHtml(unsubscribeUrl)}" style="color:#c2410c;font-weight:600;">One-click unsubscribe</a> &middot; ` : ""}
      <a href="https://lookforit.xyz/privacy-policy/" style="color:#6b6a66;">Privacy Policy</a>
    </p>
  </div>
</body></html>`;
}

async function sendVerificationEmail(req, opts) {
  const cfg = emailConfig();
  if (!cfg) return { ok: false, configured: false, error: "Email provider not configured." };
  const to = String((opts && opts.to) || "").trim().toLowerCase();
  const name = String((opts && opts.name) || "Maker").trim().slice(0, 60);
  const token = String((opts && opts.token) || "");
  const purpose = (opts && opts.purpose) === "email_change" ? "email_change" : "signup";
  if (!to || !token) return { ok: false, configured: true, error: "Missing recipient or token." };

  const base = publicBaseUrl(req);
  const verifyUrl = `${base}/verify/?token=${encodeURIComponent(token)}`;
  const isChange = purpose === "email_change";
  const subject = isChange
    ? "Confirm your new email address — LookForIt.xyz"
    : "Verify your LookForIt.xyz maker account";
  const title = isChange ? "Confirm your new email" : "Verify your email address";
  const lead = isChange
    ? `Hi ${escHtml(name)}, you requested to change the email address on your LookForIt.xyz maker account to this address. Confirm below to complete the switch — your previous email stays active until verified.`
    : `Hi ${escHtml(name)}, thanks for joining LookForIt.xyz. Please verify your email address to unlock tool submissions, community posts, comments, upvotes, and upgrades.`;

  const bodyHtml =
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#2c2b28;">${lead}</p>` +
    `<p style="margin:20px 0;"><a href="${escHtml(verifyUrl)}" style="display:inline-block;background:#c2410c;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px;font-size:15px;">${isChange ? "Confirm new email" : "Verify email address"}</a></p>` +
    `<p style="margin:0 0 10px;font-size:13px;line-height:1.55;color:#57534e;">This single-use link expires in <strong>24 hours</strong>. If you did not request this, you can safely ignore this email.</p>` +
    `<p style="margin:0;font-size:12px;line-height:1.5;color:#78716c;word-break:break-all;">Or open this link in your browser:<br />${escHtml(verifyUrl)}</p>`;

  const text =
    `${title}\n\n` +
    (isChange
      ? `Hi ${name}, confirm your new email address for LookForIt.xyz (your previous email stays active until verified):`
      : `Hi ${name}, verify your LookForIt.xyz maker account email to unlock submissions, posts, comments, upvotes, and upgrades:`) +
    `\n\n${verifyUrl}\n\nThis single-use link expires in 24 hours. If you did not request this, ignore this email.\n\nSyeds Enterprises · LookForIt.xyz`;

  const res = await sendEmail(cfg, {
    to,
    subject,
    html: renderEmailWrap(title, bodyHtml),
    text,
  });
  return Object.assign({ configured: true }, res);
}

async function sendTwoFactorResetEmail(req, opts) {
  const cfg = emailConfig();
  if (!cfg) return { ok: false, configured: false, error: "Email provider not configured." };
  const to = String((opts && opts.to) || "").trim().toLowerCase();
  const name = String((opts && opts.name) || "Maker").trim().slice(0, 60);
  if (!to) return { ok: false, configured: true, error: "Missing recipient." };

  const base = publicBaseUrl(req);
  const settingsUrl = `${base}/dashboard/#settings`;
  const subject = "Your two-factor authentication (2FA) was reset — LookForIt.xyz";
  const title = "Two-factor authentication reset";
  const atUtc = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";

  const bodyHtml =
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#2c2b28;">Hi ${escHtml(name)}, an administrator reset authenticator 2FA and invalidated your old backup codes on your LookForIt.xyz account at <strong>${escHtml(atUtc)}</strong>.</p>` +
    `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#44403c;">If you requested this recovery (for example, after losing access to your phone), you can sign in with your email and password and re-enable authenticator 2FA anytime in Settings.</p>` +
    `<p style="margin:20px 0;"><a href="${escHtml(settingsUrl)}" style="display:inline-block;background:#c2410c;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px;font-size:15px;">Open Security Settings</a></p>` +
    `<p style="margin:0;font-size:13px;line-height:1.55;color:#78716c;">If you did <strong>not</strong> request this reset, change your password immediately and contact <a href="mailto:founder@syedsenterprises.org" style="color:#c2410c;">founder@syedsenterprises.org</a>.</p>`;

  const text =
    `${title}\n\n` +
    `Hi ${name}, an administrator reset authenticator 2FA and invalidated your old backup codes on your LookForIt.xyz account at ${atUtc}.\n\n` +
    `If you requested this recovery, sign in and re-enable 2FA here:\n${settingsUrl}\n\n` +
    `If you did NOT request this reset, change your password immediately and email founder@syedsenterprises.org.\n\nSyeds Enterprises · LookForIt.xyz`;

  const res = await sendEmail(cfg, {
    to,
    subject,
    html: renderEmailWrap(title, bodyHtml),
    text,
  });
  return Object.assign({ configured: true }, res);
}

const REVIEW_ALERT_EMAIL = "review@lookforit.xyz";

function safeAlertLine(val, maxLen) {
  return String(val === undefined || val === null ? "" : val)
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, maxLen || 240);
}

function renderAlertRows(rows) {
  const html =
    `<table role="presentation" style="width:100%;border-collapse:collapse;margin:14px 0 18px;font-size:14px;line-height:1.5;">` +
    rows
      .map(
        ([label, value]) =>
          `<tr>` +
          `<td style="padding:7px 10px 7px 0;color:#6b6a66;font-weight:600;vertical-align:top;width:140px;border-bottom:1px solid #f0ece4;">${escHtml(label)}</td>` +
          `<td style="padding:7px 0;color:#161614;word-break:break-word;border-bottom:1px solid #f0ece4;">${escHtml(value || "—")}</td>` +
          `</tr>`
      )
      .join("") +
    `</table>`;
  const text = rows.map(([label, value]) => `${label}: ${value || "—"}`).join("\n");
  return { html, text };
}

/**
 * Send an internal founder review alert via Resend to review@lookforit.xyz.
 * Never includes secrets or the secret admin path, and never throws so
 * caller flows (submit, payment, post) always complete cleanly.
 */
async function sendReviewAlert(type, details) {
  try {
    const cfg = emailConfig();
    if (!cfg) {
      console.warn("[review-alert] Email provider not configured; skipped alert:", type);
      return { ok: false, configured: false, skipped: true };
    }
    const d = details && typeof details === "object" ? details : {};
    const atUtc = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
    const reminder =
      "Reminder: sign in to your LookForIt admin panel (password + authenticator 2FA) to review and approve this item. No admin URL is included in this email for security.";

    let subject;
    let title;
    let lead;
    let rows;

    if (type === "submission") {
      const name = safeAlertLine(d.name, 80) || "Untitled tool";
      subject = `[Review] New tool submission: ${name}`;
      title = "New tool submission awaiting review";
      lead = "A new tool was submitted to the LookForIt launch queue.";
      rows = [
        ["Product", name],
        ["Reference", safeAlertLine(d.ref, 32)],
        ["URL", safeAlertLine(d.url, 300)],
        ["Launch date", safeAlertLine(d.launchDate, 32) || "Not scheduled"],
        ["Submitter email", safeAlertLine(d.email, 160)],
        ["Account", d.username ? "@" + safeAlertLine(d.username, 60) : "Guest submission"],
        ["Category", safeAlertLine(d.category, 60)],
        ["Listing path", safeAlertLine(d.pathLabel || d.path, 120)],
        ["Status", safeAlertLine(d.status, 80)],
        ["Submitted at", atUtc],
      ];
    } else if (type === "payment") {
      const toolName = safeAlertLine(d.toolName, 80) || "Tool upgrade";
      const amountStr = d.amount
        ? `$${safeAlertLine(d.amount, 20)} ${safeAlertLine(d.currency || "USD", 10)}`
        : "—";
      subject = `[Review] New payment received: ${toolName} (${amountStr})`;
      title = "New payment received";
      lead = "A PayPal upgrade payment was captured and verified server-side.";
      rows = [
        ["Product", toolName],
        ["Reference", safeAlertLine(d.ref, 32)],
        ["URL", safeAlertLine(d.url, 300)],
        ["Launch date", safeAlertLine(d.launchDate, 32) || "Not scheduled"],
        ["Plan", safeAlertLine(d.planLabel || d.plan, 120)],
        ["Amount", amountStr],
        ["Receipt", safeAlertLine(d.receiptNo, 40)],
        ["Submitter email", safeAlertLine(d.email, 160)],
        ["Account", d.username ? "@" + safeAlertLine(d.username, 60) : "—"],
        ["Mode", safeAlertLine(d.mode, 20)],
        ["Captured at", atUtc],
      ];
    } else if (type === "post") {
      const postTitle = safeAlertLine(d.title, 140) || "Untitled post";
      subject = `[Review] New community post: ${postTitle}`;
      title = "New community post awaiting review";
      lead = "A maker submitted a community post for moderation.";
      rows = [
        ["Title", postTitle],
        ["Post ID", safeAlertLine(d.id, 40)],
        ["Attached URL", safeAlertLine(d.url, 300) || "None"],
        ["Author", d.username ? `${safeAlertLine(d.authorName, 60)} (@${safeAlertLine(d.username, 60)})` : safeAlertLine(d.authorName, 60)],
        ["Author email", safeAlertLine(d.email, 160)],
        ["Status", safeAlertLine(d.status, 40) || "pending"],
        ["Excerpt", safeAlertLine(d.excerpt, 300)],
        ["Submitted at", atUtc],
      ];
    } else {
      console.error("[review-alert] Unknown alert type:", type);
      return { ok: false, configured: true, error: "Unknown alert type." };
    }

    const rendered = renderAlertRows(rows);
    const bodyHtml =
      `<p style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#2c2b28;">${escHtml(lead)}</p>` +
      rendered.html +
      `<p style="margin:14px 0 0;padding:12px 14px;background:#faf7f2;border:1px solid #e5e0d8;border-radius:10px;font-size:13px;line-height:1.5;color:#44403c;">${escHtml(reminder)}</p>`;
    const text = `${title}\n\n${lead}\n\n${rendered.text}\n\n${reminder}\n\nSyeds Enterprises · LookForIt.xyz`;

    const res = await sendEmail(cfg, {
      to: REVIEW_ALERT_EMAIL,
      subject,
      html: renderEmailWrap(
        title,
        bodyHtml,
        "",
        "Internal review alert for LookForIt.xyz (Syeds Enterprises, Hyderabad, India)."
      ),
      text,
      timeoutMs: 5000,
    });
    if (!res.ok) {
      console.error("[review-alert] Email provider rejected alert:", type, res.status || res.error || "unknown");
    }
    return Object.assign({ configured: true }, res);
  } catch (err) {
    console.error("[review-alert] Failed to send alert:", type, err && err.message ? err.message : String(err));
    return { ok: false, error: "Alert send failed." };
  }
}

module.exports = {
  REVIEW_ALERT_EMAIL,
  emailConfig,
  emailHash,
  publicBaseUrl,
  escHtml,
  currentIsoWeekId,
  postalAddress,
  sendEmail,
  sendVerificationEmail,
  sendTwoFactorResetEmail,
  sendReviewAlert,
  getSubscriberByHash,
  saveSubscriber,
  isUnsubscribed,
  isSuppressed,
  suppressEmail,
  verifyResendWebhookSignature,
  listNewsletterStats,
  renderEmailWrap,
};
