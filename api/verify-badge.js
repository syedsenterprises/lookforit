const { safeFetchText, json, readJson } = require("./_lib");
module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  let b; try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON" }); }
  if (!b.url) return json(res, 400, { error: "url required" });
  try {
    const html = await safeFetchText(b.url);
    const slug = String(b.slug || "").replace(/[^a-z0-9-]/gi, "");
    const verified = /lookforit\.xyz/i.test(html) && (!slug || html.toLowerCase().includes(slug.toLowerCase()) || /badge-(dark|light)\.svg/i.test(html));
    return json(res, 200, { verified, reason: verified ? "badge link found" : "no LookForIt badge link found on homepage" });
  } catch (e) {
    return json(res, 200, { verified:false, reason:"could not fetch site (" + e.message + ") — manual verification pending" });
  }
};
