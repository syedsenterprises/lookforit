const { kvConfig, listSubmissions, json } = require("./_lib");
module.exports = async (req, res) => {
  if (!kvConfig()) return json(res, 200, { configured: false, today: [], thisWeek: [], upcoming: [] });
  const all = ((await listSubmissions(200)) || []).filter(s => /approved|launched|whitelist/i.test(s.status || ""));
  const today = new Date().toISOString().slice(0, 10);
  const weekEnd = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const pub = s => { const { email, description, ...p } = s; return p; };
  return json(res, 200, { configured: true,
    today: all.filter(s => s.launchDate === today).map(pub),
    thisWeek: all.filter(s => s.launchDate > today && s.launchDate <= weekEnd).map(pub),
    upcoming: all.filter(s => s.launchDate > weekEnd).sort((a, b) => a.launchDate.localeCompare(b.launchDate)).map(pub) });
};
