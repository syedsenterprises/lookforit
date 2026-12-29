const { kvConfig, listSubmissions, securityGuard, json } = require("./_lib");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "board-ip", max: 60, windowSec: 60, csrf: false });
  if (!guard.ok) return;

  const scheduledStatic = [
    {
      ref: "QUEUE-LC",
      slug: "lobbyclip",
      name: "LobbyClip",
      tagline: "Turn two photos into short AI duo videos.",
      category: "Video",
      status: "Whitelisted — badge verified",
      launchDate: "2027-01-04",
      url: "/tools/lobbyclip.html",
      isStatic: true,
    },
    {
      ref: "QUEUE-FG",
      slug: "freeai-go",
      name: "FreeAI Go",
      tagline: "Compare free AI tools with clear quotas and official links.",
      category: "Directory",
      status: "Whitelisted — badge verified",
      launchDate: "2027-01-11",
      url: "/tools/freeai-go.html",
      isStatic: true,
    },
  ];

  const today = new Date().toISOString().slice(0, 10);
  const weekEnd = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const configured = Boolean(kvConfig());
  let dbItems = [];
  if (configured) {
    try {
      dbItems = ((await listSubmissions(200)) || [])
        .filter((s) => /approved|launched|whitelist|waitlist/i.test(s.status || ""))
        .map(({ email, description, ...p }) => p);
    } catch (e) { dbItems = []; }
  }

  const seenSlugs = new Set(dbItems.map((s) => s.slug));
  const combined = dbItems.concat(scheduledStatic.filter((s) => !seenSlugs.has(s.slug)));

  return json(res, 200, {
    configured,
    today: combined.filter((s) => s.launchDate === today),
    thisWeek: combined.filter((s) => s.launchDate > today && s.launchDate <= weekEnd),
    upcoming: combined
      .filter((s) => s.launchDate > weekEnd || !s.launchDate)
      .sort((a, b) => (a.launchDate || "9999").localeCompare(b.launchDate || "9999")),
  });
};
