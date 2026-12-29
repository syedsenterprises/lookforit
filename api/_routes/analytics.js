const {
  kv, kvConfig, sessionUser, listUserSubmissions, securityGuard,
  lastNDaysUtc, statKey, json
} = require("../_lib");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "analytics-ip", max: 60, windowSec: 60, csrf: false });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Analytics are not configured on this server." });

  try {
    const u = await sessionUser(req);
    if (!u) return json(res, 401, { error: "Sign in first." });

    const subs = await listUserSubmissions(u);
    const days = lastNDaysUtc(30);
    const metrics = ["view", "click", "badge", "upvote", "comment"];

    if (!subs.length) {
      return json(res, 200, { username: u, days, tools: [] });
    }

    const toolsOut = [];
    for (const s of subs) {
      const slug = String(s.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
      if (!slug) continue;

      const keys = [];
      for (const m of metrics) {
        for (const d of days) keys.push(statKey(slug, m, d));
      }
      const vals = (await kv(["MGET"].concat(keys))) || [];
      const series = {};
      const totals = {};
      metrics.forEach((m, mi) => {
        const arr = [];
        let sum = 0;
        for (let di = 0; di < days.length; di++) {
          const n = Math.max(0, Number(vals[mi * days.length + di] || 0));
          arr.push(n);
          sum += n;
        }
        series[m] = arr;
        totals[m] = sum;
      });
      const lifetimeUpvotes = Number((await kv(["SCARD", "lfi:up:" + slug])) || 0);
      toolsOut.push({
        ref: s.ref,
        slug,
        name: s.name,
        status: s.status,
        launchDate: s.launchDate || "",
        totals: Object.assign({}, totals, { lifetimeUpvotes }),
        series,
      });
    }

    return json(res, 200, { username: u, days, tools: toolsOut });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
