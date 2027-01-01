// Read-only Model Context Protocol (MCP) server for LookForIt.xyz.
// Transport: Streamable HTTP (JSON-RPC 2.0) — zero external dependencies.
// Endpoint: https://lookforit.xyz/api/mcp/ (docs: https://lookforit.xyz/mcp/)
//
// Read-only only: no submit, write, auth, or account mutation tools.
const crypto = require("crypto");
const {
  kvConfig, listSubmissionsPage, clientIp, isIpBlocked, rateLimit, readRawBody,
} = require("./_lib");
const {
  MAX_FEATURED_SLOTS, PAYMENT_PLANS, getFeaturedSlotStatus,
} = require("./_payments");
const MCP_DATA = require("./_mcp_data.json");

const SERVER_NAME = "lookforit-mcp";
const SERVER_TITLE = "LookForIt Directory MCP";
const SERVER_VERSION = "1.0.0";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const MAX_BODY_BYTES = 32 * 1024;
const MAX_BATCH_SIZE = 10;
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_SEC = 60;
const MEM_RL_MAX_KEYS = 10000;

const SITE_URL = "https://lookforit.xyz";
const MCP_ENDPOINT_URL = SITE_URL + "/api/mcp/";
const MCP_DOCS_URL = SITE_URL + "/mcp/";

// Explicitly exclude protected noindex tools (plus every noindex tool page from the repo).
const PROTECTED_NOINDEX_SLUGS = new Set([
  "lobbyclip",
  "freeai-go",
  "continue",
  "phind",
  "bardeen",
  "remove-bg",
  "tabnine",
  ...(Array.isArray(MCP_DATA.protectedNoindexSlugs) ? MCP_DATA.protectedNoindexSlugs : []),
]);

// Verified indexed tools only (double-filtered against protected noindex slugs).
const INDEXED_TOOLS = (MCP_DATA.tools || []).filter(
  (t) => t && t.slug && !PROTECTED_NOINDEX_SLUGS.has(String(t.slug).toLowerCase())
);
const TOOLS_BY_SLUG = new Map(INDEXED_TOOLS.map((t) => [t.slug.toLowerCase(), t]));
const FREE_UTILITIES = Array.isArray(MCP_DATA.freeUtilities) ? MCP_DATA.freeUtilities : [];
const AVAILABLE_CATEGORIES = Array.isArray(MCP_DATA.categories) ? MCP_DATA.categories : [];

// Known scheduled static Monday badge launches matching api/_routes/board.js & /queue/.
// Public slot occupancy ONLY — no maker emails, no internal refs, no noindex tool URLs.
const STATIC_SCHEDULED_DATES = [
  { launchDate: "2027-01-04", slotType: "badge_launch", category: "Video" },
  { launchDate: "2027-01-11", slotType: "badge_launch", category: "Directory" },
];

// In-memory sliding-window fallback rate limiter (used when Redis is not configured or unavailable).
const memRateBuckets = new Map();

function memRateLimit(key, max, windowSec) {
  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (memRateBuckets.size > MEM_RL_MAX_KEYS) {
    for (const [k, v] of memRateBuckets) {
      if (v.resetAt <= now) memRateBuckets.delete(k);
    }
    if (memRateBuckets.size > MEM_RL_MAX_KEYS) {
      const oldest = memRateBuckets.keys().next().value;
      if (oldest !== undefined) memRateBuckets.delete(oldest);
    }
  }
  const existing = memRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    memRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  existing.count += 1;
  return existing.count <= max;
}

function hashIpForRateLimit(ip) {
  const salt = process.env.ANALYTICS_SALT || "lfi-mcp-v1";
  return crypto.createHash("sha256").update(salt + ":mcp:" + ip).digest("hex").slice(0, 16);
}

