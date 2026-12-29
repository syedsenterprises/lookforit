const crypto = require("crypto");
const {
  kv, kvConfig, CONSENT_VERSION, securityGuard, isBotHoneypot,
  safeParseJson, json, readJson, readRawBody
} = require("./_lib");
const {
  emailConfig, emailHash, publicBaseUrl, escHtml, sendEmail,
  getSubscriberByHash, saveSubscriber, isSuppressed, suppressEmail,
  verifyResendWebhookSignature, renderEmailWrap
} = require("./_email");

function htmlPage(res, code, heading, message, extraHtml) {
  res.statusCode = code;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${escHtml(heading)} — LookForIt</title>
<link rel="stylesheet" href="/assets/css/style.css?v=13" />
</head>
<body>
<main class="page-wrap" style="max-width:620px;margin:4rem auto;padding:0 1.25rem;">
  <div class="dash-card">
    <p class="eyebrow">LookForIt &middot; Syeds Enterprises</p>
    <h1 style="margin:0.25rem 0 0.7rem;">${escHtml(heading)}</h1>
    <p style="margin:0 0 1rem;color:var(--ink-2);line-height:1.6;">${escHtml(message)}</p>
    ${extraHtml || ""}
    <p style="margin:1.1rem 0 0;"><a class="button primary" href="/">Back to LookForIt &rarr;</a> <a class="button ghost" href="/queue/">Launch queue</a></p>
  </div>
</main>
</body>
</html>`);
}

function wantsJson(req) {
  const accept = String((req.headers && req.headers.accept) || "");
  return accept.includes("application/json");
}

function isValidEmail(email) {
  return email.length <= 180 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
}

module.exports = async (req, res) => {
  const u = new URL(req.url, "http://x");
  const action = String(u.searchParams.get("action") || "").toLowerCase().trim();
  const isGetTokenAction = req.method === "GET" && (action === "confirm" || action === "unsubscribe");
  const isOneClickPostUnsub = req.method === "POST" && action === "unsubscribe";
  const isWebhook = req.method === "POST" && action === "webhook";

  const guard = await securityGuard(req, res, {
    rateKey: isWebhook ? "nl-wh-ip" : (isGetTokenAction ? "nl-tok-ip" : "nl-ip"),
    max: isWebhook ? 300 : (action === "notify" ? 20 : 15),
    windowSec: 3600,
    csrf: !isGetTokenAction && !isOneClickPostUnsub && !isWebhook,
  });
  if (!guard.ok) return;

  if (!kvConfig()) {
    if (isGetTokenAction && !wantsJson(req)) {
      return htmlPage(res, 503, "Newsletter unavailable", "Database is not configured on this server yet.");
    }
    return json(res, 503, { error: "Newsletter database is not configured yet." });
  }

  const mailCfg = emailConfig();

  try {
    // 0. Resend bounce & complaint webhook (Svix HMAC-SHA256 verified, idempotent)
    if (isWebhook) {
      const secret = String(process.env.RESEND_WEBHOOK_SECRET || "").trim();
      if (!secret) {
        return json(res, 503, { error: "Resend webhook secret is not configured on this server." });
      }
      let rawBody;
      try { rawBody = await readRawBody(req, 128 * 1024); }
      catch (e) { return json(res, 413, { error: "Webhook payload too large." }); }

      const sig = verifyResendWebhookSignature(rawBody, req.headers || {}, secret);
      if (!sig.ok) {
        return json(res, 401, { error: "Invalid webhook signature.", reason: sig.reason });
      }

      const evt = safeParseJson(rawBody, null);
      if (!evt || typeof evt !== "object") {
        return json(res, 400, { error: "Invalid webhook JSON." });
      }

      const claimed = await kv(["SET", "lfi:nl:webhook_evt:" + sig.id, "1", "EX", 60 * 60 * 24 * 30, "NX"]);
      if (!claimed) {
        return json(res, 200, { ok: true, duplicate: true });
      }

      const eventType = String(evt.type || "").toLowerCase().trim();
      if (eventType !== "email.bounced" && eventType !== "email.complained") {
        return json(res, 200, { ok: true, ignored: true, type: eventType });
      }

      const data = evt.data && typeof evt.data === "object" ? evt.data : {};
      // Soft/transient bounces are not permanently suppressed; hard/permanent bounces & complaints are.
      if (eventType === "email.bounced") {
        const bounceType = String((data.bounce && data.bounce.type) || "").toLowerCase();
        if (bounceType === "transient" || bounceType === "soft") {
          return json(res, 200, { ok: true, suppressed: 0, reason: "transient_bounce" });
        }
      }

      const rawTo = Array.isArray(data.to) ? data.to : (data.to ? [data.to] : []);
      const recipients = rawTo
        .map((x) => String(x || "").trim().toLowerCase())
        .filter((e) => isValidEmail(e));
      if (!recipients.length) {
        return json(res, 200, { ok: true, suppressed: 0, reason: "no_recipients" });
      }

      const reason = eventType === "email.complained" ? "complaint" : "hard_bounce";
      const at = String(evt.created_at || new Date().toISOString());
      for (const addr of recipients) {
        const rHash = emailHash(addr);
        await suppressEmail(rHash, { reason, eventType, at });
      }
      return json(res, 200, { ok: true, type: eventType, suppressed: recipients.length });
    }

    // 1. Double opt-in confirmation link
    if (req.method === "GET" && action === "confirm") {
      const token = String(u.searchParams.get("token") || "").replace(/[^a-f0-9]/gi, "");
      if (token.length < 24) {
        return wantsJson(req)
          ? json(res, 400, { error: "Invalid confirmation token." })
          : htmlPage(res, 400, "Invalid link", "This confirmation link is invalid or incomplete.");
      }
      const eh = await kv(["GET", "lfi:nl:tok_confirm:" + token]);
      if (!eh) {
        return wantsJson(req)
          ? json(res, 404, { error: "Confirmation link expired or already used." })
          : htmlPage(res, 404, "Link expired or already used", "Please subscribe again if you still want the weekly digest.");
      }
      const rec = await getSubscriberByHash(eh);
      if (!rec) {
        return wantsJson(req)
          ? json(res, 404, { error: "Subscriber not found." })
          : htmlPage(res, 404, "Subscription not found", "We could not find a matching subscription.");
      }
      rec.status = "confirmed";
      rec.confirmedAt = new Date().toISOString();
      await saveSubscriber(eh, rec);
      await kv(["DEL", "lfi:nl:tok_confirm:" + token]);
      const unsubUrl = publicBaseUrl(req) + "/api/newsletter/?action=unsubscribe&token=" + encodeURIComponent(rec.unsubToken);
      return wantsJson(req)
        ? json(res, 200, { ok: true, status: "confirmed" })
        : htmlPage(res, 200, "Subscription confirmed", "You are confirmed for the weekly LookForIt digest — best new AI tools and this week's launches. No spam, unsubscribe anytime.", `<p class="form-note"><a href="${escHtml(unsubUrl)}">Unsubscribe anytime</a></p>`);
    }

    // 2. Instant one-click unsubscribe (GET link + RFC 8058 POST one-click)
    if ((req.method === "GET" || req.method === "POST") && action === "unsubscribe") {
      const token = String(u.searchParams.get("token") || "").replace(/[^a-f0-9]/gi, "");
      if (token.length < 24) {
        return wantsJson(req) || req.method === "POST"
          ? json(res, 400, { error: "Invalid unsubscribe token." })
          : htmlPage(res, 400, "Invalid unsubscribe link", "This unsubscribe link is invalid.");
      }
      const eh = await kv(["GET", "lfi:nl:tok_unsub:" + token]);
      if (!eh) {
        return wantsJson(req) || req.method === "POST"
          ? json(res, 404, { error: "Unsubscribe link not found." })
          : htmlPage(res, 404, "Link not found", "You may already be unsubscribed or removed.");
      }
      const rec = await getSubscriberByHash(eh);
      if (rec) {
        rec.status = "unsubscribed";
        rec.unsubscribedAt = new Date().toISOString();
        await saveSubscriber(eh, rec);
      } else {
        await kv(["SADD", "lfi:nl:unsubscribed", eh]);
        await kv(["SREM", "lfi:nl:confirmed", eh]);
      }
      // Also disable any future launch reminder emails for this subscriber
      const slugs = (await kv(["SMEMBERS", "lfi:nl:reminder_slugs"])) || [];
      for (const slug of slugs) {
        const remKey = "lfi:nl:reminder:" + slug + ":" + eh;
        const rem = safeParseJson(await kv(["GET", remKey]), null);
        if (rem && rem.unsubToken === token) {
          rem.unsubscribed = true;
          await kv(["SET", remKey, JSON.stringify(rem)]);
        }
      }
      return wantsJson(req) || req.method === "POST"
        ? json(res, 200, { ok: true, status: "unsubscribed" })
        : htmlPage(res, 200, "Unsubscribed", "You have been immediately unsubscribed from LookForIt emails. You will not receive further weekly digests or launch reminders.");
    }

    if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });

    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
    if (isBotHoneypot(b)) return json(res, 400, { error: "Request blocked." });

    const email = String(b.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) return json(res, 400, { error: "Please enter a valid email address." });
    if (b.consent !== true) {
      return json(res, 400, { error: "Please tick the consent box (DPDP Act, 2023) to continue." });
    }

    const eh = emailHash(email);
    if (await isSuppressed(eh)) {
      return json(res, 400, { error: "This email address cannot receive messages because it previously bounced or reported spam." });
    }

    // 3. Weekly digest double opt-in signup
    if (action === "subscribe") {
      const existing = await getSubscriberByHash(eh);
      if (existing && existing.status === "confirmed") {
        return json(res, 200, {
          ok: true,
          status: "confirmed",
          already: true,
          message: "You are already confirmed for the weekly LookForIt digest.",
        });
      }

      const confirmToken = crypto.randomBytes(24).toString("hex");
      const unsubToken = (existing && existing.unsubToken) || crypto.randomBytes(24).toString("hex");
      const now = new Date().toISOString();
      const rec = {
        email,
        status: mailCfg ? "pending_confirmation" : "pending_config",
        consentAt: now,
        consentVersion: CONSENT_VERSION,
        source: String(b.source || "homepage").slice(0, 40),
        confirmToken,
        unsubToken,
        createdAt: (existing && existing.createdAt) || now,
        confirmedAt: null,
        unsubscribedAt: null,
      };
      await saveSubscriber(eh, rec);
      await kv(["SET", "lfi:nl:tok_confirm:" + confirmToken, eh, "EX", 60 * 60 * 48]);
      await kv(["SET", "lfi:nl:tok_unsub:" + unsubToken, eh]);

      if (!mailCfg) {
        return json(res, 200, {
          ok: true,
          status: "pending_config",
          emailConfigured: false,
          message: "Saved! Email sending is not configured on this server yet, so your confirmation email will be sent once the provider is connected.",
        });
      }

      const base = publicBaseUrl(req);
      const confirmUrl = base + "/api/newsletter/?action=confirm&token=" + encodeURIComponent(confirmToken);
      const unsubUrl = base + "/api/newsletter/?action=unsubscribe&token=" + encodeURIComponent(unsubToken);
      const sent = await sendEmail(mailCfg, {
        to: email,
        subject: "Confirm your LookForIt weekly digest subscription",
        unsubscribeUrl: unsubUrl,
        text: "Please confirm your subscription to the weekly LookForIt AI tools & launches digest:\n\n" + confirmUrl + "\n\nIf you did not request this, simply ignore this email or unsubscribe:\n" + unsubUrl,
        html: renderEmailWrap(
          "Confirm your subscription",
          `<p style="line-height:1.6;">Thanks for subscribing to the weekly LookForIt digest — best new AI tools and this week's launches, with zero spam.</p>
          <p style="margin:18px 0;"><a href="${escHtml(confirmUrl)}" style="display:inline-block;background:#c2410c;color:#ffffff;text-decoration:none;font-weight:700;padding:11px 22px;border-radius:999px;">Confirm subscription &rarr;</a></p>
          <p style="font-size:13px;color:#6b6a66;">This link expires in 48 hours. If you did not sign up, ignore this email.</p>`,
          unsubUrl
        ),
      });

      if (!sent.ok) {
        return json(res, 200, {
          ok: true,
          status: "pending_confirmation",
          emailSent: false,
          message: "Saved, but the confirmation email could not be sent right now. Please try again later.",
        });
      }

      return json(res, 200, {
        ok: true,
        status: "pending_confirmation",
        emailSent: true,
        message: "Check your inbox to confirm your subscription (double opt-in).",
      });
    }

    // 4. "Notify me" on upcoming launch (one email on launch day, nothing more!)
    if (action === "notify") {
      const slug = String(b.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 80);
      const toolName = String(b.toolName || slug).trim().slice(0, 80);
      const launchDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.launchDate || "")) ? String(b.launchDate) : "";
      if (!slug) return json(res, 400, { error: "Valid launch slug required." });

      const remKey = "lfi:nl:reminder:" + slug + ":" + eh;
      const existing = safeParseJson(await kv(["GET", remKey]), null);
      if (existing && !existing.unsubscribed) {
        return json(res, 200, {
          ok: true,
          already: true,
          message: "You are already on the launch-day reminder list for " + toolName + ".",
        });
      }

      const sub = await getSubscriberByHash(eh);
      const unsubToken = (sub && sub.unsubToken) || crypto.randomBytes(24).toString("hex");
      const reminder = {
        email,
        slug,
        toolName,
        launchDate,
        consentAt: new Date().toISOString(),
        consentVersion: CONSENT_VERSION,
        unsubToken,
        unsubscribed: false,
        sent: false,
        sentAt: null,
      };
      await kv(["SET", remKey, JSON.stringify(reminder)]);
      await kv(["SADD", "lfi:launch_notify:" + slug, eh]);
      await kv(["SADD", "lfi:nl:reminder_slugs", slug]);
      await kv(["SET", "lfi:nl:tok_unsub:" + unsubToken, eh]);

      if (!mailCfg) {
        return json(res, 200, {
          ok: true,
          emailConfigured: false,
          message: "Reminder saved for " + toolName + "! Launch-day email will send once the email provider is configured.",
        });
      }

      return json(res, 200, {
        ok: true,
        emailConfigured: true,
        message: "You will get one email when " + toolName + " launches" + (launchDate ? " (" + launchDate + ")" : "") + " — nothing more.",
      });
    }

    return json(res, 400, { error: "Unknown newsletter action." });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
