const { getSubmission, kvConfig, json } = require("./_lib");
module.exports = async (req, res) => {
  const ref = String((req.query && req.query.ref) || new URL(req.url, "http://x").searchParams.get("ref") || "").toUpperCase();
  if (!/^LFI-[A-Z0-9]{6}$/.test(ref)) return json(res, 400, { error: "Invalid reference" });
  if (!kvConfig()) return json(res, 200, { found:false, storageConfigured:false });
  try {
    const s = await getSubmission(ref);
    if (!s) return json(res, 200, { found:false, storageConfigured:true });
    const { email, description, ...pub } = s;
    return json(res, 200, { found:true, submission:pub });
  } catch (e) { return json(res, 200, { found:false, storageConfigured:true }); }
};