async function checkRateLimitAndBlock(ip) {
  const ipHash = hashIpForRateLimit(ip);
  if (kvConfig()) {
    try {
      if (await isIpBlocked(ip)) return { allowed: false, status: 403, message: "Access blocked from this network." };
      const ok = await rateLimit("mcp-ip:" + ipHash, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_SEC);
      if (!ok) return { allowed: false, status: 429, message: "Rate limit exceeded. Maximum 60 requests per minute per IP." };
      return { allowed: true };
    } catch (e) {
      // Fall through to in-memory limiter so Redis blips do not disable rate limiting or crash.
    }
  }
  const memOk = memRateLimit(ipHash, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_SEC);
  if (!memOk) return { allowed: false, status: 429, message: "Rate limit exceeded. Maximum 60 requests per minute per IP." };
  return { allowed: true };
}

/* ---------------- Tool Definitions ---------------- */
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const TOOL_DEFINITIONS = [
  {
    name: "search_tools",
    description:
      "Search LookForIt's 91 manually verified, indexed AI tools by keyword and/or category. Returns name, slug, tagline, category, verified pricing summary (when available), and canonical URL. Excludes unindexed/protected tools.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          maxLength: 100,
          description: "Optional keyword to match against tool name, slug, tagline, description, category, or keywords.",
        },
        category: {
          type: "string",
          maxLength: 60,
          description: "Optional category name filter (case-insensitive substring or exact match, e.g. 'AI Chatbot', 'Coding', 'Video').",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 10,
          description: "Maximum number of results to return (1–50, default 10).",
        },
      },
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: "get_tool",
    description:
      "Get full verified details for a single indexed LookForIt AI tool by slug: description, official website, verified pricing summary, alternatives/compare links (when present), and last verified date.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["slug"],
      properties: {
        slug: {
          type: "string",
          pattern: "^[a-z0-9-]+$",
          minLength: 1,
          maxLength: 80,
          description: "Tool URL slug (e.g. 'chatgpt', 'claude', 'google-notebooklm').",
        },
      },
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: "launch_queue",
    description:
      "View upcoming Monday launch queue dates on LookForIt, whether each free badge slot is open, and the next open free Monday slot date (at least 7 days out). Never exposes maker emails or internal references.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        weeks: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          default: 6,
          description: "Number of upcoming Mondays to return (1–12, default 6).",
        },
      },
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: "pricing",
    description:
      "Get LookForIt's current transparent listing pricing: $0 badge launch, $19 no-badge, +$29 queue skip, $49 Featured (30-day one-time, max 5 slots), $9 Verified (30-day one-time), with no auto-renewals.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: "free_utilities",
    description:
      "List LookForIt's 20 free offline client-side browser utilities with descriptions and canonical URLs. Zero sign-up, nothing sent to any server.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          maxLength: 100,
          description: "Optional keyword filter across utility names and descriptions.",
        },
      },
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
];

/* ---------------- Tool Handlers ---------------- */
function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function makeToolResult(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError: false,
  };
}

function makeToolError(message) {
  return {
    content: [{ type: "text", text: String(message || "Request failed.") }],
    isError: true,
  };
}

function handleSearchTools(args) {
  if (!isPlainObject(args)) return makeToolError("Arguments must be an object.");
  let query = "";
  let category = "";
  let limit = 10;

  if (args.query !== undefined) {
    if (typeof args.query !== "string" || args.query.length > 100) {
      return makeToolError("Invalid 'query': must be a string up to 100 characters.");
    }
    query = args.query.trim().toLowerCase();
  }
  if (args.category !== undefined) {
    if (typeof args.category !== "string" || args.category.length > 60) {
      return makeToolError("Invalid 'category': must be a string up to 60 characters.");
    }
    category = args.category.trim().toLowerCase();
  }
  if (args.limit !== undefined) {
    if (typeof args.limit !== "number" || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 50) {
      return makeToolError("Invalid 'limit': must be an integer between 1 and 50.");
    }
    limit = args.limit;
  }

  const matches = INDEXED_TOOLS.filter((t) => {
    if (category && !String(t.category || "").toLowerCase().includes(category)) return false;
    if (query) {
      const hay = [
        t.name,
        t.slug,
        t.tagline,
        t.description,
        t.category,
        ...(Array.isArray(t.keywords) ? t.keywords : []),
      ].join(" ").toLowerCase();
      const tokens = query.split(/\s+/).filter(Boolean);
      if (!tokens.every((tok) => hay.includes(tok))) return false;
    }
    return true;
  });

  const sliced = matches.slice(0, limit).map((t) => ({
    name: t.name,
    slug: t.slug,
    tagline: t.tagline,
    category: t.category,
    pricing: t.pricingVerified ? t.pricing : "Not verified",
    pricingVerified: Boolean(t.pricingVerified),
    url: t.url,
  }));

  const payload = {
    query: query || null,
    category: category || null,
    totalIndexedTools: INDEXED_TOOLS.length,
    total: matches.length,
    returned: sliced.length,
    tools: sliced,
  };
  if (sliced.length === 0) payload.availableCategories = AVAILABLE_CATEGORIES;
  return makeToolResult(payload);
}

