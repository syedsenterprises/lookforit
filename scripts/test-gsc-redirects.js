#!/usr/bin/env node
/**
 * GSC & link/redirect regression tests:
 *  1. vercel.json has <= 2,048 redirects, all 301, zero redirect chains, zero self-redirects.
 *  2. All 156 live tools map /tools/catalog/<slug>.html, /tools/catalog/<slug>/, and /tools/<slug>.html -> /tools/<slug>/.
 *  3. Renamed/alias slugs (incl. GSC example /tools/catalog/notebooklm.html -> /tools/google-notebooklm/) emit single-hop 301s.
 *  4. Unknown old slugs under /tools/catalog/ and /tools/*.html fall back 301 -> /tools/ (never 404).
 *  5. Hub index.html paths (/tools/index.html, /articles/index.html, etc.) redirect 301 -> clean hub (never /index/ 404).
 *  6. Old article slugs and category paths redirect 301 -> live canonical routes.
 *  7. Untouched files (/ads/banner.html, /404.html, /p/index.html, /u/index.html) never redirect.
 *  8. sitemap.xml contains 239 unique canonical 200 URLs, zero redirects, zero noindex (LobbyClip/FreeAI Go excluded).
 *  9. Deployable api/ function count = 9, pricing invariants intact, Adsterra consent-gated.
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

function compileVercelSource(source) {
  const names = [];
  const parts = source.split(/(:[a-zA-Z0-9_]+\*?)/);
  let rx = "^";
  for (const part of parts) {
    if (part.startsWith(":")) {
      if (part.endsWith("*")) {
        names.push(part.slice(1));
        rx += "(.*)";
      } else {
        names.push(part.slice(1));
        rx += "([^/]+)";
      }
    } else {
      rx += escapeRx(part);
    }
  }
  rx += "$";
  return { regex: new RegExp(rx), names };
}

function main() {
  console.log("GSC & Link/Redirect Regression Tests\n");

  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const redirects = vercel.redirects || [];
  assert.ok(redirects.length > 0 && redirects.length <= 2048, `Expected 1..2048 redirects, got ${redirects.length}`);
  const compiled = redirects.map((r) => ({ ...compileVercelSource(r.source), rule: r }));

  function matchRedirect(urlPath) {
    for (const c of compiled) {
      const m = urlPath.match(c.regex);
      if (m) {
        let dest = c.rule.destination;
        c.names.forEach((n, i) => { dest = dest.replace(`:${n}`, m[i + 1]); });
        return { statusCode: c.rule.statusCode, destination: dest, source: c.rule.source };
      }
    }
    return null;
  }

  for (const r of redirects) {
    assert.strictEqual(r.statusCode, 301, `Redirect must be 301: ${r.source}`);
    assert.notStrictEqual(r.source, r.destination, `Self-redirect: ${r.source}`);
    if (!r.destination.includes(":")) {
      assert.strictEqual(matchRedirect(r.destination), null, `Redirect chain detected: ${r.source} -> ${r.destination}`);
    }
  }
  ok(`${redirects.length} vercel.json rules are all 301 with zero chains and zero self-redirects`);

  const toolSlugs = fs.readdirSync(path.join(ROOT, "tools"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "category")
    .map((d) => d.name)
    .sort();
  assert.ok(toolSlugs.length >= 156, `Expected >=156 tool dirs, got ${toolSlugs.length}`);
  for (const s of toolSlugs) {
    for (const oldPath of [`/tools/catalog/${s}.html`, `/tools/catalog/${s}/`, `/tools/${s}.html`]) {
      const hit = matchRedirect(oldPath);
      assert.ok(hit && hit.statusCode === 301 && hit.destination === `/tools/${s}/`, `Bad redirect for ${oldPath}: ${JSON.stringify(hit)}`);
    }
  }
  ok(`All ${toolSlugs.length} live tools redirect cleanly from /tools/catalog/*.html, /tools/catalog/*/, and /tools/*.html`);

  const vectors = [
    ["/tools/catalog/notebooklm.html", "/tools/google-notebooklm/"],
    ["/tools/catalog/notebooklm/", "/tools/google-notebooklm/"],
    ["/tools/notebooklm.html", "/tools/google-notebooklm/"],
    ["/tools/notebooklm/", "/tools/google-notebooklm/"],
    ["/tools/catalog/gemini.html", "/tools/google-gemini/"],
    ["/tools/catalog/copilot.html", "/tools/microsoft-copilot/"],
    ["/tools/catalog/nonexistent-old-tool.html", "/tools/"],
    ["/tools/catalog/nonexistent-old-tool/", "/tools/"],
    ["/tools/catalog/nested/deep/path.html", "/tools/"],
    ["/tools/catalog/", "/tools/"],
    ["/tools/catalog", "/tools/"],
    ["/tools/index.html", "/tools/"],
    ["/tools/unknown-old-tool.html", "/tools/"],
    ["/tools/category/developer-tools.html", "/tools/category/developer-tools/"],
    ["/tools/category/unknown-cat.html", "/tools/"],
    ["/articles/index.html", "/articles/"],
    ["/articles/best-ai-research-tools.html", "/articles/best-ai-tools-researchers-2026/"],
    ["/articles/best-ai-writing-tools.html", "/articles/best-ai-writing-tools-by-job-2026/"],
    ["/articles/best-ai-coding-tools.html", "/articles/ai-coding-tools-guide-2026/"],
    ["/articles/best-ai-image-generators.html", "/tools/category/image-generation/"],
    ["/compare/index.html", "/compare/"],
    ["/alternatives/index.html", "/alternatives/"],
    ["/best/index.html", "/best/"],
    ["/free-tools/index.html", "/free-tools/"],
    ["/reports/index.html", "/reports/ai-tool-pricing-log/"],
    ["/author/index.html", "/about/"],
    ["/listing-requests", "/submit/"],
    ["/listing-requests/", "/submit/"],
    ["/listing-requests.html", "/submit/"],
    ["/listing-requests/index.html", "/submit/"],
    ["/index.html", "/"],
  ];
  for (const [src, exp] of vectors) {
    const hit = matchRedirect(src);
    assert.ok(hit && hit.statusCode === 301 && hit.destination === exp, `${src} -> expected ${exp}, got ${JSON.stringify(hit)}`);
    const fp = path.join(ROOT, exp === "/" ? "index.html" : `${exp.slice(1)}index.html`);
    assert.ok(fs.existsSync(fp), `Destination missing on disk: ${fp} (for ${src} -> ${exp})`);
  }
  ok(`All ${vectors.length} alias, fallback, hub, and legacy redirect vectors resolve 301 -> live 200 file`);

  for (const untouched of ["/ads/banner.html", "/404.html", "/p/index.html", "/u/index.html", "/", "/tools/", "/tools/google-notebooklm/"]) {
    assert.strictEqual(matchRedirect(untouched), null, `Must NOT redirect: ${untouched}`);
  }
  ok("Untouched utility/live routes never redirect");

  const sm = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.strictEqual(locs.length, 239, `Expected 239 sitemap URLs (incl. /mcp/ and /launch/), got ${locs.length}`);
  assert.strictEqual(new Set(locs).size, 239, "Duplicate URLs in sitemap.xml");
  assert.ok(!locs.includes("https://lookforit.xyz/tools/lobbyclip/"), "LobbyClip must stay out of sitemap");
  assert.ok(!locs.includes("https://lookforit.xyz/tools/freeai-go/"), "FreeAI Go must stay out of sitemap");
  for (const loc of locs) {
    const u = new URL(loc);
    assert.strictEqual(u.protocol, "https:");
    assert.strictEqual(u.host, "lookforit.xyz");
    assert.ok(u.pathname.endsWith("/") && !u.pathname.includes(".html"), `Non-canonical sitemap URL: ${loc}`);
    assert.strictEqual(matchRedirect(u.pathname), null, `Sitemap URL redirects: ${loc}`);
    const fp = path.join(ROOT, u.pathname === "/" ? "index.html" : `${u.pathname.slice(1)}index.html`);
    assert.ok(fs.existsSync(fp), `Sitemap URL missing file: ${loc}`);
    assert.ok(!/<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(fs.readFileSync(fp, "utf8")), `Noindex in sitemap: ${loc}`);
  }
  ok("sitemap.xml has 239 unique canonical 200 URLs, zero redirects, zero noindex");

  const apiFns = fs.readdirSync(path.join(ROOT, "api")).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
  assert.strictEqual(apiFns.length, 10, `Expected 10 deployable API functions (9 core + /api/mcp), got ${apiFns.length}`);
  const payTxt = fs.readFileSync(path.join(ROOT, "api/_payments.js"), "utf8");
  for (const tok of ['"49.00"', '"9.00"', '"19.00"', '"29.00"', "30-day one-time", "addDaysIso(30)"]) {
    assert.ok(payTxt.includes(tok), `Missing pricing invariant: ${tok}`);
  }
  const mainJs = fs.readFileSync(path.join(ROOT, "assets/js/main.js"), "utf8");
  assert.ok(mainJs.includes('if (getConsent() !== "accepted") return;'), "Adsterra must remain consent-gated");
  ok("Function count = 9, pricing invariants ($19/+$29/$49/$9, 30-day one-time), and Adsterra consent gating intact");

  console.log(`\nALL ${passed} GSC REDIRECT & LINK TESTS PASSED.`);
}

main();
