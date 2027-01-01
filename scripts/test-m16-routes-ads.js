#!/usr/bin/env node
/**
 * Milestone 16 regression tests:
 *  1. Tool count sync: zero "153" tool-count claims remain.
 *  2. Adsterra allowlist: B2B routes never match; consumer content routes match.
 *  3. Legacy .html redirects: vercel.json emits HTTP 301 for every migrated .html path
 *     and never redirects /ads/banner.html or /404.html.
 *  4. Clean URL hygiene: sitemap.xml, llms.txt, search-index.json contain zero .html URLs.
 *  5. Function count remains 9.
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

function compileVercelRedirect(source) {
  const names = [];
  const escaped = source.replace(/[.+?^${}()|[\]\\]/g, (ch) => (ch === ":" ? ch : "\\" + ch));
  const rxStr = "^" + escaped.replace(/:([a-zA-Z0-9_]+)/g, (_, n) => {
    names.push(n);
    return "([^/]+)";
  }) + "$";
  return { regex: new RegExp(rxStr), names };
}

function matchRedirect(redirects, urlPath) {
  for (const r of redirects) {
    const { regex, names } = compileVercelRedirect(r.source);
    const m = urlPath.match(regex);
    if (m) {
      let dest = r.destination;
      names.forEach((n, i) => {
        dest = dest.replace(`:${n}`, m[i + 1]);
      });
      return { statusCode: r.statusCode, destination: dest, rule: r.source };
    }
  }
  return null;
}

function main() {
  console.log("Milestone 16 — Entity sync, B2B ad-free routes & clean URLs\n");

  // 1. Tool count sync: zero word-boundary "153" claims (exclude SVG path coordinates)
  const grep153 = execSync("git grep -n -w '153' -- ':!*.svg' ':!scripts/test-m16-routes-ads.js' || true", { cwd: ROOT, encoding: "utf8" }).trim();
  assert.strictEqual(grep153, "", `Found stale "153" references:\n${grep153}`);
  ok('Zero word-boundary "153" tool-count claims remain in repo');

  // 2. Adsterra consumer allowlist check extracted directly from assets/js/main.js
  const mainJs = fs.readFileSync(path.join(ROOT, "assets/js/main.js"), "utf8");
  const fnMatch = mainJs.match(/function isConsumerAdRoute\(pathname\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, "isConsumerAdRoute() must exist in assets/js/main.js");
  // eslint-disable-next-line no-new-func
  const isConsumerAdRoute = new Function("pathname", fnMatch[0].replace(/^function isConsumerAdRoute\(pathname\)\s*\{/, "").replace(/\}$/, ""));

  const b2bRoutes = [
    "/",
    "/launches/",
    "/submit/",
    "/dashboard/",
    "/badge/",
    "/login/",
    "/signup/",
    "/guest-post/",
    "/queue/",
    "/verify/",
    "/admin/",
    "/control-secret-path/",
    "/p/example/",
    "/u/syed/",
    "/community/",
    "/about/",
    "/contact/",
    "/privacy-policy/",
    "/terms/",
    "/refund/",
  ];
  for (const route of b2bRoutes) {
    assert.strictEqual(isConsumerAdRoute(route), false, `B2B/non-consumer route must NOT show Adsterra: ${route}`);
  }
  const consumerRoutes = [
    "/articles/",
    "/articles/ai-agents-explained-2026/",
    "/free-tools/",
    "/free-tools/word-counter/",
    "/earn-online/",
    "/compare/chatgpt-vs-claude/",
    "/alternatives/chatgpt-alternatives/",
    "/best/best-ai-writing-tools/",
    "/resources/",
    "/reports/ai-tool-pricing-log/",
    "/tools/",
    "/tools/chatgpt/",
    "/tools/category/coding/",
  ];
  for (const route of consumerRoutes) {
    assert.strictEqual(isConsumerAdRoute(route), true, `Consumer route SHOULD be eligible for consent-gated Adsterra: ${route}`);
  }
  assert.ok(mainJs.includes('if (getConsent() !== "accepted") return;'), "startAds() must stay gated on accepted consent");
  ok(`isConsumerAdRoute() blocks all ${b2bRoutes.length} B2B/non-content routes and allows all ${consumerRoutes.length} consumer routes (consent-gated)`);

  // 3. vercel.json 301 redirect coverage for all migrated .html paths
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const redirects = vercel.redirects || [];
  assert.ok(redirects.length >= 21, "Expected at least 21 redirect rules in vercel.json");
  for (const r of redirects) {
    assert.strictEqual(r.statusCode, 301, `Redirect ${r.source} must use statusCode 301`);
  }

  // Test every old .html file from origin/main HEAD~? -> compare against current index.html files
  const tracked = execSync("git ls-files '*.html' '**/*.html'", { cwd: ROOT, encoding: "utf8" })
    .trim()
    .split("\n")
    .filter(Boolean);
  const migratedOldPaths = tracked
    .filter((f) => f.endsWith("/index.html"))
    .map((f) => f.slice(0, -"/index.html".length))
    .filter((dir) => {
      // Only sections that previously had .html files (plus root pages)
      const rootPages = new Set([
        "about", "contact", "disclaimer", "dmca", "earn-online",
        "faq", "privacy-policy", "refund", "resources", "search", "terms",
      ]);
      if (rootPages.has(dir)) return true;
      return /^(alternatives|articles|best|compare|free-tools|tools\/category|tools)\/[^/]+/.test(dir);
    });

  let checkedRedirects = 0;
  for (const dir of migratedOldPaths) {
    const oldUrl = `/${dir}.html`;
    const expectedDest = `/${dir}/`;
    const hit = matchRedirect(redirects, oldUrl);
    assert.ok(hit, `No 301 redirect rule matches legacy URL: ${oldUrl}`);
    assert.strictEqual(hit.statusCode, 301, `Expected 301 for ${oldUrl}`);
    assert.strictEqual(hit.destination, expectedDest, `Wrong destination for ${oldUrl}: got ${hit.destination}, expected ${expectedDest}`);
    checkedRedirects++;
  }
  const indexHit = matchRedirect(redirects, "/index.html");
  assert.deepStrictEqual(indexHit && { statusCode: indexHit.statusCode, destination: indexHit.destination }, { statusCode: 301, destination: "/" });
  assert.strictEqual(matchRedirect(redirects, "/ads/banner.html"), null, "/ads/banner.html must NOT be redirected");
  assert.strictEqual(matchRedirect(redirects, "/404.html"), null, "/404.html must NOT be redirected");
  assert.strictEqual(matchRedirect(redirects, "/tools/chatgpt/"), null, "Clean URL /tools/chatgpt/ must NOT be redirected");
  assert.strictEqual(matchRedirect(redirects, "/about/"), null, "Clean URL /about/ must NOT be redirected");
  ok(`All ${checkedRedirects} migrated legacy .html URLs + /index.html emit exact 301 to clean trailing-slash URLs; /ads/banner.html & /404.html untouched`);

  // 4. sitemap.xml, llms.txt, search-index.json zero .html URLs
  for (const meta of ["sitemap.xml", "llms.txt", "search-index.json"]) {
    const content = fs.readFileSync(path.join(ROOT, meta), "utf8");
    assert.ok(!/\.html\b/.test(content), `${meta} must not contain any .html URLs`);
  }
  const sitemapXml = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  const locs = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.strictEqual(locs.length, 239, `Expected 239 sitemap URLs (incl. /mcp/ and /launch/), got ${locs.length}`);
  assert.strictEqual(locs.filter((u) => u.includes(".html")).length, 0);
  ok("sitemap.xml (239 URLs), llms.txt, and search-index.json contain zero .html URLs");

  // 5. Adsterra iframe file untouched & present
  assert.ok(fs.existsSync(path.join(ROOT, "ads/banner.html")), "ads/banner.html must stay in place");
  ok("ads/banner.html preserved in place");

  // 6. Serverless function count stays 9
  const apiFns = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
  assert.strictEqual(apiFns.length, 10, `Expected 10 deployable API functions (9 core + /api/mcp), got ${apiFns.length}`);
  ok(`Deployable api/ function count = ${apiFns.length}`);

  console.log(`\nALL ${passed} MILESTONE 16 TESTS PASSED.`);
}

main();
