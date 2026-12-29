const { safeFetchText, safeUrl, securityGuard, json, readJson } = require("../_lib");

const HIDDEN_STYLE_RE = /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$|["'])|font-size\s*:\s*0(?:px|em|rem)?(?:\s*;|\s*$|["'])|left\s*:\s*-\d{3,}px|clip\s*:\s*rect\(\s*0/i;

function isHiddenAttrs(attrs) {
  const a = String(attrs || "");
  if (/\bhidden\b/i.test(a)) return true;
  if (/aria-hidden\s*=\s*["']?true["']?/i.test(a)) return true;
  const sm = a.match(/\bstyle\s*=\s*["']([^"']*)["']/i);
  if (sm && HIDDEN_STYLE_RE.test(sm[1])) return true;
  return false;
}

function hasVisibleBadgeLink(html, slug) {
  let clean = String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, " ");

  // Remove explicitly hidden block/inline elements (best-effort single-pass for common hiding wrappers)
  clean = clean.replace(/<(div|span|p|section|aside|footer)\b([^>]*)>[\s\S]*?<\/\1>/gi, (m, tag, attrs) => {
    return isHiddenAttrs(attrs) ? " " : m;
  });

  const cleanSlug = String(slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(clean)) !== null) {
    const attrs = match[1] || "";
    const inner = match[2] || "";
    if (isHiddenAttrs(attrs)) continue;

    const hrefM = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const hrefRaw = hrefM ? (hrefM[1] || hrefM[2] || hrefM[3] || "") : "";
    let hrefUrl;
    try { hrefUrl = new URL(hrefRaw); } catch (e) { continue; }
    if (!/^https?:$/.test(hrefUrl.protocol)) continue;
    const host = hrefUrl.hostname.toLowerCase();
    if (host !== "lookforit.xyz" && host !== "www.lookforit.xyz") continue;

    const hrefLower = hrefUrl.toString().toLowerCase();
    const slugMatches = cleanSlug && hrefLower.includes(cleanSlug);

    // Check for a visible badge <img> inside the anchor
    let hasVisibleBadgeImg = false;
    const imgRe = /<img\b([^>]*)>/gi;
    let im;
    while ((im = imgRe.exec(inner)) !== null) {
      const iAttrs = im[1] || "";
      if (isHiddenAttrs(iAttrs)) continue;
      if (/https?:\/\/(?:www\.)?lookforit\.xyz\/assets\/badge-(?:dark|light|winner-day|winner-week)\.svg/i.test(iAttrs)) {
        hasVisibleBadgeImg = true;
        break;
      }
    }

    if (hasVisibleBadgeImg || (slugMatches && inner.replace(/<[^>]+>/g, "").trim().length > 0)) {
      return true;
    }
    if (!cleanSlug && inner.replace(/<[^>]+>/g, "").trim().length > 0) {
      return true;
    }
  }
  return false;
}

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
    const verified = hasVisibleBadgeLink(html, b.slug);
    return json(res, 200, {
      verified,
      reason: verified ? "Visible LookForIt badge link found." : "No visible LookForIt badge anchor/image link found on homepage.",
    });
  } catch (e) {
    // Do not leak internal fetch/DNS/network exception strings
    return json(res, 200, {
      verified: false,
      reason: "Could not verify site automatically — manual verification pending.",
    });
  }
};

module.exports.hasVisibleBadgeLink = hasVisibleBadgeLink;
