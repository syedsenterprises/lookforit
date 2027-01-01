#!/usr/bin/env node
/**
 * Strict sitemap.xml & header regression tests:
 *  1. UTF-8 without BOM, XML declaration at byte 0, <= 50 MB, <= 50,000 URLs.
 *  2. Exact namespaces: sitemaps.org/schemas/sitemap/0.9 and google.com/schemas/sitemap-image/1.1
 *     (explicitly rejects invalid sitemaps.org/schemas/sitemap-image/1.1).
 *  3. Well-formed XML with zero control chars, zero bare/HTML entities, zero deprecated image tags.
 *  4. 239 unique canonical https://lookforit.xyz/.../ URLs, valid non-future W3C lastmod,
 *     live non-noindex files on disk, zero redirects; LobbyClip & FreeAI Go excluded.
 *  5. All <image:loc> URLs absolute https://lookforit.xyz/... and exist on disk.
 *  6. robots.txt has exact `Sitemap: https://lookforit.xyz/sitemap.xml`.
 *  7. vercel.json sends clean XML headers (no CSP / attachment disposition) for /sitemap.xml,
 *     zero redirects/rewrites touching /sitemap.xml, while keeping CSP on HTML routes.
 *  8. Function count = 9, pricing invariants intact, protected noindex set untouched.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

let passed = 0;
function ok(msg) {
  passed++;
  console.log(`  PASS: ${msg}`);
}

function escapeRx(s) {
  return s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function matchVercelPathPattern(pattern, target) {
  // Supports /:path((?!a|b).*), :param*, :param, and literal paths.
  if (
    pattern === "/:path((?!sitemap\\.xml$|robots\\.txt$).*)" ||
    pattern === "/:path((?!sitemap\\.xml$|feed\\.xml$|robots\\.txt$).*)"
  ) {
    return target !== "/sitemap.xml" && target !== "/feed.xml" && target !== "/robots.txt";
  }
  const parts = pattern.split(/(:[a-zA-Z0-9_]+\*?)/);
  let rx = "^";
  for (const p of parts) {
    if (p.startsWith(":")) {
      rx += p.endsWith("*") ? "(.*)" : "([^/]+)";
    } else {
      rx += escapeRx(p);
    }
  }
  rx += "$";
  return new RegExp(rx).test(target);
}

function main() {
  console.log("Strict Sitemap & Headers Regression Tests\n");

  const smPath = path.join(ROOT, "sitemap.xml");
  const raw = fs.readFileSync(smPath);
  assert.ok(raw.length > 0 && raw.length <= 50 * 1024 * 1024, `Bad sitemap size: ${raw.length}`);
  assert.ok(!(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf), "sitemap.xml must not have a UTF-8 BOM");
  const xml = raw.toString("utf8");
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset '), "Missing clean XML declaration at byte 0");
  assert.ok(xml.trimEnd().endsWith("</urlset>"), "sitemap.xml must close with </urlset>");
  for (let i = 0; i < xml.length; i++) {
    const code = xml.charCodeAt(i);
    assert.ok(code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d, `Invalid XML 1.0 char ${code} at offset ${i}`);
  }
  const badEntities = xml.match(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)[a-zA-Z0-9#]*/g);
  assert.strictEqual(badEntities, null, `Invalid/HTML entities found: ${badEntities}`);
  ok(`UTF-8 no BOM, clean XML declaration, ${raw.length} bytes, zero control chars or HTML entities`);

  // Exact namespaces
  const urlsetOpen = (xml.match(/<urlset\s+([^>]+)>/) || [])[1] || "";
  assert.ok(urlsetOpen.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'), "Missing core sitemap namespace");
  assert.ok(urlsetOpen.includes('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'), "Missing correct Google image sitemap namespace");
  assert.ok(!xml.includes("sitemaps.org/schemas/sitemap-image"), "Invalid sitemaps.org image namespace must never appear");
  for (const deprecated of ["<image:title", "<image:caption", "<image:geo_location", "<image:license"]) {
    assert.ok(!xml.includes(deprecated), `Deprecated image sitemap tag found: ${deprecated}`);
  }
  ok("Exact Google namespaces declared; zero deprecated <image:*> tags");

  // Parse <url> blocks strictly (tag balance + children)
  const urlBlocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  assert.strictEqual(urlBlocks.length, 239, `Expected 239 <url> entries (incl. /mcp/ and /launch/), got ${urlBlocks.length}`);
  assert.strictEqual((xml.match(/<url>/g) || []).length, 239, "Unbalanced <url> open tags");
  assert.strictEqual((xml.match(/<\/url>/g) || []).length, 239, "Unbalanced </url> close tags");
  assert.strictEqual((xml.match(/<image:image>/g) || []).length, (xml.match(/<\/image:image>/g) || []).length, "Unbalanced <image:image> tags");

  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const redirects = vercel.redirects || [];
  const rewrites = vercel.rewrites || [];
  const todayUtc = new Date().toISOString().slice(0, 10);

  const locs = new Set();
  const imgLocs = [];
  for (const block of urlBlocks) {
    const locMatches = [...block.matchAll(/<loc>([^<]+)<\/loc>/g)];
    assert.strictEqual(locMatches.length, 1, `Expected 1 <loc> per <url>: ${block.slice(0, 80)}`);
    const loc = locMatches[0][1];
    assert.strictEqual(loc, loc.trim(), `Whitespace in <loc>: ${loc}`);
    assert.ok(loc.length <= 2048, `URL over 2048 chars: ${loc}`);
    const u = new URL(loc);
    assert.strictEqual(u.protocol, "https:", `Non-HTTPS URL: ${loc}`);
    assert.strictEqual(u.host, "lookforit.xyz", `Non-apex host: ${loc}`);
    assert.ok(u.pathname.endsWith("/"), `Missing trailing slash: ${loc}`);
    assert.ok(!u.pathname.includes(".html"), `Legacy .html URL in sitemap: ${loc}`);
    assert.strictEqual(u.search, "", `Query string in sitemap URL: ${loc}`);
    assert.strictEqual(u.hash, "", `Fragment in sitemap URL: ${loc}`);
    assert.ok(!locs.has(loc), `Duplicate <loc>: ${loc}`);
    locs.add(loc);

    const lmMatch = block.match(/<lastmod>([^<]+)<\/lastmod>/);
    assert.ok(lmMatch, `Missing <lastmod> for ${loc}`);
    const lm = lmMatch[1];
    assert.ok(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(lm), `Invalid W3C lastmod ${lm} for ${loc}`);
    assert.ok(lm.slice(0, 10) <= todayUtc, `Future lastmod ${lm} (UTC today ${todayUtc}) for ${loc}`);

    for (const r of redirects) {
      assert.ok(!matchVercelPathPattern(r.source, u.pathname), `Sitemap URL matches redirect ${r.source}: ${loc}`);
    }
    const fp = path.join(ROOT, u.pathname === "/" ? "index.html" : `${u.pathname.slice(1)}index.html`);
    assert.ok(fs.existsSync(fp), `Sitemap URL missing file on disk: ${fp}`);
    const html = fs.readFileSync(fp, "utf8");
    assert.ok(!/<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html), `noindex page in sitemap: ${loc}`);

    for (const im of block.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)) {
      const iloc = im[1];
      const iu = new URL(iloc);
      assert.strictEqual(iu.protocol, "https:", `Non-HTTPS image:loc: ${iloc}`);
      assert.strictEqual(iu.host, "lookforit.xyz", `Wrong host for image:loc: ${iloc}`);
      const ifp = path.join(ROOT, iu.pathname.slice(1));
      assert.ok(fs.existsSync(ifp), `image:loc missing on disk: ${ifp}`);
      imgLocs.push(iloc);
    }
  }
  assert.ok(!locs.has("https://lookforit.xyz/tools/lobbyclip/"), "LobbyClip must stay out of sitemap");
  assert.ok(!locs.has("https://lookforit.xyz/tools/freeai-go/"), "FreeAI Go must stay out of sitemap");
  assert.strictEqual(imgLocs.length, 56, `Expected 56 image:loc entries, got ${imgLocs.length}`);
  ok(`All 239 canonical URLs + ${imgLocs.length} image:loc entries verified (valid W3C lastmod, live on disk, non-noindex, zero redirects)`);

  // robots.txt check
  const robots = fs.readFileSync(path.join(ROOT, "robots.txt"), "utf8");
  assert.ok(robots.split(/\r?\n/).includes("Sitemap: https://lookforit.xyz/sitemap.xml"), "robots.txt must contain exact Sitemap line");
  assert.ok(!/^Disallow:\s*\/sitemap\.xml/m.test(robots), "robots.txt must not block /sitemap.xml");
  ok("robots.txt has exact Sitemap directive and allows /sitemap.xml");

  // vercel.json routing & header checks for /sitemap.xml
  for (const r of [...redirects, ...rewrites]) {
    assert.ok(!matchVercelPathPattern(r.source, "/sitemap.xml"), `vercel.json rule touches /sitemap.xml: ${r.source}`);
  }
  const smHeadersRule = (vercel.headers || []).find((h) => h.source === "/sitemap.xml");
  assert.ok(smHeadersRule, "vercel.json must have explicit /sitemap.xml header block");
  const hdrMap = Object.fromEntries(smHeadersRule.headers.map((h) => [h.key.toLowerCase(), h.value]));
  assert.strictEqual(hdrMap["content-type"], "application/xml; charset=utf-8");
  assert.strictEqual(hdrMap["content-disposition"], "inline");
  assert.ok(!/attachment/i.test(hdrMap["content-disposition"] || ""), "No attachment disposition on sitemap.xml");
  assert.ok(!hdrMap["content-security-policy"], "No CSP header on /sitemap.xml");

  const globalRule = vercel.headers[0];
  assert.strictEqual(matchVercelPathPattern(globalRule.source, "/sitemap.xml"), false, "Global HTML headers must exclude /sitemap.xml");
  assert.strictEqual(matchVercelPathPattern(globalRule.source, "/robots.txt"), false, "Global HTML headers must exclude /robots.txt");
  assert.strictEqual(matchVercelPathPattern(globalRule.source, "/"), true, "Global HTML headers must still apply to /");
  assert.strictEqual(matchVercelPathPattern(globalRule.source, "/tools/chatgpt/"), true, "Global HTML headers must still apply to /tools/chatgpt/");
  ok("vercel.json serves clean XML headers for /sitemap.xml with zero CSP/attachment and zero routing interference");

  // Core invariants
  const apiFns = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
  assert.strictEqual(apiFns.length, 10, `Expected 10 deployable API functions (9 core + /api/mcp), got ${apiFns.length}`);
  const payTxt = fs.readFileSync(path.join(ROOT, "api/_payments.js"), "utf8");
  for (const tok of ['"49.00"', '"9.00"', '"19.00"', '"29.00"', "30-day one-time", "addDaysIso(30)"]) {
    assert.ok(payTxt.includes(tok), `Missing pricing invariant: ${tok}`);
  }
  for (const np of ["tools/lobbyclip/index.html", "tools/freeai-go/index.html", "verify/index.html", "dashboard/index.html"]) {
    assert.ok(/<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(fs.readFileSync(path.join(ROOT, np), "utf8")), `Protected noindex lost: ${np}`);
  }
  ok("Function count = 9, pricing invariants intact, protected noindex set untouched");

  console.log(`\nALL ${passed} STRICT SITEMAP & HEADER TESTS PASSED.`);
}

main();
