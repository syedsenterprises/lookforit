const crypto = require("crypto");
const {
  kv, kvConfig, sessionUser, requireVerifiedUser, founderMapForUsernames,
  listSubmissions, securityGuard, rateLimit,
  isBotHoneypot, hasDisallowedMedia, saveQuestion, listToolQuestions,
  getQuestion, pushNotification, safeParseJson, json, readJson
} = require("../_lib");
const { resolveBadgesForUsers } = require("../_badges");

module.exports = async (req, res) => {
  const url = new URL(req.url, "http://x");
  const action = String(url.searchParams.get("action") || "").toLowerCase();
  const guard = await securityGuard(req, res, { rateKey: "qa-ip", max: 60, windowSec: 60 });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Q&A API is not configured on this server." });

  try {
    const viewer = await sessionUser(req);

    if (req.method === "GET") {
      const slug = String(url.searchParams.get("slug") || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
      if (!slug) return json(res, 400, { error: "Valid product slug required." });
      const all = (await listSubmissions(200)) || [];
      const product = all.find((s) => s.slug === slug);
      if (!product) return json(res, 404, { error: "Product not found." });

      const isMaker = Boolean(viewer && product.username && product.username === viewer);
      const raw = await listToolQuestions(slug, 100);
      const uNames = [];
      if (product.username) uNames.push(product.username);
      for (const q of raw) {
        if (!q) continue;
        if (q.askedBy) uNames.push(q.askedBy);
        if (q.answeredBy) uNames.push(q.answeredBy);
      }
      const [fMap, bMap] = await Promise.all([
        founderMapForUsernames(uNames),
        resolveBadgesForUsers(uNames),
      ]);

      const visible = [];
      for (const q of raw) {
        if (!q) continue;
        const isAsker = Boolean(viewer && q.askedBy === viewer);
        if (q.status === "approved") {
          const item = {
            id: q.id,
            slug: q.slug,
            question: q.question,
            askedBy: q.askedBy,
            askedByName: q.askedByName || q.askedBy,
            askedByIsFounder: Boolean(fMap[q.askedBy]),
            askedByBadges: bMap[q.askedBy] || [],
            status: q.status,
            createdAt: q.createdAt,
            approvedAt: q.approvedAt || null,
            // Only show approved answers publicly; makers can see their own pending/rejected answer status
            answer: q.answerStatus === "approved" ? q.answer : (isMaker ? (q.answer || "") : ""),
            answerStatus: q.answerStatus === "approved" ? "approved" : (isMaker ? (q.answerStatus || "unanswered") : "unanswered"),
            answeredBy: q.answerStatus === "approved" ? q.answeredBy : (isMaker ? (q.answeredBy || "") : ""),
            answeredByIsFounder: Boolean(q.answeredBy && fMap[q.answeredBy]),
            answeredByBadges: q.answeredBy ? (bMap[q.answeredBy] || []) : [],
            answeredAt: q.answerStatus === "approved" ? q.answeredAt : (isMaker ? (q.answeredAt || null) : null),
            answerModerationNote: isMaker ? (q.answerModerationNote || "") : "",
          };
          visible.push(item);
        } else if (isAsker) {
          visible.push({
            id: q.id,
            slug: q.slug,
            question: q.question,
            askedBy: q.askedBy,
            askedByName: q.askedByName || q.askedBy,
            askedByIsFounder: Boolean(fMap[q.askedBy]),
            askedByBadges: bMap[q.askedBy] || [],
            status: q.status,
            moderationNote: q.moderationNote || "",
            createdAt: q.createdAt,
            answer: "",
            answerStatus: "unanswered",
          });
        }
      }
      return json(res, 200, {
        slug,
        makerUsername: product.username || "",
        makerIsFounder: Boolean(product.username && fMap[product.username]),
        makerBadges: product.username ? (bMap[product.username] || []) : [],
        isMaker,
        questions: visible,
      });
    }

    if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
    const auth = await requireVerifiedUser(req, res);
    if (!auth.ok) return;

    let b;
    try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }
    if (isBotHoneypot(b)) return json(res, 400, { error: "Request blocked." });

    const reqAction = action || String(b.action || "").toLowerCase();

    if (reqAction === "ask") {
      if (!auth.isFounder && !(await rateLimit("qa-ask:" + viewer, 10, 3600))) {
        return json(res, 429, { error: "Too many questions submitted. Please try again later." });
      }
      const slug = String(b.slug || url.searchParams.get("slug") || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
      if (!slug) return json(res, 400, { error: "Valid product slug required." });
      const all = (await listSubmissions(200)) || [];
      const product = all.find((s) => s.slug === slug);
      if (!product) return json(res, 404, { error: "Product not found." });

      const text = String(b.question || b.text || "").trim();
      if (text.length < 8 || text.length > 2000) {
        return json(res, 400, { error: "Question must be between 8 and 2,000 characters." });
      }
      if (hasDisallowedMedia(text)) {
        return json(res, 400, { error: "Questions support text and code only — no images, videos, or HTML embeds." });
      }

      const user = auth.user;
      const q = {
        id: "q_" + crypto.randomBytes(6).toString("hex"),
        slug,
        toolName: product.name || slug,
        makerUsername: product.username || "",
        askedBy: viewer,
        askedByName: (user && user.name) || viewer,
        question: text,
        status: "pending", // Always moderated before going public
        moderationNote: "",
        createdAt: new Date().toISOString(),
        approvedAt: null,
        answer: "",
        answerStatus: "unanswered",
        answeredBy: "",
        answeredAt: null,
        answerModerationNote: "",
      };
      await saveQuestion(q);
      return json(res, 201, {
        ok: true,
        question: q,
        message: "Question submitted for moderation. It will appear publicly once approved by an admin.",
      });
    }

    if (reqAction === "answer") {
      if (!auth.isFounder && !(await rateLimit("qa-answer:" + viewer, 20, 3600))) {
        return json(res, 429, { error: "Too many answers submitted. Please try again later." });
      }
      const id = String(b.id || "").trim();
      const q = await getQuestion(id);
      if (!q) return json(res, 404, { error: "Question not found." });
      if (q.status !== "approved") {
        return json(res, 400, { error: "This question must be approved by moderation before it can be answered." });
      }
      const all = (await listSubmissions(200)) || [];
      const product = all.find((s) => s.slug === q.slug);
      if (!product || !product.username || product.username !== viewer) {
        return json(res, 403, { error: "Only the tool's maker can answer questions on this listing." });
      }

      const answer = String(b.answer || b.text || "").trim();
      if (answer.length < 4 || answer.length > 4000) {
        return json(res, 400, { error: "Answer must be between 4 and 4,000 characters." });
      }
      if (hasDisallowedMedia(answer)) {
        return json(res, 400, { error: "Answers support text and code only — no images, videos, or HTML embeds." });
      }

      q.answer = answer;
      q.answeredBy = viewer;
      q.answerStatus = "pending"; // Same strict moderation as community posts!
      q.answerModerationNote = "";
      q.answeredAt = new Date().toISOString();
      await saveQuestion(q);
      return json(res, 200, {
        ok: true,
        question: q,
        message: "Answer submitted for moderation. It will appear publicly once approved by an admin.",
      });
    }

    return json(res, 400, { error: "Unknown Q&A action." });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
