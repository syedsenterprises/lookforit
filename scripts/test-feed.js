#!/usr/bin/env node
/**
 * RSS 2.0 feed (/feed.xml) regression tests:
 *  1. UTF-8 no BOM, strict XML declaration, zero control chars, zero bare ampersands.
 *  2. Channel metadata: exact title, link, atom:link self reference, valid RFC 2822 lastBuildDate.
 *  3. Per-item required tags: title, link, guid (isPermaLink="true"), pubDate, description.
 *  4. Every item resolves to a live non-noindex canonical trailing-slash page; zero .html, zero protected slugs.
 *  5. Homepage <link rel="alternate" type="application/rss+xml"> and llms.txt reference present.
 *  6. vercel.json serves clean RSS XML headers (no CSP / attachment) and excludes /feed.xml from HTML headers.
 *  7. Sitemap remains 239 URLs and deployable api/ function count remains 10 (static file, no new API fn).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");

let passed = 0;
function ok(msg) {
  passed++;
  console.log(`  PASS: ${msg}`);
}

function main() {
  console.log("RSS Feed (/feed.xml) Regression Tests\n");

  const feedPath = path.join(ROOT, "feed.xml");
  assert.ok(fs.existsSync(feedPath), "feed.xml must exist at repo root");
  const raw = fs.readFileSync(feedPath);
  assert.ok(!(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf), "feed.xml must not have a UTF-8 BOM");
  const xml = raw.toString("utf8");
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), "Missing XML declaration");
  assert.ok(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(xml), "Control character found in feed.xml");
  assert.ok(!/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(xml), "Bare ampersand found in feed.xml");
  assert.ok(xml.trimEnd().endsWith("</rss>"), "feed.xml must close with </rss>");

  // Real XML parser validation via Python stdlib ElementTree
  execSync("python3 -c 'import xml.etree.ElementTree as ET; ET.parse(\"feed.xml\")'", { cwd: ROOT });
  ok(`UTF-8 no BOM, strict XML parsed cleanly (${raw.length} bytes)`);

  // Channel checks
  assert.ok(xml.includes('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">'), "Missing RSS 2.0 + atom namespace");
  const channel = (xml.match(/<channel>([\s\S]*?)<\/channel>/) || [])[1];
  assert.ok(channel, "Missing <channel>");
  const chTitle = (channel.match(/<title>([^<]+)<\/title>/) || [])[1];
  assert.strictEqual(chTitle, "LookForIt — Monday AI Tool Launches", `Unexpected feed title: ${chTitle}`);
  assert.ok(channel.includes("<link>https://lookforit.xyz/</link>"), "Missing channel <link>");
  assert.ok(
    channel.includes('<atom:link href="https://lookforit.xyz/feed.xml" rel="self" type="application/rss+xml" />'),
    "Missing atom:link self reference"
  );
  const lbd = (channel.match(/<lastBuildDate>([^<]+)<\/lastBuildDate>/) || [])[1];
  assert.ok(lbd && /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} \+0000$/.test(lbd), `Invalid lastBuildDate: ${lbd}`);
  assert.ok(!Number.isNaN(Date.parse(lbd)), `Unparseable lastBuildDate: ${lbd}`);
  assert.ok(Date.parse(lbd) <= Date.now() + 86400 * 1000, `Future lastBuildDate: ${lbd}`);
  ok(`Channel metadata verified (title, link, atom:link self ref, lastBuildDate=${lbd})`);

  // Item checks
  const items = [...channel.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  assert.ok(items.length >= 20, `Expected at least 20 items, got ${items.length}`);
  const mcpData = JSON.parse(fs.readFileSync(path.join(ROOT, "api/_mcp_data.json"), "utf8"));
  const protectedSlugs = new Set(mcpData.protectedNoindexSlugs || []);
  const seenGuids = new Set();
  let articleCount = 0;
  let toolCount = 0;

  for (const item of items) {
    const title = (item.match(/<title>([^<]+)<\/title>/) || [])[1];
    const link = (item.match(/<link>([^<]+)<\/link>/) || [])[1];
    const guid = (item.match(/<guid isPermaLink="true">([^<]+)<\/guid>/) || [])[1];
    const pubDate = (item.match(/<pubDate>([^<]+)<\/pubDate>/) || [])[1];
    const desc = (item.match(/<description>([^<]+)<\/description>/) || [])[1];

    assert.ok(title && title.trim().length > 0, "Item missing title");
    assert.ok(link && link.startsWith("https://lookforit.xyz/") && link.endsWith("/"), `Non-canonical link: ${link}`);
    assert.ok(!link.includes(".html"), `Legacy .html URL in feed: ${link}`);
    assert.strictEqual(guid, link, `guid must match canonical link: ${guid}`);
    assert.ok(!seenGuids.has(guid), `Duplicate guid in feed: ${guid}`);
    seenGuids.add(guid);
    assert.ok(pubDate && /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} \+0000$/.test(pubDate), `Invalid pubDate: ${pubDate}`);
    assert.ok(!Number.isNaN(Date.parse(pubDate)), `Unparseable pubDate: ${pubDate}`);
    assert.ok(desc && desc.trim().length > 10, `Item missing description: ${link}`);

    const u = new URL(link);
    const fp = path.join(ROOT, u.pathname.slice(1), "index.html");
    assert.ok(fs.existsSync(fp), `Feed item missing on disk: ${fp}`);
    const html = fs.readFileSync(fp, "utf8");
    assert.ok(!/<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html), `noindex page leaked in feed: ${link}`);

    const toolM = u.pathname.match(/^\/tools\/([^/]+)\/$/);
    if (toolM) {
      assert.ok(!protectedSlugs.has(toolM[1]), `Protected slug leaked in feed: ${toolM[1]}`);
      toolCount++;
    } else if (u.pathname.startsWith("/articles/")) {
      articleCount++;
    }
  }
  assert.ok(articleCount > 0 && toolCount > 0, "Feed must include both latest articles and newly added tools");
  ok(`All ${items.length} items verified (${toolCount} tools, ${articleCount} articles; zero .html, zero noindex, valid RFC 2822 dates)`);

  // Homepage head & llms.txt discovery
  const homeHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(
    homeHtml.includes('<link rel="alternate" type="application/rss+xml" title="LookForIt — Monday AI Tool Launches" href="https://lookforit.xyz/feed.xml" />'),
    "Homepage <head> must contain alternate RSS link tag"
  );
  const llms = fs.readFileSync(path.join(ROOT, "llms.txt"), "utf8");
  assert.ok(llms.includes("https://lookforit.xyz/feed.xml"), "llms.txt must reference https://lookforit.xyz/feed.xml");
  ok("Homepage <head> alternate link tag and llms.txt reference verified");

  // vercel.json clean RSS headers
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const globalRule = vercel.headers[0];
  const mGlobal = globalRule.source.match(/^\/:path\(\(\?!([^)]+)\)\.\*\)$/);
  assert.ok(mGlobal, `Unexpected global header pattern: ${globalRule.source}`);
  const excluded = new RegExp(`^/(?:${mGlobal[1]})`);
  assert.strictEqual(excluded.test("/feed.xml"), true, "Global HTML headers must exclude /feed.xml");
  assert.strictEqual(excluded.test("/"), false, "Global HTML headers must still apply to /");
  const feedHdrRule = vercel.headers.find((h) => h.source === "/feed.xml");
  assert.ok(feedHdrRule, "vercel.json must define explicit /feed.xml headers");
  const hdrMap = Object.fromEntries(feedHdrRule.headers.map((h) => [h.key.toLowerCase(), h.value]));
  assert.strictEqual(hdrMap["content-type"], "application/rss+xml; charset=utf-8");
  assert.strictEqual(hdrMap["content-disposition"], "inline");
  assert.ok(!hdrMap["content-security-policy"], "No CSP header on /feed.xml");
  ok("vercel.json serves clean application/rss+xml headers for /feed.xml with zero CSP");

  // Core invariants: sitemap stays 239, api/ function count stays 10
  const sm = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.strictEqual(locs.length, 239, `Expected 239 sitemap URLs, got ${locs.length}`);
  const apiFns = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
  assert.strictEqual(apiFns.length, 10, `Expected 10 deployable API functions, got ${apiFns.length}`);
  ok("Sitemap stays 239 URLs and deployable api/ function count stays 10 (static file, no new API fn)");

  console.log(`\nALL ${passed} RSS FEED TESTS PASSED.`);
}

main();