function handleGetTool(args) {
  if (!isPlainObject(args)) return makeToolError("Arguments must be an object.");
  if (typeof args.slug !== "string") {
    return makeToolError("Invalid 'slug': required string matching ^[a-z0-9-]+$.");
  }
  const slug = args.slug.trim().toLowerCase();
  if (!slug || slug.length > 80 || !/^[a-z0-9-]+$/.test(slug)) {
    return makeToolError("Invalid 'slug': must match ^[a-z0-9-]+$ (1–80 characters).");
  }
  if (PROTECTED_NOINDEX_SLUGS.has(slug)) {
    return makeToolError("Tool not found or not indexed.");
  }
  const tool = TOOLS_BY_SLUG.get(slug);
  if (!tool) {
    return makeToolError("Tool not found or not indexed.");
  }
  return makeToolResult({
    name: tool.name,
    slug: tool.slug,
    tagline: tool.tagline,
    description: tool.description,
    category: tool.category,
    categoryUrl: tool.categoryUrl || null,
    officialUrl: tool.officialUrl || null,
    pricing: tool.pricingVerified ? tool.pricing : "Not verified",
    pricingVerified: Boolean(tool.pricingVerified),
    lastVerified: tool.lastVerified || null,
    url: tool.url,
    alternatives: Array.isArray(tool.alternatives) ? tool.alternatives : [],
    compareLinks: Array.isArray(tool.compareLinks) ? tool.compareLinks : [],
  });
}

function toIsoDate(d) {
  return d.toISOString().slice(0, 10);
}

function upcomingMondays(fromDate, count) {
  const start = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), fromDate.getUTCDate()));
  // 0 = Sun, 1 = Mon, ... 6 = Sat. Move to next Monday (or today if today is Monday).
  const day = start.getUTCDay();
  const delta = (8 - day) % 7;
  const first = new Date(start.getTime() + delta * 864e5);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(toIsoDate(new Date(first.getTime() + i * 7 * 864e5)));
  }
  return out;
}

