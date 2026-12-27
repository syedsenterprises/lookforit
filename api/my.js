const { kvConfig, sessionUser, listSubmissions, json } = require("./_lib");
module.exports = async (req, res) => {
  if (!kvConfig()) return json(res, 503, { error: "Dashboard not configured yet (KV env vars missing)." });
  const u = await sessionUser(req);
  if (!u) return json(res, 401, { error: "Sign in first." });
  const all = (await listSubmissions(200)) || [];
  const mine = all.filter(s => s.username === u);
  const queue = all.filter(s => /whitelist|waitlist/i.test(s.status || "")).sort((a, b) => (a.launchDate || "").localeCompare(b.launchDate || ""));
  mine.forEach(s => { const i = queue.findIndex(q => q.ref === s.ref); s.queuePosition = i >= 0 ? i + 1 : null; });
  return json(res, 200, { username: u, submissions: mine });
};
