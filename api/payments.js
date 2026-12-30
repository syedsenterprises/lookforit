const {
  kv, kvConfig, sessionUser, getUserByUsername, isEmailVerified, isFounder,
  getSubmission, securityGuard, rateLimit,
  appendAudit, pushNotification, json, readJson
} = require("./_lib");
const {
  MAX_FEATURED_SLOTS, PAYMENT_PLANS, paypalConfig, createPaypalOrder, capturePaypalOrder,
  verifyPaypalWebhook, savePayment, getPayment, listUserPayments,
  getFeaturedSlotStatus, addToFeaturedWaitlist,
  applyUpgradeToSubmission, isSubmissionApprovedForPayment,
  findOrderIdForPaypalEvent, revokePaymentAndUpgrade, receiptNumber
} = require("./_payments");
const { sendReviewAlert } = require("./_email");

module.exports = async (req, res) => {
  const url = new URL(req.url, "http://x");
  const action = String(url.searchParams.get("action") || "").toLowerCase();
  const isWebhook = action === "webhook";

  const guard = await securityGuard(req, res, {
    rateKey: isWebhook ? "pay-webhook-ip" : "pay-ip",
    max: isWebhook ? 60 : 40,
    windowSec: 3600,
    csrf: !isWebhook,
  });
  if (!guard.ok) return;

  if (!kvConfig()) {
    return json(res, 503, { error: "Database is not configured on this server." });
  }

  const ppCfg = paypalConfig();

  const REVOKE_WEBHOOK_EVENTS = new Set([
    "PAYMENT.CAPTURE.REFUNDED",
    "PAYMENT.CAPTURE.REVERSED",
    "CUSTOMER.DISPUTE.CREATED",
  ]);

  // PayPal webhook (strictly signature-verified via PayPal API, idempotent)
  if (req.method === "POST" && isWebhook) {
    if (!ppCfg || !ppCfg.webhookId) {
      return json(res, 503, { error: "PayPal webhook verification is not configured." });
    }
    let event;
    try { event = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
    try {
      const valid = await verifyPaypalWebhook(ppCfg, req.headers || {}, event);
      if (!valid) {
        await appendAudit({ action: "webhook_rejected", target: String(event.id || ""), ip: guard.ip, detail: "Invalid signature" });
        return json(res, 401, { error: "Invalid webhook signature." });
      }
      const eventId = String(event.id || "").trim();
      const eventType = String(event.event_type || "").toUpperCase().trim();
      if (eventId) {
        const claimed = await kv(["SET", "lfi:pp_evt:" + eventId, "1", "EX", 60 * 60 * 24 * 30, "NX"]);
        if (!claimed) {
          return json(res, 200, { ok: true, received: true, duplicate: true });
        }
      }

      if (REVOKE_WEBHOOK_EVENTS.has(eventType)) {
        const orderId = await findOrderIdForPaypalEvent(event);
        if (!orderId) {
          await appendAudit({
            action: "webhook_unmatched",
            target: eventId,
            ip: guard.ip,
            detail: eventType + " (no matching order)",
          });
          return json(res, 200, { ok: true, received: true, matched: false, eventType });
        }
        const reasonMap = {
          "PAYMENT.CAPTURE.REFUNDED": "Refunded via PayPal webhook",
          "PAYMENT.CAPTURE.REVERSED": "Payment reversed via PayPal webhook",
          "CUSTOMER.DISPUTE.CREATED": "PayPal dispute opened — upgrade revoked pending resolution",
        };
        const out = await revokePaymentAndUpgrade({
          orderId,
          reason: reasonMap[eventType],
          eventId,
          ip: guard.ip,
          appendAudit,
          pushNotification,
          getSubmission,
        });
        return json(res, 200, {
          ok: true,
          received: true,
          eventType,
          matched: out.found,
          revoked: out.revoked,
          alreadyRevoked: out.alreadyRevoked,
        });
      }

      await appendAudit({
        action: "webhook_verified",
        target: eventId,
        ip: guard.ip,
        detail: eventType,
      });
      return json(res, 200, { ok: true, received: true, eventType });
    } catch (e) {
      return json(res, 500, { error: "Webhook processing failed." });
    }
  }

  try {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });

    // GET: Maker payment history & receipts + live plan catalog + live Featured slot availability
    if (req.method === "GET") {
      const [payments, slots] = await Promise.all([
        listUserPayments(u),
        getFeaturedSlotStatus(),
      ]);
      const myWaitlistRefs = slots.waitlist.filter((w) => w.username === u).map((w) => w.ref);
      return json(res, 200, {
        configured: Boolean(ppCfg),
        mode: ppCfg ? ppCfg.mode : "unconfigured",
        plans: Object.values(PAYMENT_PLANS),
        payments,
        featuredSlots: {
          max: slots.max,
          used: slots.used,
          available: slots.available,
          full: slots.full,
          waitlistCount: slots.waitlistCount,
          myWaitlistRefs,
        },
      });
    }

    if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
    const userObj = await getUserByUsername(u);
    const founderUser = isFounder(userObj);

    // 0. Join Featured Waiting List (when all 5 slots are full — zero charge!)
    if (action === "featured_waitlist") {
      if (userObj && !isEmailVerified(userObj)) {
        return json(res, 403, {
          error: "Verify your email before joining the Featured waiting list.",
          emailVerificationRequired: true,
        });
      }
      if (!founderUser && !(await rateLimit("feat-waitlist:" + u, 15, 3600))) {
        return json(res, 429, { error: "Too many waitlist requests. Please try again later." });
      }
      const ref = String(b.ref || "").toUpperCase().trim();
      if (!/^LFI-[A-Z0-9]{6}$/.test(ref)) return json(res, 400, { error: "Valid tool reference code required." });
      const s = await getSubmission(ref);
      if (!s) return json(res, 404, { error: "Tool submission not found." });
      if (!s.username || s.username !== u) {
        return json(res, 403, { error: "You can only join the waiting list for your own tools." });
      }
      const entry = {
        ref: s.ref,
        slug: s.slug || "",
        toolName: s.name || s.ref,
        username: u,
        joinedAt: new Date().toISOString(),
      };
      const added = await addToFeaturedWaitlist(entry);
      if (added) {
        await appendAudit({
          action: "featured_waitlist_joined",
          target: s.ref,
          ip: guard.ip,
          detail: "@" + u + " | " + (s.name || s.ref),
        });
      }
      const slots = await getFeaturedSlotStatus();
      return json(res, 200, {
        ok: true,
        already: !added,
        message: added
          ? "Added to the Featured waiting list (no payment taken). We will notify you when a slot opens."
          : "This tool is already on the Featured waiting list.",
        featuredSlots: {
          max: slots.max,
          used: slots.used,
          available: slots.available,
          full: slots.full,
          waitlistCount: slots.waitlistCount,
          myWaitlistRefs: slots.waitlist.filter((w) => w.username === u).map((w) => w.ref),
        },
      });
    }

    // 1. Create PayPal order (server-side price ONLY — ignores any client amount!)
    if (action === "create") {
      if (userObj && !isEmailVerified(userObj)) {
        return json(res, 403, {
          error: "Verify your email before purchasing upgrades.",
          emailVerificationRequired: true,
        });
      }
      if (!ppCfg) {
        return json(res, 503, {
          error: "PayPal is not configured yet. Set PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, and PAYPAL_MODE on Vercel.",
        });
      }
      if (!founderUser && !(await rateLimit("pay-create:" + u, 15, 3600))) {
        return json(res, 429, { error: "Too many checkout attempts. Please try again later." });
      }
      const planId = String(b.plan || "").toLowerCase().trim();
      const plan = PAYMENT_PLANS[planId];
      if (!plan) return json(res, 400, { error: "Invalid plan selected." });

      const ref = String(b.ref || "").toUpperCase().trim();
      if (!/^LFI-[A-Z0-9]{6}$/.test(ref)) return json(res, 400, { error: "Valid tool reference code required." });
      const s = await getSubmission(ref);
      if (!s) return json(res, 404, { error: "Tool submission not found." });
      if (!s.username || s.username !== u) {
        return json(res, 403, { error: "You can only purchase upgrades for your own tools." });
      }
      if (!isSubmissionApprovedForPayment(s)) {
        return json(res, 403, {
          error: "This submission is awaiting manual approval. PayPal checkout opens only after approval.",
          awaitingApproval: true,
        });
      }

      // Strictly enforce maximum 5 Featured slots — NEVER take money for a non-existent slot!
      if (plan.id === "featured") {
        const slots = await getFeaturedSlotStatus(s.ref);
        if (slots.full) {
          await appendAudit({
            action: "featured_slot_full_blocked",
            target: s.ref,
            ip: guard.ip,
            detail: "@" + u + " | used=" + slots.used + "/" + MAX_FEATURED_SLOTS,
          });
          return json(res, 409, {
            error: "All " + MAX_FEATURED_SLOTS + " Featured slots are currently full. Join the waiting list instead — no payment was taken.",
            featuredFull: true,
            featuredSlots: {
              max: slots.max,
              used: slots.used,
              available: 0,
              full: true,
              waitlistCount: slots.waitlistCount,
            },
          });
        }
      }

      const order = await createPaypalOrder(ppCfg, req, {
        plan,
        ref: s.ref,
        username: u,
        toolName: s.name,
      });

      const rec = {
        orderId: order.orderId,
        receiptNo: receiptNumber(order.orderId),
        username: u,
        ref: s.ref,
        slug: s.slug || "",
        toolName: s.name,
        plan: plan.id,
        planLabel: plan.label,
        billing: plan.billing,
        amount: plan.amount,
        currency: plan.currency,
        mode: ppCfg.mode,
        status: "created",
        captureId: "",
        createdAt: new Date().toISOString(),
        completedAt: null,
        revokedAt: null,
        revokeReason: "",
      };
      await savePayment(rec);
      await appendAudit({
        action: "payment_created",
        target: rec.orderId,
        ip: guard.ip,
        detail: "@" + u + " | " + s.ref + " | " + plan.id + " ($" + plan.amount + ")",
      });
      return json(res, 200, {
        ok: true,
        orderId: rec.orderId,
        approveUrl: order.approveUrl,
        status: rec.status,
        plan: plan.id,
        amount: plan.amount,
        currency: plan.currency,
      });
    }

    // 2. Capture & strictly verify payment server-side (ZERO client-side trust!)
    if (action === "capture") {
      if (!ppCfg) {
        return json(res, 503, { error: "PayPal is not configured yet on this server." });
      }
      const orderId = String(b.orderId || "").trim();
      if (!/^[A-Z0-9-]{8,40}$/i.test(orderId)) {
        return json(res, 400, { error: "Invalid PayPal order ID." });
      }
      const rec = await getPayment(orderId);
      if (!rec) {
        await appendAudit({ action: "payment_fake_claim", target: orderId, ip: guard.ip, detail: "@" + u + " unknown order" });
        return json(res, 404, { error: "Payment order not found." });
      }
      if (rec.username !== u) {
        await appendAudit({ action: "payment_cross_user", target: orderId, ip: guard.ip, detail: "@" + u + " tried order of @" + rec.username });
        return json(res, 403, { error: "Forbidden payment order." });
      }
      if (rec.status === "completed") {
        return json(res, 409, { error: "This payment has already been captured and applied." });
      }
      if (rec.status === "revoked") {
        return json(res, 409, { error: "This payment was revoked or refunded." });
      }

      // Atomic concurrency lock prevents double-capture race conditions
      const locked = await kv(["SET", "lfi:pay_lock:" + orderId, "1", "EX", 120, "NX"]);
      if (!locked) {
        return json(res, 409, { error: "Payment verification already in progress." });
      }

      try {
        // Re-check Featured slot availability right before capturing money (race-condition guard)
        if (rec.plan === "featured") {
          const slots = await getFeaturedSlotStatus(rec.ref);
          if (slots.full) {
            rec.status = "cancelled";
            rec.cancelledAt = new Date().toISOString();
            await savePayment(rec);
            await appendAudit({
              action: "featured_capture_blocked_full",
              target: orderId,
              ip: guard.ip,
              detail: "@" + u + " | all " + MAX_FEATURED_SLOTS + " slots filled before capture",
            });
            return json(res, 409, {
              error: "All " + MAX_FEATURED_SLOTS + " Featured slots filled up before checkout completed. No money was captured — join the waiting list instead.",
              featuredFull: true,
            });
          }
        }

        const capRes = await capturePaypalOrder(ppCfg, orderId);
        const data = capRes.data || {};
        const unit = Array.isArray(data.purchase_units) ? data.purchase_units[0] : null;
        const capture = unit && unit.payments && Array.isArray(unit.payments.captures)
          ? unit.payments.captures[0]
          : null;

        const expectedCustom = rec.ref + ":" + rec.plan + ":" + rec.username;
        const capAmount = capture && capture.amount ? String(capture.amount.value || "") : "";
        const capCurrency = capture && capture.amount ? String(capture.amount.currency_code || "") : "";
        const capCustom = String((capture && capture.custom_id) || (unit && unit.custom_id) || "");
        const capId = String((capture && capture.id) || "");

        const isVerified =
          capRes.ok &&
          data.status === "COMPLETED" &&
          capture &&
          capture.status === "COMPLETED" &&
          capAmount === rec.amount &&
          capCurrency === rec.currency &&
          capCustom === expectedCustom &&
          Boolean(capId);

        if (!isVerified) {
          rec.status = "failed";
          rec.failedAt = new Date().toISOString();
          await savePayment(rec);
          await appendAudit({
            action: "payment_rejected",
            target: orderId,
            ip: guard.ip,
            detail: "@" + u + " | status=" + String(data.status || "err") + " | amt=" + capAmount + " | cur=" + capCurrency,
          });
          return json(res, 402, {
            error: "Payment could not be verified by PayPal. No upgrade was applied.",
            status: "failed",
          });
        }

        // Capture ID replay protection (prevents reusing a PayPal capture ID)
        const claimed = await kv(["SET", "lfi:pay_cap:" + capId, orderId, "NX"]);
        if (!claimed) {
          await appendAudit({ action: "payment_replay", target: capId, ip: guard.ip, detail: "Duplicate capture on " + orderId });
          return json(res, 409, { error: "Duplicate PayPal capture detected." });
        }

        const sub = await getSubmission(rec.ref);
        if (!sub) {
          return json(res, 404, { error: "Associated submission no longer exists." });
        }

        rec.status = "completed";
        rec.captureId = capId;
        rec.completedAt = new Date().toISOString();
        await savePayment(rec);

        applyUpgradeToSubmission(sub, rec.plan, rec.orderId);
        await kv(["SET", "lfi:sub:" + sub.ref, JSON.stringify(sub)]);

        await appendAudit({
          action: "payment_completed",
          target: rec.orderId,
          ip: guard.ip,
          detail: "@" + u + " | " + rec.ref + " | " + rec.plan + " | $" + rec.amount + " | cap=" + capId,
        });

        await pushNotification(u, {
          title: "Upgrade activated: " + rec.planLabel,
          body: rec.toolName + " (" + rec.ref + ") upgraded. Receipt " + rec.receiptNo + " ($" + rec.amount + " USD).",
          type: "success",
          link: "/dashboard/#billing",
        });

        await sendReviewAlert("payment", {
          toolName: rec.toolName || sub.name,
          ref: rec.ref,
          url: sub.url,
          launchDate: sub.launchDate,
          plan: rec.plan,
          planLabel: rec.planLabel,
          amount: rec.amount,
          currency: rec.currency,
          receiptNo: rec.receiptNo,
          email: (userObj && userObj.email) || sub.email || "",
          username: rec.username,
          mode: rec.mode,
        });

        return json(res, 200, { ok: true, payment: rec, submission: sub });
      } finally {
        await kv(["DEL", "lfi:pay_lock:" + orderId]);
      }
    }

    // 3. Cancel pending checkout (changes NOTHING on the listing!)
    if (action === "cancel") {
      const orderId = String(b.orderId || "").trim();
      const rec = await getPayment(orderId);
      if (!rec || rec.username !== u) return json(res, 404, { error: "Order not found." });
      if (rec.status === "created") {
        rec.status = "cancelled";
        rec.cancelledAt = new Date().toISOString();
        await savePayment(rec);
        await appendAudit({ action: "payment_cancelled", target: orderId, ip: guard.ip, detail: "@" + u + " | " + rec.ref });
      }
      return json(res, 200, { ok: true, status: rec.status });
    }

    return json(res, 400, { error: "Unknown payment action." });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