async function handleLaunchQueue(args) {
  if (!isPlainObject(args)) return makeToolError("Arguments must be an object.");
  let weeks = 6;
  if (args.weeks !== undefined) {
    if (typeof args.weeks !== "number" || !Number.isInteger(args.weeks) || args.weeks < 1 || args.weeks > 12) {
      return makeToolError("Invalid 'weeks': must be an integer between 1 and 12.");
    }
    weeks = args.weeks;
  }

  const now = new Date();
  const todayStr = toIsoDate(now);
  const minFreeLeadStr = toIsoDate(new Date(now.getTime() + 7 * 864e5));

  // Track occupied Monday slots (count + safe public metadata only — NEVER email/ref/private fields).
  const occupiedByDate = new Map();
  function addOccupancy(dateStr, entry) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    if (!occupiedByDate.has(dateStr)) occupiedByDate.set(dateStr, []);
    occupiedByDate.get(dateStr).push(entry);
  }

  for (const s of STATIC_SCHEDULED_DATES) {
    addOccupancy(s.launchDate, { slotType: s.slotType, category: s.category });
  }

  let liveDataAvailable = false;
  if (kvConfig()) {
    try {
      const page = await listSubmissionsPage({ offset: 0, limit: 200 });
      liveDataAvailable = true;
      for (const s of (page.items || [])) {
        const status = String((s && s.status) || "");
        if (/reject/i.test(status)) continue;
        if (!/^(approved|launched|whitelisted|scheduled)/i.test(status)) continue;
        const ld = String((s && s.launchDate) || "").slice(0, 10);
        if (!ld || ld < todayStr) continue;
        const slugLower = String((s && s.slug) || "").toLowerCase();
        // Avoid double-counting the static scheduled dates if mirrored in Redis.
        if (STATIC_SCHEDULED_DATES.some((st) => st.launchDate === ld) && (slugLower === "lobbyclip" || slugLower === "freeai-go")) {
          continue;
        }
        // Only expose safe non-PII slot metadata; never include email, ref, or protected noindex links.
        addOccupancy(ld, {
          slotType: s.path === "badge" || /badge/i.test(String(s.pathLabel || status)) ? "badge_launch" : "paid_launch",
          category: s.category ? String(s.category).slice(0, 40) : null,
        });
      }
    } catch (e) {
      liveDataAvailable = false;
    }
  }

  const mondayDates = upcomingMondays(now, Math.max(weeks, 12));
  const slots = mondayDates.slice(0, weeks).map((dateStr) => {
    const items = occupiedByDate.get(dateStr) || [];
    const freeBadgeOpen = items.every((it) => it.slotType !== "badge_launch");
    return {
      date: dateStr,
      dayOfWeek: "Monday",
      freeBadgeSlotOpen: freeBadgeOpen,
      scheduledCount: items.length,
      eligibleForNewSubmission: dateStr >= minFreeLeadStr,
      categories: items.map((it) => it.category).filter(Boolean),
    };
  });

  // Next open free Monday slot at least 7 days from today (per /queue/ cadence rule).
  let nextOpenFreeSlotDate = null;
  for (const dateStr of mondayDates) {
    if (dateStr < minFreeLeadStr) continue;
    const items = occupiedByDate.get(dateStr) || [];
    if (items.every((it) => it.slotType !== "badge_launch")) {
      nextOpenFreeSlotDate = dateStr;
      break;
    }
  }

  return makeToolResult({
    asOfUtcDate: todayStr,
    cadence: "Free badge launches run on Mondays; estimated date is the first open Monday at least 7 days after submission.",
    liveQueueConnected: liveDataAvailable,
    nextOpenFreeSlotDate,
    queueUrl: SITE_URL + "/queue/",
    submitUrl: SITE_URL + "/submit/",
    slots,
  });
}

async function handlePricing() {
  let featuredSlots = {
    max: MAX_FEATURED_SLOTS,
    used: null,
    available: null,
    full: null,
    liveStatusAvailable: false,
  };
  if (kvConfig()) {
    try {
      const live = await getFeaturedSlotStatus();
      featuredSlots = {
        max: live.max,
        used: live.used,
        available: live.available,
        full: live.full,
        liveStatusAvailable: true,
      };
    } catch (e) {}
  }

  return makeToolResult({
    currency: "USD",
    autoRenewal: false,
    billingNote: "All paid upgrades are one-time payments via PayPal after manual review approval. No auto-renewals.",
    refundPolicy: "Rejected paid submissions are refunded in full.",
    maxFeaturedSlots: MAX_FEATURED_SLOTS,
    featuredSlots,
    plans: [
      {
        id: "badge",
        name: "Badge Launch (Monday Queue)",
        price: "$0",
        amountUsd: 0,
        billing: "free_with_badge",
        description: "Free launch in the dated Monday queue when you keep the 'Featured on LookForIt' badge live on your website.",
      },
      {
        id: PAYMENT_PLANS.nobadge.id,
        name: PAYMENT_PLANS.nobadge.label,
        price: "$19",
        amountUsd: Number(PAYMENT_PLANS.nobadge.amount),
        billing: "one_time",
        description: PAYMENT_PLANS.nobadge.description,
      },
      {
        id: PAYMENT_PLANS.fast.id,
        name: PAYMENT_PLANS.fast.label,
        price: "+$29",
        amountUsd: Number(PAYMENT_PLANS.fast.amount),
        billing: "one_time_addon",
        description: PAYMENT_PLANS.fast.description,
      },
      {
        id: PAYMENT_PLANS.featured.id,
        name: PAYMENT_PLANS.featured.label,
        price: "$49",
        amountUsd: Number(PAYMENT_PLANS.featured.amount),
        billing: "30-day one-time",
        durationDays: PAYMENT_PLANS.featured.durationDays,
        maxActiveSlots: MAX_FEATURED_SLOTS,
        noAutoRenewal: true,
        description: PAYMENT_PLANS.featured.description,
      },
      {
        id: PAYMENT_PLANS.verified.id,
        name: PAYMENT_PLANS.verified.label,
        price: "$9",
        amountUsd: Number(PAYMENT_PLANS.verified.amount),
        billing: "30-day one-time",
        durationDays: PAYMENT_PLANS.verified.durationDays,
        noAutoRenewal: true,
        description: PAYMENT_PLANS.verified.description,
      },
    ],
    submitUrl: SITE_URL + "/submit/",
    refundPolicyUrl: SITE_URL + "/refund/",
    termsUrl: SITE_URL + "/terms/",
  });
}

