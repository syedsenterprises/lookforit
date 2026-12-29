const { json } = require("../_lib");

function makeRouter(routes) {
  return async (req, res) => {
    const u = new URL(req.url, "http://x");
    const route = String((req.query && req.query.route) || u.searchParams.get("route") || "").toLowerCase().trim();
    const action = String((req.query && req.query.action) || u.searchParams.get("action") || "").toLowerCase().trim();
    const handler = routes[route] || routes[action];
    if (!handler) {
      return json(res, 404, { error: "API route not found." });
    }
    return handler(req, res);
  };
}

module.exports = { makeRouter };
