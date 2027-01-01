#!/usr/bin/env node
/**
 * Read-only MCP Server (/api/mcp/) tests:
 *  1. Health check (GET) & CORS preflight (OPTIONS).
 *  2. Streamable HTTP JSON-RPC 2.0: initialize, notifications/initialized (202), ping, tools/list.
 *  3. Each tool call: search_tools, get_tool, launch_queue (incl. PII stripping with mocked Redis),
 *     pricing, free_utilities.
 *  4. Protected noindex tool exclusion (lobbyclip, freeai-go, continue, phind, bardeen, remove-bg, tabnine).
 *  5. Input validation, error hygiene (no stack leaks), oversized payload (413), batch cap.
 *  6. Per-IP rate limiting (60/min passes, 61st returns 429 + Retry-After; separate IP still allowed).
 *  7. Data sync, /mcp/ docs page, footer link, sitemap, llms.txt, function count = 10 (<= 12 Hobby limit).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

const ROOT = path.resolve(__dirname, "..");
const mcpHandler = require("../api/mcp");

let passed = 0;
function ok(msg) {
  passed++;
  console.log(`  PASS: ${msg}`);
}

function makeMockReq({ method = "POST", body = null, rawBody = null, headers = {}, url = "/api/mcp/" } = {}) {
  const payload = rawBody !== null ? rawBody : (body !== null ? JSON.stringify(body) : "");
  const stream = Readable.from(payload ? [Buffer.from(payload, "utf8")] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = Object.assign({
    "content-type": "application/json",
    "x-real-ip": "203.0.113.10",
  }, headers);
  stream.socket = { remoteAddress: stream.headers["x-real-ip"] };
  return stream;
}

function makeMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = "";
  return {
    set statusCode(v) { statusCode = v; },
    get statusCode() { return statusCode; },
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) body += String(chunk);
    },
    get headers() { return headers; },
    get body() { return body; },
    json() { return body ? JSON.parse(body) : null; },
  };
}

async function callMcp(body, ip = "203.0.113.10", extraHeaders = {}) {
  const req = makeMockReq({ method: "POST", body, headers: Object.assign({ "x-real-ip": ip }, extraHeaders) });
  const res = makeMockRes();
  await mcpHandler(req, res);
  return res;
}

async function main() {
  console.log("LookForIt Read-Only MCP Server Tests\n");

  // 1. Health check (GET) & CORS preflight (OPTIONS) & DELETE
  {
    const optRes = makeMockRes();
    await mcpHandler(makeMockReq({ method: "OPTIONS", headers: { "x-real-ip": "198.51.100.1" } }), optRes);
    assert.strictEqual(optRes.statusCode, 204);
    assert.strictEqual(optRes.getHeader("access-control-allow-origin"), "*");

    const delRes = makeMockRes();
    await mcpHandler(makeMockReq({ method: "DELETE", headers: { "x-real-ip": "198.51.100.1" } }), delRes);
    assert.strictEqual(delRes.statusCode, 204);

    const getRes = makeMockRes();
    await mcpHandler(makeMockReq({ method: "GET", headers: { "x-real-ip": "198.51.100.1" } }), getRes);
    assert.strictEqual(getRes.statusCode, 200);
    const data = getRes.json();
    assert.strictEqual(data.status, "ok");
    assert.strictEqual(data.name, "lookforit-mcp");
    assert.strictEqual(data.version, "1.0.0");
    assert.strictEqual(data.transport, "streamable-http");
    assert.strictEqual(data.readOnly, true);
    assert.strictEqual(data.indexedToolCount, 91);
    assert.strictEqual(data.freeUtilityCount, 20);
    assert.deepStrictEqual(
      data.tools.map((t) => t.name),
      ["search_tools", "get_tool", "launch_queue", "pricing", "free_utilities"]
    );
    ok("GET health check, OPTIONS preflight, and DELETE work cleanly");
  }

  // 2. initialize, notifications/initialized, ping, tools/list
  {
    const initRes = await callMcp({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0.1" } },
    }, "198.51.100.2");
    assert.strictEqual(initRes.statusCode, 200);
    const init = initRes.json();
    assert.strictEqual(init.jsonrpc, "2.0");
    assert.strictEqual(init.id, 1);
    assert.strictEqual(init.result.protocolVersion, "2025-03-26");
    assert.strictEqual(init.result.serverInfo.name, "lookforit-mcp");
    assert.ok(init.result.capabilities && init.result.capabilities.tools);

    // Unknown protocol version falls back safely
    const initFb = await callMcp({
      jsonrpc: "2.0",
      id: 2,
      method: "initialize",
      params: { protocolVersion: "1999-01-01" },
    }, "198.51.100.2");
    assert.strictEqual(initFb.json().result.protocolVersion, "2025-03-26");

    // Notification returns 202 empty
    const notifRes = await callMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, "198.51.100.2");
    assert.strictEqual(notifRes.statusCode, 202);
    assert.strictEqual(notifRes.body, "");

    // Ping
    const pingRes = await callMcp({ jsonrpc: "2.0", id: "p1", method: "ping" }, "198.51.100.2");
    assert.deepStrictEqual(pingRes.json(), { jsonrpc: "2.0", id: "p1", result: {} });

    // tools/list
    const listRes = await callMcp({ jsonrpc: "2.0", id: 3, method: "tools/list" }, "198.51.100.2");
    const tools = listRes.json().result.tools;
    assert.strictEqual(tools.length, 5);
    for (const t of tools) {
      assert.strictEqual(t.annotations.readOnlyHint, true, `${t.name} must be readOnlyHint: true`);
      assert.strictEqual(t.annotations.destructiveHint, false);
      assert.strictEqual(t.inputSchema.type, "object");
    }
    ok("initialize, notification (202), ping, and tools/list (5 read-only tools) pass");
  }

  // 3. search_tools & get_tool
  {
    const sRes = await callMcp({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "search_tools", arguments: { query: "notebook", limit: 5 } },
    }, "198.51.100.3");
    const sc = sRes.json().result.structuredContent;
    assert.strictEqual(sRes.json().result.isError, false);
    assert.ok(sc.tools.some((t) => t.slug === "google-notebooklm" && t.url === "https://lookforit.xyz/tools/google-notebooklm/"));
    for (const t of sc.tools) {
      assert.ok(t.name && t.slug && t.tagline && t.category && t.pricing);
      assert.ok(/^https:\/\/lookforit\.xyz\/tools\/[a-z0-9-]+\/$/.test(t.url));
    }

    // Category filter
    const catRes = await callMcp({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "search_tools", arguments: { category: "AI Chatbot", limit: 50 } },
    }, "198.51.100.3");
    const catSc = catRes.json().result.structuredContent;
    assert.ok(catSc.total >= 1);
    assert.ok(catSc.tools.every((t) => /ai chatbot/i.test(t.category)));

    // Empty result returns availableCategories
    const emptyRes = await callMcp({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "search_tools", arguments: { query: "zzznomatchxyz999" } },
    }, "198.51.100.3");
    assert.strictEqual(emptyRes.json().result.structuredContent.total, 0);
    assert.ok(Array.isArray(emptyRes.json().result.structuredContent.availableCategories));

    // get_tool on ChatGPT
    const gRes = await callMcp({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: { name: "get_tool", arguments: { slug: "chatgpt" } },
    }, "198.51.100.3");
    const gTool = gRes.json().result.structuredContent;
    assert.strictEqual(gTool.slug, "chatgpt");
    assert.strictEqual(gTool.url, "https://lookforit.xyz/tools/chatgpt/");
    assert.ok(gTool.description.length > 80);
    assert.strictEqual(gTool.pricingVerified, true);
    assert.ok(gTool.lastVerified);
    assert.ok(gTool.alternatives.length >= 1);
    assert.ok(gTool.compareLinks.length >= 1);

    // get_tool on Adobe Firefly (verify NOT truncated like raw search-index.json)
    const afRes = await callMcp({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: { name: "get_tool", arguments: { slug: "adobe-firefly" } },
    }, "198.51.100.3");
    assert.ok(afRes.json().result.structuredContent.tagline.length > 40);
    ok("search_tools and get_tool return verified, non-truncated data with canonical URLs");
  }

  // 4. Protected noindex exclusion (explicit 7 + all 65)
  {
    const namedProtected = ["lobbyclip", "freeai-go", "continue", "phind", "bardeen", "remove-bg", "tabnine"];
    const mcpData = require("../api/_mcp_data.json");
    const allProtected = new Set([...namedProtected, ...mcpData.protectedNoindexSlugs]);

    for (const slug of namedProtected) {
      const gRes = await callMcp({
        jsonrpc: "2.0",
        id: "prot-" + slug,
        method: "tools/call",
        params: { name: "get_tool", arguments: { slug } },
      }, "198.51.100.4");
      assert.strictEqual(gRes.json().result.isError, true, `Protected tool must be blocked in get_tool: ${slug}`);

      const sRes = await callMcp({
        jsonrpc: "2.0",
        id: "spro-" + slug,
        method: "tools/call",
        params: { name: "search_tools", arguments: { query: slug, limit: 50 } },
      }, "198.51.100.4");
      const found = sRes.json().result.structuredContent.tools.some((t) => t.slug === slug);
      assert.strictEqual(found, false, `Protected tool must never appear in search_tools: ${slug}`);
    }

    // Confirm zero protected slugs exist inside api/_mcp_data.json tools array
    const leaks = mcpData.tools.filter((t) => allProtected.has(t.slug));
    assert.strictEqual(leaks.length, 0, `Protected slugs leaked in _mcp_data.json: ${leaks.map((l) => l.slug)}`);
    ok(`All ${namedProtected.length} named (and all ${allProtected.size} total) protected noindex tools excluded`);
  }

  // 5. launch_queue (with mocked Upstash Redis containing private email/ref to verify ZERO leakage)
  {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
    const prevFetch = global.fetch;

    process.env.UPSTASH_REDIS_REST_URL = "https://mock-redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
    global.fetch = async (url, opts) => {
      const cmd = opts && opts.body ? JSON.parse(opts.body) : [];
      if (cmd[0] === "SISMEMBER") return { ok: true, json: async () => ({ result: 0 }) };
      if (cmd[0] === "INCR") return { ok: true, json: async () => ({ result: 1 }) };
      if (cmd[0] === "EXPIRE") return { ok: true, json: async () => ({ result: 1 }) };
      if (cmd[0] === "LLEN") return { ok: true, json: async () => ({ result: 1 }) };
      if (cmd[0] === "LRANGE") return { ok: true, json: async () => ({ result: ["LFI-SECRET-REF-1"] }) };
      if (cmd[0] === "MGET") {
        return {
          ok: true,
          json: async () => ({
            result: [JSON.stringify({
              ref: "LFI-SECRET-REF-1",
              slug: "secret-launch",
              email: "secret-maker@example.com",
              description: "Private internal note",
              category: "Productivity",
              path: "badge",
              status: "Approved — badge verified",
              launchDate: "2027-01-18",
            })],
          }),
        };
      }
      return { ok: true, json: async () => ({ result: null }) };
    };

    try {
      const qRes = await callMcp({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: { name: "launch_queue", arguments: { weeks: 6 } },
      }, "198.51.100.5");
      const rawText = qRes.body;
      assert.ok(!rawText.includes("secret-maker@example.com"), "Maker email MUST never leak!");
      assert.ok(!rawText.includes("LFI-SECRET-REF-1"), "Internal ref MUST never leak!");
      assert.ok(!rawText.includes("Private internal note"), "Internal description MUST never leak!");
      const q = qRes.json().result.structuredContent;
      assert.strictEqual(q.slots.length, 6);
      assert.ok(q.slots.every((s) => s.dayOfWeek === "Monday"));
      const jan4 = q.slots.find((s) => s.date === "2027-01-04");
      const jan11 = q.slots.find((s) => s.date === "2027-01-11");
      const jan18 = q.slots.find((s) => s.date === "2027-01-18");
      if (jan4) assert.strictEqual(jan4.freeBadgeSlotOpen, false);
      if (jan11) assert.strictEqual(jan11.freeBadgeSlotOpen, false);
      if (jan18) assert.strictEqual(jan18.freeBadgeSlotOpen, false);
      assert.ok(q.nextOpenFreeSlotDate && q.nextOpenFreeSlotDate >= "2027-01-25");
      ok("launch_queue computes Monday slots, next open free slot, and strips all emails/refs");
    } finally {
      global.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
      if (prevTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
    }
  }

  // 6. pricing & free_utilities
  {
    const pRes = await callMcp({
      jsonrpc: "2.0",
      id: 30,
      method: "tools/call",
      params: { name: "pricing", arguments: {} },
    }, "198.51.100.6");
    const pr = pRes.json().result.structuredContent;
    assert.strictEqual(pr.autoRenewal, false);
    assert.strictEqual(pr.maxFeaturedSlots, 5);
    const prices = Object.fromEntries(pr.plans.map((p) => [p.id, p.price]));
    assert.deepStrictEqual(prices, {
      badge: "$0",
      nobadge: "$19",
      fast: "+$29",
      featured: "$49",
      verified: "$9",
    });
    assert.strictEqual(pr.plans.find((p) => p.id === "featured").durationDays, 30);
    assert.strictEqual(pr.plans.find((p) => p.id === "verified").durationDays, 30);

    const fRes = await callMcp({
      jsonrpc: "2.0",
      id: 31,
      method: "tools/call",
      params: { name: "free_utilities", arguments: {} },
    }, "198.51.100.6");
    const fu = fRes.json().result.structuredContent;
    assert.strictEqual(fu.totalFreeUtilities, 20);
    assert.strictEqual(fu.returned, 20);
    for (const u of fu.utilities) {
      assert.ok(/^https:\/\/lookforit\.xyz\/free-tools\/[a-z0-9-]+\/$/.test(u.url));
      assert.strictEqual(u.runsOffline, true);
    }

    const ffRes = await callMcp({
      jsonrpc: "2.0",
      id: 32,
      method: "tools/call",
      params: { name: "free_utilities", arguments: { query: "json" } },
    }, "198.51.100.6");
    assert.ok(ffRes.json().result.structuredContent.returned >= 2);
    ok("pricing ($0/$19/+$29/$49/$9, 30-day one-time, max 5) and free_utilities (20 offline tools) pass");
  }

  // 7. Input validation, error hygiene, batch cap, oversized payload
  {
    const badJson = makeMockRes();
    await mcpHandler(makeMockReq({ rawBody: "{bad json", headers: { "x-real-ip": "198.51.100.7" } }), badJson);
    assert.strictEqual(badJson.statusCode, 400);
    assert.strictEqual(badJson.json().error.code, -32700);

    const bigBody = makeMockRes();
    await mcpHandler(makeMockReq({ rawBody: "a".repeat(40000), headers: { "x-real-ip": "198.51.100.7" } }), bigBody);
    assert.strictEqual(bigBody.statusCode, 413);

    const badEnv = await callMcp({ foo: "bar" }, "198.51.100.7");
    assert.strictEqual(badEnv.json().error.code, -32600);

    const badMethod = await callMcp({ jsonrpc: "2.0", id: 1, method: "submit_tool" }, "198.51.100.7");
    assert.strictEqual(badMethod.json().error.code, -32601);

    const badTool = await callMcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "delete_all" } }, "198.51.100.7");
    assert.strictEqual(badTool.json().error.code, -32602);

    const badSlug = await callMcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_tool", arguments: { slug: "../etc/passwd" } } }, "198.51.100.7");
    assert.strictEqual(badSlug.json().result.isError, true);

    const bigBatch = await callMcp(Array.from({ length: 11 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" })), "198.51.100.7");
    assert.strictEqual(bigBatch.statusCode, 400);

    const batch = await callMcp([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ], "198.51.100.7");
    assert.strictEqual(batch.statusCode, 200);
    assert.deepStrictEqual(batch.json(), [{ jsonrpc: "2.0", id: 1, result: {} }]);
    ok("Input validation, error hygiene, batch handling, and 32 KB body cap pass");
  }

  // 8. Per-IP rate limit (60 req/min pass, 61st returns 429; other IP still passes)
  {
    const rlIp = "198.51.100.99";
    for (let i = 1; i <= 60; i++) {
      const r = await callMcp({ jsonrpc: "2.0", id: i, method: "ping" }, rlIp);
      assert.strictEqual(r.statusCode, 200, `Request ${i} should succeed`);
    }
    const blocked = await callMcp({ jsonrpc: "2.0", id: 61, method: "ping" }, rlIp);
    assert.strictEqual(blocked.statusCode, 429);
    assert.ok(blocked.getHeader("retry-after"));
    assert.strictEqual(blocked.json().error.code, -32000);

    const otherIp = await callMcp({ jsonrpc: "2.0", id: 1, method: "ping" }, "198.51.100.100");
    assert.strictEqual(otherIp.statusCode, 200);
    ok("Per-IP rate limiting blocks 61st request with 429 + Retry-After while allowing other IPs");
  }

  // 9. Docs page, footer link, sitemap, llms.txt, Vercel function count = 10 (<= 12 Hobby limit)
  {
    const mcpHtml = fs.readFileSync(path.join(ROOT, "mcp/index.html"), "utf8");
    assert.ok(mcpHtml.includes('rel="canonical" href="https://lookforit.xyz/mcp/"'));
    assert.ok(mcpHtml.includes("https://lookforit.xyz/api/mcp/"));
    for (const toolName of ["search_tools", "get_tool", "launch_queue", "pricing", "free_utilities"]) {
      assert.ok(mcpHtml.includes(toolName), `/mcp/ docs must document ${toolName}`);
    }
    assert.ok(fs.readFileSync(path.join(ROOT, "index.html"), "utf8").includes('href="/mcp/"'));
    assert.ok(fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8").includes("<loc>https://lookforit.xyz/mcp/</loc>"));
    assert.ok(fs.readFileSync(path.join(ROOT, "llms.txt"), "utf8").includes("https://lookforit.xyz/mcp/"));
    assert.ok(fs.readFileSync(path.join(ROOT, "llms.txt"), "utf8").includes("https://lookforit.xyz/api/mcp/"));

    const apiFns = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
    assert.strictEqual(apiFns.length, 10, `Expected 10 deployable API functions, got ${apiFns.length}`);
    assert.ok(apiFns.includes("mcp.js"));
    assert.ok(apiFns.length <= 12, "Must stay within Vercel Hobby limit of 12 functions");

    const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
    assert.ok(vj.rewrites.some((r) => r.source === "/api/mcp/" && r.destination === "/api/mcp"));
    ok("/mcp/ docs, footer link, sitemap, llms.txt, rewrite, and function count (10 <= 12) verified");
  }

  console.log(`\nALL ${passed} MCP SERVER TESTS PASSED.`);
}

main().catch((err) => {
  console.error("MCP TEST FAILED:", err);
  process.exit(1);
});