function handleFreeUtilities(args) {
  if (!isPlainObject(args)) return makeToolError("Arguments must be an object.");
  let query = "";
  if (args.query !== undefined) {
    if (typeof args.query !== "string" || args.query.length > 100) {
      return makeToolError("Invalid 'query': must be a string up to 100 characters.");
    }
    query = args.query.trim().toLowerCase();
  }
  const items = query
    ? FREE_UTILITIES.filter((u) =>
        (u.name + " " + u.slug + " " + u.description).toLowerCase().includes(query)
      )
    : FREE_UTILITIES;

  return makeToolResult({
    totalFreeUtilities: FREE_UTILITIES.length,
    returned: items.length,
    privacyNote: "All 20 utilities run locally in the browser with no sign-up and no data sent to any server.",
    hubUrl: SITE_URL + "/free-tools/",
    utilities: items,
  });
}

/* ---------------- JSON-RPC 2.0 Dispatcher ---------------- */
function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error: { code, message } };
}

async function handleRpcMessage(msg) {
  if (!isPlainObject(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || !msg.method) {
    return { isNotification: false, response: rpcError(null, -32600, "Invalid Request") };
  }

  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? msg.id : null;
  if (hasId && id !== null && typeof id !== "string" && typeof id !== "number") {
    return { isNotification: false, response: rpcError(null, -32600, "Invalid Request id") };
  }

  const method = msg.method;
  const params = msg.params === undefined ? {} : msg.params;

  // Notifications (no id) require no JSON-RPC response body.
  if (!hasId) {
    return { isNotification: true, response: null };
  }

  if (method === "initialize") {
    const requested = isPlainObject(params) && typeof params.protocolVersion === "string"
      ? params.protocolVersion
      : DEFAULT_PROTOCOL_VERSION;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
      ? requested
      : DEFAULT_PROTOCOL_VERSION;
    return {
      isNotification: false,
      response: rpcResult(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: SERVER_NAME,
          title: SERVER_TITLE,
          version: SERVER_VERSION,
        },
        instructions:
          "Read-only MCP server for LookForIt.xyz (by Syeds Enterprises). Use search_tools and get_tool for the 91 verified AI tool listings, launch_queue for upcoming Monday badge launch slots, pricing for listing rates, and free_utilities for the 20 offline browser utilities.",
      }),
    };
  }

  if (method === "ping") {
    return { isNotification: false, response: rpcResult(id, {}) };
  }

  if (method === "tools/list") {
    return {
      isNotification: false,
      response: rpcResult(id, { tools: TOOL_DEFINITIONS }),
    };
  }

  if (method === "tools/call") {
    if (!isPlainObject(params) || typeof params.name !== "string" || !params.name) {
      return { isNotification: false, response: rpcError(id, -32602, "Invalid params: 'name' must be a non-empty string.") };
    }
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!isPlainObject(args)) {
      return { isNotification: false, response: rpcError(id, -32602, "Invalid params: 'arguments' must be an object.") };
    }
    switch (params.name) {
      case "search_tools":
        return { isNotification: false, response: rpcResult(id, handleSearchTools(args)) };
      case "get_tool":
        return { isNotification: false, response: rpcResult(id, handleGetTool(args)) };
      case "launch_queue":
        return { isNotification: false, response: rpcResult(id, await handleLaunchQueue(args)) };
      case "pricing":
        return { isNotification: false, response: rpcResult(id, await handlePricing()) };
      case "free_utilities":
        return { isNotification: false, response: rpcResult(id, handleFreeUtilities(args)) };
      default:
        return { isNotification: false, response: rpcError(id, -32602, "Unknown tool.") };
    }
  }

  return { isNotification: false, response: rpcError(id, -32601, "Method not found") };
}

/* ---------------- HTTP Helpers & Handler ---------------- */
function setCommonHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Protocol-Version");
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
}

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

module.exports = async (req, res) => {
  setCommonHeaders(res);
  const method = String((req && req.method) || "GET").toUpperCase();

  if (method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (method === "DELETE") {
    // Stateless Streamable HTTP server: no server-side sessions to terminate.
    res.statusCode = 204;
    res.end();
    return;
  }

  const ip = clientIp(req);
  const rl = await checkRateLimitAndBlock(ip);
  if (!rl.allowed) {
    if (rl.status === 429) res.setHeader("Retry-After", String(RATE_LIMIT_WINDOW_SEC));
    sendJson(res, rl.status, rpcError(null, rl.status === 429 ? -32000 : -32001, rl.message));
    return;
  }

  // Health check endpoint (GET)
  if (method === "GET") {
    sendJson(res, 200, {
      status: "ok",
      name: SERVER_NAME,
      title: SERVER_TITLE,
      version: SERVER_VERSION,
      transport: "streamable-http",
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      readOnly: true,
      endpoint: MCP_ENDPOINT_URL,
      docsUrl: MCP_DOCS_URL,
      indexedToolCount: INDEXED_TOOLS.length,
      freeUtilityCount: FREE_UTILITIES.length,
      toolCount: TOOL_DEFINITIONS.length,
      tools: TOOL_DEFINITIONS.map((t) => ({
        name: t.name,
        description: t.description,
        readOnly: true,
      })),
    });
    return;
  }

  if (method !== "POST") {
    res.setHeader("Allow", "GET, POST, DELETE, OPTIONS");
    sendJson(res, 405, rpcError(null, -32600, "Method not allowed"));
    return;
  }

  // Read & parse JSON-RPC 2.0 body (32 KB cap)
  let parsed;
  try {
    const raw = await readRawBody(req, MAX_BODY_BYTES);
    if (!raw || !raw.trim()) {
      sendJson(res, 400, rpcError(null, -32700, "Parse error: empty request body."));
      return;
    }
    parsed = JSON.parse(raw);
  } catch (err) {
    if (err && err.message === "too large") {
      sendJson(res, 413, rpcError(null, -32600, "Request body too large (max 32 KB)."));
      return;
    }
    sendJson(res, 400, rpcError(null, -32700, "Parse error: invalid JSON."));
    return;
  }

  try {
    if (Array.isArray(parsed)) {
      if (parsed.length === 0 || parsed.length > MAX_BATCH_SIZE) {
        sendJson(res, 400, rpcError(null, -32600, "Invalid batch: must contain 1–10 JSON-RPC messages."));
        return;
      }
      const responses = [];
      for (const item of parsed) {
        const out = await handleRpcMessage(item);
        if (!out.isNotification && out.response) responses.push(out.response);
      }
      if (responses.length === 0) {
        res.statusCode = 202;
        res.end();
        return;
      }
      sendJson(res, 200, responses);
      return;
    }

    const out = await handleRpcMessage(parsed);
    if (out.isNotification) {
      res.statusCode = 202;
      res.end();
      return;
    }
    sendJson(res, 200, out.response);
  } catch (err) {
    sendJson(res, 500, rpcError(null, -32603, "Internal server error."));
  }
};
