#!/usr/bin/env node
/**
 * Builds LookForIt.xyz Milestone 10 high-value SEO traffic pages:
 *   - /compare/ (hub + 10 Tool A vs Tool B pages)
 *   - /alternatives/ (hub + 8 Best Alternatives to X pages)
 *   - /best/ (hub + 6 audience/use-case curated guides)
 *
 * Strictly extracts REAL facts (pricing, URLs, descriptions, features, tradeoffs)
 * from tools/<slug>.html — NEVER invents prices, ratings, reviews, or claims.
 * Preserves Concept C design, Adsterra slot injection (via main.js), Syeds Enterprises
 * branding, and existing URLs. Updates sitemap.xml cleanly.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SITE = "https://lookforit.xyz";
const UPDATED_LABEL = "December 29, 2026";
const UPDATED_ISO = "2026-12-29";
const ASSET_VER = "9";

function esc(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function stripTags(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&middot;|&#183;/g, "·")
    .replace(/&rarr;/g, "→")
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&rdquo;|&ldquo;/g, '"')
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/\s+/g, " ")
    .trim();
}

function loadTool(slug) {
  const file = path.join(ROOT, "tools", slug + ".html");
  if (!fs.existsSync(file)) throw new Error("Missing real tool file: " + slug);
  const h = fs.readFileSync(file, "utf8");

  const name = stripTags((h.match(/<h1>([\s\S]*?)<\/h1>/) || [])[1] || slug);
  const tagline = stripTags((h.match(/<p class="lede">([\s\S]*?)<\/p>/) || [])[1] || "");
  const catLink = h.match(/<strong>Category:<\/strong>\s*<a href="([^"]+)">([^<]+)<\/a>/);
  const category = catLink ? stripTags(catLink[2]) : "AI Tool";
  const categoryUrl = catLink ? catLink[1] : "/tools/";
  const officialUrl = ((h.match(/<strong>Official website:<\/strong>\s*<a href="([^"]+)"/) || [])[1] || "").trim();
  const pricing = stripTags((h.match(/<strong>Pricing:<\/strong>\s*([^<]+)/) || [])[1] || "Check official website for current pricing.");
  const logo = ((h.match(/<img class="tool-logo" src="([^"]+)"/) || [])[1] || "").trim();

  const whatSec = (h.match(/<h2>What it does<\/h2>([\s\S]*?)<\/section>/) || [])[1] || "";
  const whatParas = Array.from(whatSec.matchAll(/<p(?:\s+class="(?!form-note)[^"]*")?>([\s\S]*?)<\/p>/g))
    .map((m) => stripTags(m[1]))
    .filter((t) => t && !/LookForIt does not rate tools/i.test(t));

  const featSec = (h.match(/<h2>Key features<\/h2>([\s\S]*?)<\/section>/) || [])[1] || "";
  const features = Array.from(featSec.matchAll(/<li>([\s\S]*?)<\/li>/g))
    .map((m) => stripTags(m[1]))
    .filter(Boolean);

  const whoSec = (h.match(/<h2>Who it'?s for<\/h2>([\s\S]*?)<\/section>/) || [])[1] || "";
  const whoItsFor = stripTags((whoSec.match(/<p>([\s\S]*?)<\/p>/) || [])[1] || "");

  const watchSec = (h.match(/<h2>What stands out[\s\S]*?<\/h2>([\s\S]*?)<\/section>/) || [])[1] || "";
  const standsOut = Array.from(watchSec.matchAll(/<p>([\s\S]*?)<\/p>/g))
    .map((m) => stripTags(m[1]).replace(/^(what stands out|what to watch for)\s*:\s*/i, "").trim())
    .filter(Boolean);

  const hasFreePlan = /\bfree\b/i.test(pricing) && !/^no free plan/i.test(pricing);
  const shortPrice = pricing.length > 90 ? pricing.split(";").slice(0, 2).join("; ").trim() : pricing;

  return {
    slug,
    url: "/tools/" + slug + ".html",
    name,
    tagline,
    category,
    categoryUrl,
    officialUrl,
    pricing,
    shortPrice,
    hasFreePlan,
    logo,
    whatParas,
    features,
    whoItsFor,
    standsOut,
  };
}

function officialBtn(t, cls) {
  if (!t.officialUrl) return "";
  return `<a class="button ${cls || "primary"}" href="${esc(t.officialUrl)}" target="_blank" rel="noopener noreferrer">Visit ${esc(t.name)} &#8599;</a> `;
}

function officialInline(t) {
  if (!t.officialUrl) return `<a href="${esc(t.url)}">LookForIt listing</a>`;
  return `<a href="${esc(t.url)}">LookForIt listing</a> &middot; <a href="${esc(t.officialUrl)}" target="_blank" rel="noopener noreferrer">Official site &#8599;</a>`;
}

function layoutShell({ title, description, canonicalPath, breadcrumbs, jsonLd, bodyHtml }) {
  const canonical = SITE + canonicalPath;
  const ldTags = (jsonLd || []).map((obj) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`).join("\n");
  const crumbHtml = (breadcrumbs || []).map((b, i, arr) =>
    i === arr.length - 1
      ? esc(b.name)
      : `<a href="${esc(b.url)}">${esc(b.name)}</a>`
  ).join(" › ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<script>(function(){document.documentElement.classList.add("js");try{var t=localStorage.getItem("lookforit-theme");if(t==="dark"){document.documentElement.setAttribute("data-theme","dark");}}catch(e){}})();</script>
<title>${esc(title)}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
<link rel="manifest" href="/site.webmanifest" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
<meta name="theme-color" content="#f6f4f0" />
<meta name="author" content="Syed Shahed" />
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${esc(canonical)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:type" content="article" />
<meta property="og:url" content="${esc(canonical)}" />
<meta property="og:site_name" content="LookForIt" />
<meta property="og:image" content="${SITE}/assets/img/og-default.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${SITE}/assets/img/og-default.png" />
<link rel="stylesheet" href="/assets/css/style.css?v=${ASSET_VER}" />
${ldTags}
</head>
<body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="site-header">
  <div class="header-inner">
    <a class="logo" href="/" aria-label="LookForIt.xyz Home"><span class="logo-mark" aria-hidden="true">L</span><span>LookForIt<span class="logo-tld">.xyz</span></span></a>
    <nav class="site-nav" aria-label="Main">
      <a href="/tools/">AI Tools</a>
      <a href="/free-tools/">Free Tools</a>
      <a href="/articles/">Articles</a>
      <a href="/faq.html">FAQ</a>
    </nav>
    <div class="header-actions">
      <button type="button" id="open-search-btn" class="header-search-trigger" aria-label="Search tools and articles">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <span class="search-label">Search</span>
        <kbd>&#8984;K</kbd>
      </button>
      <button type="button" id="theme-toggle" class="theme-toggle" aria-label="Switch to dark mode" aria-pressed="false"></button>
      <a class="header-submit" href="/submit/">Submit Tool</a>
      <button type="button" id="nav-toggle" class="nav-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="nav-drawer">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      </button>
    </div>
  </div>
</header>
<div id="nav-drawer-backdrop" class="nav-drawer-backdrop"></div>
<aside id="nav-drawer" class="nav-drawer" aria-hidden="true" aria-label="Mobile menu">
  <div class="nav-drawer-head">
    <span class="logo"><span class="logo-mark" aria-hidden="true">L</span><span>LookForIt<span class="logo-tld">.xyz</span></span></span>
    <button type="button" id="nav-drawer-close" class="nav-drawer-close" aria-label="Close menu">&times;</button>
  </div>
  <a href="/">Home</a>
  <a href="/tools/">AI Tools (91)</a>
  <a href="/free-tools/">Free Browser Tools (20)</a>
  <a href="/compare/">Comparisons</a>
  <a href="/alternatives/">Alternatives</a>
  <a href="/best/">Best AI Tools</a>
  <a href="/articles/">Articles &amp; Guides</a>
  <a href="/search.html">Search</a>
  <a href="/queue/">Launch Queue</a>
  <a href="/faq.html">FAQ</a>
  <a href="/about.html">About</a>
  <a href="/contact.html">Contact</a>
  <a class="drawer-cta" href="/submit/">Submit Your Tool — $0+</a>
  <div class="nav-drawer-foot">A publication of <strong>Syeds Enterprises</strong></div>
</aside>
<nav class="crumbs" aria-label="Breadcrumb">${crumbHtml}</nav>
<main id="main-content" class="page-wrap">
${bodyHtml}
</main>
<footer class="site-footer">
  <div class="footer-inner">
    <div>
      <div class="footer-brand">LookForIt<span>.xyz</span></div>
      <p>Discover manually reviewed AI tools, 20 private browser utilities, and practical guides — curated for real work by <strong style="color:#fff;">Syeds Enterprises</strong>.</p>
      <p><a href="#" class="js-email" data-email-user="syedsinterprises" data-email-domain="gmail.com">syedsinterprises [at] gmail.com</a></p>
    </div>
    <div>
      <h3>Explore</h3>
      <ul>
        <li><a href="/tools/">AI Tools</a></li>
        <li><a href="/compare/">Comparisons</a></li>
        <li><a href="/alternatives/">Alternatives</a></li>
        <li><a href="/best/">Best Guides</a></li>
        <li><a href="/free-tools/">Free Tools</a></li>
        <li><a href="/articles/">Articles</a></li>
        <li><a href="/search.html">Search</a></li>
      </ul>
    </div>
    <div>
      <h3>Makers &amp; Company</h3>
      <ul>
        <li><a href="/submit/">Submit Tool</a></li>
        <li><a href="/queue/">Launch Queue</a></li>
        <li><a href="/badge/">Launch Badge</a></li>
        <li><a href="/launches/">Launch Board</a></li>
        <li><a href="/signup/">Maker Profile</a></li>
        <li><a href="/guest-post/">Guest Post</a></li>
        <li><a href="/about.html">About</a></li>
        <li><a href="/contact.html">Contact</a></li>
        <li><a href="/faq.html">FAQ</a></li>
      </ul>
    </div>
    <div>
      <h3>Legal &amp; Ventures</h3>
      <ul>
        <li><a href="/privacy-policy.html">Privacy Policy</a></li>
        <li><a href="/terms.html">Terms</a></li>
        <li><a href="/refund.html">Refund Policy</a></li>
        <li><a href="/disclaimer.html">Disclaimer</a></li>
        <li><a href="/dmca.html">DMCA</a></li>
      </ul>
      <div class="footer-ventures">
        <strong>Syeds Enterprises</strong>
        <a href="https://syedsenterprises.org">Syeds Enterprises</a> &middot;
        <a href="https://www.estatepath.online">Estate Path</a> &middot;
        <a href="https://seoforge.syedsenterprises.org/">SEOForge</a> &middot;
        <a href="https://www.letusassume.in">Let Us Assume</a> &middot;
        <a href="https://github.com/syedsenterprises">GitHub</a>
      </div>
    </div>
  </div>
  <div class="footer-bottom">
    <span>&copy; 2026 LookForIt.xyz &middot; Syeds Enterprises. All rights reserved.</span>
    <span>Last updated ${UPDATED_LABEL}</span>
  </div>
</footer>
<button id="to-top" aria-label="Back to top">&uarr;</button>
<script src="/assets/js/main.js?v=${ASSET_VER}" defer></script>
</body>
</html>
`;
}

function crumbLd(items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: SITE + it.url,
    })),
  };
}

function logoHtml(t) {
  return t.logo
    ? `<img class="seo-tool-logo" src="${esc(t.logo)}" alt="${esc(t.name)} logo" width="38" height="38" loading="lazy" />`
    : "";
}

/* ----------------------------------------------------------------------
   Curated High-Value SEO Page Definitions (Quality over Quantity!)
   ---------------------------------------------------------------------- */
const COMPARISONS = [
  { slug: "chatgpt-vs-claude", a: "chatgpt", b: "claude", angle: "Two leading general AI assistants compared side by side on real features, plans, writing, coding, and limits." },
  { slug: "cursor-vs-github-copilot", a: "cursor", b: "github-copilot", angle: "Compare an AI-native code editor against GitHub's integrated coding assistant on pricing, plans, and workflows." },
  { slug: "cursor-vs-windsurf", a: "cursor", b: "windsurf", angle: "Side-by-side factual comparison of two AI-first code editors — features, pricing tiers, and who each suits best." },
  { slug: "claude-vs-google-gemini", a: "claude", b: "google-gemini", angle: "Compare Anthropic's Claude and Google Gemini across document work, coding, ecosystem integration, and real pricing." },
  { slug: "chatgpt-vs-perplexity", a: "chatgpt", b: "perplexity", angle: "General conversational assistant versus citation-focused AI search — real pricing, features, and use cases." },
  { slug: "midjourney-vs-ideogram", a: "midjourney", b: "ideogram", angle: "Compare two popular AI image generators on pricing plans, text rendering, visual control, and tradeoffs." },
  { slug: "midjourney-vs-adobe-firefly", a: "midjourney", b: "adobe-firefly", angle: "Independent image generation versus Adobe's Creative Cloud integrated workflow — honest pricing and feature facts." },
  { slug: "n8n-vs-zapier-ai", a: "n8n", b: "zapier-ai", angle: "Self-hosted open workflow automation versus managed cloud automation — real plans, limits, and technical tradeoffs." },
  { slug: "elevenlabs-vs-murf-ai", a: "elevenlabs", b: "murf-ai", angle: "Compare two AI voice platforms on real free tiers, paid plans, voice workflows, and studio capabilities." },
  { slug: "runway-vs-heygen", a: "runway", b: "heygen", angle: "Generative video creation versus AI avatar presenter videos — exact listed pricing and key feature differences." },
];

const ALTERNATIVES = [
  { slug: "chatgpt-alternatives", target: "chatgpt", alts: ["claude", "google-gemini", "perplexity", "grok", "deepseek", "mistral-ai"] },
  { slug: "claude-alternatives", target: "claude", alts: ["chatgpt", "google-gemini", "perplexity", "deepseek", "mistral-ai", "microsoft-copilot"] },
  { slug: "cursor-alternatives", target: "cursor", alts: ["github-copilot", "windsurf", "codeium", "continue", "bolt-new", "blackbox-ai"] },
  { slug: "midjourney-alternatives", target: "midjourney", alts: ["ideogram", "adobe-firefly", "leonardo-ai", "dall-e", "stable-diffusion", "canva-ai"] },
  { slug: "perplexity-alternatives", target: "perplexity", alts: ["you-com", "consensus", "elicit", "phind", "chatgpt", "google-gemini"] },
  { slug: "notion-ai-alternatives", target: "notion-ai", alts: ["clickup-ai", "coda-ai", "airtable-ai", "gamma", "claude", "chatgpt"] },
  { slug: "elevenlabs-alternatives", target: "elevenlabs", alts: ["murf-ai", "speechify", "narakeet", "resemble-ai", "krisp", "suno"] },
  { slug: "zapier-ai-alternatives", target: "zapier-ai", alts: ["n8n", "make-com", "bardeen", "lindy"] },
];

const BEST_GUIDES = [
  {
    slug: "ai-tools-for-students",
    title: "Best AI Tools for Students (2026)",
    heading: "Best AI tools for students",
    metaDesc: "Manually reviewed AI tools useful for studying, research, reading PDFs, notes, and writing — real pricing, free plans, and zero fake ratings.",
    intro: "Practical AI tools that help with studying, literature reviews, PDF reading, grammar checks, and presentations — every listing links directly to its real pricing and official website.",
    tools: ["chatgpt", "claude", "google-gemini", "perplexity", "consensus", "elicit", "chatpdf", "grammarly", "gamma"],
    freeUtils: [
      { title: "Word Counter & Readability", url: "/free-tools/word-counter.html", desc: "Count words, characters, and reading time locally in your browser." },
      { title: "Text Diff Checker", url: "/free-tools/text-diff.html", desc: "Compare drafts side by side with zero uploads." },
      { title: "Prompt Builder", url: "/free-tools/prompt-builder.html", desc: "Structure clearer study and research prompts." },
    ],
    articles: [
      { title: "Best AI Research Tools", url: "/articles/best-ai-research-tools.html" },
      { title: "Best AI Note-Taking Apps (2026)", url: "/articles/best-ai-note-taking-apps-2026.html" },
    ],
    comparisons: ["chatgpt-vs-claude", "chatgpt-vs-perplexity"],
  },
  {
    slug: "ai-tools-for-marketing",
    title: "Best AI Tools for Marketing (2026)",
    heading: "Best AI tools for marketing",
    metaDesc: "Curated AI tools for SEO, copywriting, design, short video, and automation — real pricing and features reviewed by Syeds Enterprises.",
    intro: "Factual overview of AI tools marketers use for content briefs, SEO, social graphics, landing pages, avatars, and campaign workflows. Check official sites for current seat and credit terms.",
    tools: ["jasper", "copy-ai", "surfer-seo", "clearscope", "frase", "seoforge", "canva-ai", "heygen", "zapier-ai"],
    freeUtils: [
      { title: "Meta Tag Generator", url: "/free-tools/meta-tag-generator.html", desc: "Build SEO title, description, and Open Graph tags locally." },
      { title: "Word Counter & Readability", url: "/free-tools/word-counter.html", desc: "Check draft length and readability privately." },
      { title: "Color Contrast Checker", url: "/free-tools/contrast-checker.html", desc: "Verify WCAG contrast for campaign pages." },
    ],
    articles: [
      { title: "Best AI Writing Tools", url: "/articles/best-ai-writing-tools.html" },
      { title: "Best AI Image Generators", url: "/articles/best-ai-image-generators.html" },
    ],
    comparisons: ["n8n-vs-zapier-ai", "midjourney-vs-adobe-firefly"],
  },
  {
    slug: "ai-tools-for-developers",
    title: "Best AI Tools for Developers (2026)",
    heading: "Best AI tools for developers",
    metaDesc: "Manually reviewed AI coding editors, assistants, app builders, and workflow tools with real pricing tiers and honest tradeoffs.",
    intro: "Code editors, terminal/IDE assistants, UI generators, and self-hosted automation platforms checked against real documentation and pricing pages — no invented benchmarks or ratings.",
    tools: ["cursor", "github-copilot", "windsurf", "codeium", "continue", "bolt-new", "v0", "coderabbit", "n8n"],
    freeUtils: [
      { title: "JSON Formatter & Validator", url: "/free-tools/json-formatter.html", desc: "Pretty-print and validate JSON in your browser." },
      { title: "Regex Tester", url: "/free-tools/regex-tester.html", desc: "Test regular expressions locally with zero tracking." },
      { title: "AI Cost Calculator", url: "/free-tools/ai-cost-calculator.html", desc: "Estimate API token costs across models." },
    ],
    articles: [
      { title: "Best AI Coding Tools", url: "/articles/best-ai-coding-tools.html" },
      { title: "AI Agents Explained (2026)", url: "/articles/ai-agents-explained-2026.html" },
    ],
    comparisons: ["cursor-vs-github-copilot", "cursor-vs-windsurf", "n8n-vs-zapier-ai"],
  },
  {
    slug: "ai-tools-for-content-creators",
    title: "Best AI Tools for Content Creators (2026)",
    heading: "Best AI tools for content creators",
    metaDesc: "Curated AI tools for video, audio, voiceover, thumbnails, decks, and writing — factual pricing and feature summaries from LookForIt.",
    intro: "Tools creators actually use across scripting, editing, voiceover, visuals, music, and publishing — listed with real free tiers, paid starting prices, and honest caveats.",
    tools: ["descript", "elevenlabs", "suno", "canva-ai", "ideogram", "heygen", "runway", "capcut-ai", "gamma"],
    freeUtils: [
      { title: "Word Counter & Readability", url: "/free-tools/word-counter.html", desc: "Measure script length and estimated read time." },
      { title: "Prompt Builder", url: "/free-tools/prompt-builder.html", desc: "Draft reusable prompts for visuals and scripts." },
      { title: "Meta Tag Generator", url: "/free-tools/meta-tag-generator.html", desc: "Generate clean page and social metadata." },
    ],
    articles: [
      { title: "Best AI Video Generators", url: "/articles/best-ai-video-generators.html" },
      { title: "Best AI Audio & Voice Tools", url: "/articles/best-ai-voice-tools.html" },
    ],
    comparisons: ["elevenlabs-vs-murf-ai", "runway-vs-heygen", "midjourney-vs-ideogram"],
  },
  {
    slug: "ai-tools-for-video-editing",
    title: "Best AI Video Editing Tools (2026)",
    heading: "Best AI tools for video editing & generation",
    metaDesc: "Compare AI video generators, avatar presenters, and transcript-based editors with real pricing, credit models, and official links.",
    intro: "From text-based podcast/video editing to generative clips and AI presenters — each entry links to our manually reviewed listing with real free-plan and paid-tier details.",
    tools: ["runway", "heygen", "descript", "invideo-ai", "capcut-ai", "pika-labs", "fliki", "synthesia", "kling"],
    freeUtils: [
      { title: "Word Counter & Readability", url: "/free-tools/word-counter.html", desc: "Estimate voiceover script duration before rendering." },
      { title: "Meta Tag Generator", url: "/free-tools/meta-tag-generator.html", desc: "Write titles and descriptions for video pages." },
    ],
    articles: [
      { title: "Best AI Video Generators", url: "/articles/best-ai-video-generators.html" },
    ],
    comparisons: ["runway-vs-heygen"],
  },
  {
    slug: "free-ai-tools",
    title: "Best Free AI Tools (2026): Real Free Plans",
    heading: "Best free AI tools (real free plans)",
    metaDesc: "Honest directory of AI tools with genuine free tiers plus 20 private browser utilities that need zero sign-up or uploads.",
    intro: "Every tool below lists a genuine free plan or free open-source edition in our directory — always double-check usage limits on the official site before relying on a free tier.",
    tools: ["chatgpt", "claude", "google-gemini", "perplexity", "deepseek", "codeium", "n8n", "canva-ai", "elevenlabs"],
    freeUtils: [
      { title: "AI Cost Calculator", url: "/free-tools/ai-cost-calculator.html", desc: "Compare token pricing locally — no account required." },
      { title: "Password Generator", url: "/free-tools/password-generator.html", desc: "Generate strong random passwords privately." },
      { title: "CSV to JSON Converter", url: "/free-tools/csv-to-json.html", desc: "Convert spreadsheets to JSON entirely in your tab." },
      { title: "Base64 Encoder & Decoder", url: "/free-tools/base64-encoder.html", desc: "Encode and decode Base64 offline." },
    ],
    articles: [
      { title: "Free AI Tools Worth Using", url: "/articles/free-ai-tools-worth-using.html" },
    ],
    comparisons: ["chatgpt-vs-claude", "chatgpt-vs-perplexity", "n8n-vs-zapier-ai"],
  },
];

/* ----------------------------------------------------------------------
   Ensure Output Directories
   ---------------------------------------------------------------------- */
["compare", "alternatives", "best"].forEach((d) => {
  fs.mkdirSync(path.join(ROOT, d), { recursive: true });
});

const newSitemapUrls = [];
const createdPages = [];

/* ----------------------------------------------------------------------
   1. Generate /compare/<a-vs-b>.html + /compare/index.html
   ---------------------------------------------------------------------- */
for (const c of COMPARISONS) {
  const A = loadTool(c.a);
  const B = loadTool(c.b);
  const canonicalPath = `/compare/${c.slug}.html`;
  const baseCompTitle = `${A.name} vs ${B.name} (2026): Pricing & Features`;
  const title = baseCompTitle.length <= 60 ? baseCompTitle : `${A.name} vs ${B.name} (2026) | LookForIt`;
  const description = `Honest comparison of ${A.name} vs ${B.name} based on real official pricing, features, and tradeoffs. No fake ratings — updated ${UPDATED_LABEL}.`;
  const breadcrumbs = [
    { name: "Home", url: "/" },
    { name: "Comparisons", url: "/compare/" },
    { name: `${A.name} vs ${B.name}`, url: canonicalPath },
  ];

  const faqs = [
    {
      q: `Which is cheaper: ${A.name} or ${B.name}?`,
      a: `${A.name} lists: ${A.pricing} ${B.name} lists: ${B.pricing} Always confirm current prices and regional billing on each official site.`,
    },
    {
      q: `Do ${A.name} and ${B.name} offer free plans?`,
      a: `${A.name}: ${A.hasFreePlan ? "Yes, a free plan or free edition is listed." : "Check official site — no free plan is listed in our entry."} ${B.name}: ${B.hasFreePlan ? "Yes, a free plan or free edition is listed." : "Check official site — no free plan is listed in our entry."}`,
    },
    {
      q: `How does LookForIt verify these comparisons?`,
      a: `Every listing on LookForIt is manually reviewed by Syeds Enterprises using publicly available official documentation. We do not publish invented star ratings or paid bias.`,
    },
  ];

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: `${A.name} vs ${B.name} (2026)`,
      description,
      dateModified: UPDATED_ISO,
      author: { "@type": "Person", name: "Syed Shahed", url: SITE + "/about.html#author" },
      publisher: { "@type": "Organization", name: "Syeds Enterprises", url: "https://syedsenterprises.org/" },
      mainEntityOfPage: SITE + canonicalPath,
    },
    crumbLd(breadcrumbs),
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];

  const relatedComps = COMPARISONS.filter((x) => x.slug !== c.slug && (x.a === c.a || x.b === c.a || x.a === c.b || x.b === c.b)).slice(0, 4);
  const altLinks = ALTERNATIVES.filter((x) => x.target === c.a || x.target === c.b);

  const bodyHtml = `
<section class="reveal">
  <p class="eyebrow">Side-by-Side Comparison &middot; Updated ${UPDATED_LABEL}</p>
  <h1>${esc(A.name)} vs ${esc(B.name)}</h1>
  <p class="lede">${esc(c.angle)}</p>
  <p class="byline">By Syed Shahed &middot; Syeds Enterprises &middot; Last updated ${UPDATED_LABEL}</p>
  <div class="key-box">
    <p style="margin:0"><strong>Editorial standard:</strong> Every feature and price below comes directly from our manually reviewed listings for <a href="${esc(A.url)}">${esc(A.name)}</a> and <a href="${esc(B.url)}">${esc(B.name)}</a>. LookForIt does not publish fake star ratings or invented benchmarks.</p>
  </div>
</section>

<section class="reveal">
  <h2>Quick comparison table</h2>
  <div style="overflow-x:auto">
    <table class="seo-table">
      <thead><tr><th>Feature</th><th>${esc(A.name)}</th><th>${esc(B.name)}</th></tr></thead>
      <tbody>
        <tr><td><strong>Category</strong></td><td><a href="${esc(A.categoryUrl)}">${esc(A.category)}</a></td><td><a href="${esc(B.categoryUrl)}">${esc(B.category)}</a></td></tr>
        <tr><td><strong>Free tier listed</strong></td><td>${A.hasFreePlan ? "Yes" : "No free plan listed"}</td><td>${B.hasFreePlan ? "Yes" : "No free plan listed"}</td></tr>
        <tr><td><strong>Pricing (official)</strong></td><td>${esc(A.pricing)}</td><td>${esc(B.pricing)}</td></tr>
        <tr><td><strong>Best for</strong></td><td>${esc(A.whoItsFor || A.tagline)}</td><td>${esc(B.whoItsFor || B.tagline)}</td></tr>
        <tr><td><strong>Listing &amp; site</strong></td><td>${officialInline(A)}</td><td>${officialInline(B)}</td></tr>
      </tbody>
    </table>
  </div>
</section>

<section class="reveal">
  <div class="grid grid-half">
    <article class="card">
      <div style="display:flex;align-items:center;gap:0.65rem;margin-bottom:0.5rem">${logoHtml(A)}<h2 style="margin:0;font-size:1.35rem">${esc(A.name)}</h2></div>
      <p>${esc(A.whatParas[0] || A.tagline)}</p>
      ${A.features.length ? `<h3 style="margin-top:0.9rem">Key features</h3><ul>${A.features.slice(0, 5).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
      ${A.standsOut[0] ? `<p class="form-note" style="margin-top:0.75rem"><strong>What stands out:</strong> ${esc(A.standsOut[0])}</p>` : ""}
      ${A.standsOut[1] ? `<p class="form-note"><strong>Watch for:</strong> ${esc(A.standsOut[1])}</p>` : ""}
      <p style="margin-top:0.9rem">${officialBtn(A)}<a class="button ghost" href="${esc(A.url)}">Full listing</a></p>
    </article>
    <article class="card">
      <div style="display:flex;align-items:center;gap:0.65rem;margin-bottom:0.5rem">${logoHtml(B)}<h2 style="margin:0;font-size:1.35rem">${esc(B.name)}</h2></div>
      <p>${esc(B.whatParas[0] || B.tagline)}</p>
      ${B.features.length ? `<h3 style="margin-top:0.9rem">Key features</h3><ul>${B.features.slice(0, 5).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
      ${B.standsOut[0] ? `<p class="form-note" style="margin-top:0.75rem"><strong>What stands out:</strong> ${esc(B.standsOut[0])}</p>` : ""}
      ${B.standsOut[1] ? `<p class="form-note"><strong>Watch for:</strong> ${esc(B.standsOut[1])}</p>` : ""}
      <p style="margin-top:0.9rem">${officialBtn(B)}<a class="button ghost" href="${esc(B.url)}">Full listing</a></p>
    </article>
  </div>
</section>

<section class="reveal">
  <h2>Which should you choose?</h2>
  <div class="grid grid-half">
    <article class="card"><h3>Choose ${esc(A.name)} if&hellip;</h3><p>${esc(A.whoItsFor || A.tagline)}</p></article>
    <article class="card"><h3>Choose ${esc(B.name)} if&hellip;</h3><p>${esc(B.whoItsFor || B.tagline)}</p></article>
  </div>
  <p class="form-note" style="margin-top:0.75rem">Pricing and features change frequently. Always verify final plan details on the official websites before purchasing.</p>
</section>

<section class="reveal" style="max-width:860px">
  <h2>Frequently asked questions</h2>
  ${faqs.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("\n  ")}
</section>

<section class="reveal">
  <h2>Explore more</h2>
  <div class="cat-links">
    <a href="/compare/">All comparisons</a>
    ${altLinks.map((x) => `<a href="/alternatives/${esc(x.slug)}.html">${esc(loadTool(x.target).name)} alternatives</a>`).join("")}
    ${relatedComps.map((x) => `<a href="/compare/${esc(x.slug)}.html">${esc(loadTool(x.a).name)} vs ${esc(loadTool(x.b).name)}</a>`).join("")}
    <a href="${esc(A.categoryUrl)}">More ${esc(A.category)} tools</a>
    <a href="/tools/">All 91 indexed AI tools</a>
  </div>
</section>`;

  fs.writeFileSync(path.join(ROOT, "compare", c.slug + ".html"), layoutShell({ title, description, canonicalPath, breadcrumbs, jsonLd, bodyHtml }), "utf8");
  newSitemapUrls.push(SITE + canonicalPath);
  createdPages.push(canonicalPath);
}

// /compare/index.html hub
{
  const canonicalPath = "/compare/";
  const breadcrumbs = [{ name: "Home", url: "/" }, { name: "Comparisons", url: canonicalPath }];
  const bodyHtml = `
<section class="reveal">
  <p class="eyebrow">Side-by-Side Guides &middot; Updated ${UPDATED_LABEL}</p>
  <h1>AI Tool Comparisons</h1>
  <p class="lede">Honest head-to-head comparisons built strictly from our manually reviewed directory data — real pricing, real features, zero fake star ratings.</p>
  <p class="byline">By Syed Shahed &middot; Syeds Enterprises &middot; Last updated ${UPDATED_LABEL}</p>
</section>
<section class="reveal">
  <div class="grid">
    ${COMPARISONS.map((c) => {
      const A = loadTool(c.a), B = loadTool(c.b);
      return `<article class="card"><h3><a href="/compare/${esc(c.slug)}.html">${esc(A.name)} vs ${esc(B.name)}</a></h3><p>${esc(c.angle)}</p><p class="form-note"><a href="/compare/${esc(c.slug)}.html">Read comparison &rarr;</a></p></article>`;
    }).join("\n    ")}
  </div>
</section>
<section class="reveal">
  <h2>More discovery hubs</h2>
  <div class="cat-links">
    <a href="/alternatives/">Tool Alternatives</a>
    <a href="/best/">Best AI Tools by Use Case</a>
    <a href="/tools/">Full 91 AI Tools Directory</a>
    <a href="/free-tools/">20 Free Browser Utilities</a>
  </div>
</section>`;
  fs.writeFileSync(path.join(ROOT, "compare", "index.html"), layoutShell({
    title: "AI Tool Comparisons (2026) | LookForIt",
    description: "Compare top AI tools side by side on real pricing, features, and honest tradeoffs. Manually reviewed by Syeds Enterprises.",
    canonicalPath,
    breadcrumbs,
    jsonLd: [crumbLd(breadcrumbs)],
    bodyHtml,
  }), "utf8");
  newSitemapUrls.push(SITE + canonicalPath);
  createdPages.push(canonicalPath);
}

/* ----------------------------------------------------------------------
   2. Generate /alternatives/<slug>.html + /alternatives/index.html
   ---------------------------------------------------------------------- */
for (const a of ALTERNATIVES) {
  const T = loadTool(a.target);
  const alts = a.alts.map(loadTool);
  const canonicalPath = `/alternatives/${a.slug}.html`;
  const baseAltTitle = `${T.name} Alternatives (2026): Free & Paid | LookForIt`;
  const title = baseAltTitle.length <= 60 ? baseAltTitle : `${T.name} Alternatives (2026) | LookForIt`;
  const description = `Compare ${alts.length} real alternatives to ${T.name} (${alts.slice(0, 3).map((x) => x.name).join(", ")}) with official pricing and tradeoffs. Updated ${UPDATED_LABEL}.`;
  const breadcrumbs = [
    { name: "Home", url: "/" },
    { name: "Alternatives", url: "/alternatives/" },
    { name: `${T.name} Alternatives`, url: canonicalPath },
  ];

  const faqs = [
    {
      q: `What are the top alternatives to ${T.name}?`,
      a: `Based on our manually reviewed directory, notable alternatives to ${T.name} include ${alts.map((x) => x.name).join(", ")}.`,
    },
    {
      q: `Are there free alternatives to ${T.name}?`,
      a: (() => {
        const free = alts.filter((x) => x.hasFreePlan).map((x) => x.name);
        return free.length
          ? `Yes — these alternatives currently list a free plan or free edition: ${free.join(", ")}. Always confirm current limits on the official website.`
          : `Check each tool's official website for current trials or free tiers.`;
      })(),
    },
  ];

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `Best ${T.name} Alternatives (2026)`,
      numberOfItems: alts.length,
      itemListElement: alts.map((x, idx) => ({
        "@type": "ListItem",
        position: idx + 1,
        name: x.name,
        url: SITE + x.url,
      })),
    },
    crumbLd(breadcrumbs),
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];

  const relComps = COMPARISONS.filter((x) => x.a === a.target || x.b === a.target);

  const bodyHtml = `
<section class="reveal">
  <p class="eyebrow">Alternatives Guide &middot; Updated ${UPDATED_LABEL}</p>
  <h1>Best ${esc(T.name)} alternatives</h1>
  <p class="lede">Real alternatives to <a href="${esc(T.url)}">${esc(T.name)}</a> from the LookForIt directory — real pricing, official links, and honest tradeoffs with zero fake ratings.</p>
  <p class="byline">By Syed Shahed &middot; Syeds Enterprises &middot; Last updated ${UPDATED_LABEL}</p>
  <div class="key-box">
    <p style="margin:0"><strong>Reference tool — ${esc(T.name)}:</strong> ${esc(T.tagline)}<br>
    <strong>Listed pricing:</strong> ${esc(T.pricing)} &middot; ${officialInline(T)}</p>
  </div>
</section>

<section class="reveal">
  <h2>Quick comparison</h2>
  <div style="overflow-x:auto">
    <table class="seo-table">
      <thead><tr><th>Tool</th><th>Category</th><th>Free tier</th><th>Listed pricing</th></tr></thead>
      <tbody>
        ${alts.map((x) => `<tr><td><a href="${esc(x.url)}"><strong>${esc(x.name)}</strong></a></td><td>${esc(x.category)}</td><td>${x.hasFreePlan ? "Yes" : "Paid / check site"}</td><td>${esc(x.shortPrice)}</td></tr>`).join("\n        ")}
      </tbody>
    </table>
  </div>
</section>

<section class="reveal">
  <h2>Detailed look at each alternative</h2>
  <div style="display:flex;flex-direction:column;gap:1rem">
    ${alts.map((x, idx) => `<article class="card">
      <div style="display:flex;align-items:center;gap:0.65rem;flex-wrap:wrap;margin-bottom:0.4rem">
        ${logoHtml(x)}
        <h3 style="margin:0;font-size:1.15rem">${idx + 1}. <a href="${esc(x.url)}">${esc(x.name)}</a></h3>
        <span class="feed-cat-tag">${esc(x.category)}</span>
      </div>
      <p>${esc(x.whatParas[0] || x.tagline)}</p>
      <p class="form-note" style="margin-top:0.55rem"><strong>Pricing:</strong> ${esc(x.pricing)}</p>
      ${x.features.length ? `<ul>${x.features.slice(0, 3).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
      ${x.standsOut[1] ? `<p class="form-note"><strong>Watch for:</strong> ${esc(x.standsOut[1])}</p>` : ""}
      <p style="margin-top:0.7rem">${officialBtn(x)}<a class="button ghost" href="${esc(x.url)}">View listing</a></p>
    </article>`).join("\n    ")}
  </div>
</section>

<section class="reveal" style="max-width:860px">
  <h2>Frequently asked questions</h2>
  ${faqs.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("\n  ")}
</section>

<section class="reveal">
  <h2>Explore more</h2>
  <div class="cat-links">
    <a href="/alternatives/">All alternatives guides</a>
    ${relComps.map((c) => `<a href="/compare/${esc(c.slug)}.html">${esc(loadTool(c.a).name)} vs ${esc(loadTool(c.b).name)}</a>`).join("")}
    <a href="${esc(T.categoryUrl)}">All ${esc(T.category)} tools</a>
    <a href="/best/">Best AI tools guides</a>
  </div>
</section>`;

  fs.writeFileSync(path.join(ROOT, "alternatives", a.slug + ".html"), layoutShell({ title, description, canonicalPath, breadcrumbs, jsonLd, bodyHtml }), "utf8");
  newSitemapUrls.push(SITE + canonicalPath);
  createdPages.push(canonicalPath);
}

// /alternatives/index.html hub
{
  const canonicalPath = "/alternatives/";
  const breadcrumbs = [{ name: "Home", url: "/" }, { name: "Alternatives", url: canonicalPath }];
  const bodyHtml = `
<section class="reveal">
  <p class="eyebrow">Switch &amp; Compare &middot; Updated ${UPDATED_LABEL}</p>
  <h1>Best AI Tool Alternatives</h1>
  <p class="lede">Curated alternatives to the most searched AI tools — every entry comes straight from our verified directory with real pricing and honest notes.</p>
  <p class="byline">By Syed Shahed &middot; Syeds Enterprises &middot; Last updated ${UPDATED_LABEL}</p>
</section>
<section class="reveal">
  <div class="grid">
    ${ALTERNATIVES.map((a) => {
      const T = loadTool(a.target);
      return `<article class="card"><h3><a href="/alternatives/${esc(a.slug)}.html">${esc(T.name)} Alternatives</a></h3><p>${a.alts.length} reviewed alternatives including ${esc(a.alts.slice(0, 3).map((s) => loadTool(s).name).join(", "))}.</p><p class="form-note"><a href="/alternatives/${esc(a.slug)}.html">Explore alternatives &rarr;</a></p></article>`;
    }).join("\n    ")}
  </div>
</section>
<section class="reveal">
  <h2>More discovery hubs</h2>
  <div class="cat-links">
    <a href="/compare/">Tool Comparisons</a>
    <a href="/best/">Best AI Tools by Use Case</a>
    <a href="/tools/">Full 91 AI Tools Directory</a>
  </div>
</section>`;
  fs.writeFileSync(path.join(ROOT, "alternatives", "index.html"), layoutShell({
    title: "Best AI Tool Alternatives (2026) | LookForIt",
    description: "Explore manually reviewed alternatives to ChatGPT, Claude, Cursor, Midjourney, Perplexity, Notion AI, ElevenLabs, and Zapier AI.",
    canonicalPath,
    breadcrumbs,
    jsonLd: [crumbLd(breadcrumbs)],
    bodyHtml,
  }), "utf8");
  newSitemapUrls.push(SITE + canonicalPath);
  createdPages.push(canonicalPath);
}

/* ----------------------------------------------------------------------
   3. Generate /best/<slug>.html + /best/index.html
   ---------------------------------------------------------------------- */
for (const g of BEST_GUIDES) {
  const tools = g.tools.map(loadTool);
  const canonicalPath = `/best/${g.slug}.html`;
  const title = `${g.title} | LookForIt`;
  const breadcrumbs = [
    { name: "Home", url: "/" },
    { name: "Best Guides", url: "/best/" },
    { name: g.heading, url: canonicalPath },
  ];

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: g.title,
      description: g.metaDesc,
      numberOfItems: tools.length,
      itemListElement: tools.map((t, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: t.name,
        url: SITE + t.url,
      })),
    },
    crumbLd(breadcrumbs),
  ];

  const bodyHtml = `
<section class="reveal">
  <p class="eyebrow">Curated Guide &middot; Updated ${UPDATED_LABEL}</p>
  <h1>${esc(g.heading)}</h1>
  <p class="lede">${esc(g.intro)}</p>
  <p class="byline">By Syed Shahed &middot; Syeds Enterprises &middot; Last updated ${UPDATED_LABEL}</p>
</section>

<section class="reveal">
  <h2>At a glance</h2>
  <div style="overflow-x:auto">
    <table class="seo-table">
      <thead><tr><th>Tool</th><th>Category</th><th>Free tier</th><th>Listed pricing</th></tr></thead>
      <tbody>
        ${tools.map((t) => `<tr><td><a href="${esc(t.url)}"><strong>${esc(t.name)}</strong></a></td><td>${esc(t.category)}</td><td>${t.hasFreePlan ? "Yes" : "Paid / check site"}</td><td>${esc(t.shortPrice)}</td></tr>`).join("\n        ")}
      </tbody>
    </table>
  </div>
</section>

<section class="reveal">
  <h2>Reviewed picks</h2>
  <div style="display:flex;flex-direction:column;gap:1rem">
    ${tools.map((t, i) => `<article class="card">
      <div style="display:flex;align-items:center;gap:0.65rem;flex-wrap:wrap;margin-bottom:0.4rem">
        ${logoHtml(t)}
        <h3 style="margin:0;font-size:1.15rem">${i + 1}. <a href="${esc(t.url)}">${esc(t.name)}</a></h3>
        <span class="feed-cat-tag">${esc(t.category)}</span>
      </div>
      <p>${esc(t.whatParas[0] || t.tagline)}</p>
      <p class="form-note" style="margin-top:0.5rem"><strong>Pricing:</strong> ${esc(t.pricing)}</p>
      ${t.whoItsFor ? `<p class="form-note"><strong>Best for:</strong> ${esc(t.whoItsFor)}</p>` : ""}
      <p style="margin-top:0.7rem">${officialBtn(t)}<a class="button ghost" href="${esc(t.url)}">Full listing</a></p>
    </article>`).join("\n    ")}
  </div>
</section>

${g.freeUtils && g.freeUtils.length ? `<section class="reveal">
  <h2>Free browser utilities on LookForIt (no sign-up)</h2>
  <div class="grid">
    ${g.freeUtils.map((u) => `<article class="card"><h3><a href="${esc(u.url)}">${esc(u.title)}</a></h3><p>${esc(u.desc)}</p></article>`).join("\n    ")}
  </div>
</section>` : ""}

<section class="reveal">
  <h2>Related guides &amp; comparisons</h2>
  <div class="cat-links">
    ${(g.comparisons || []).map((cs) => {
      const cc = COMPARISONS.find((x) => x.slug === cs);
      return cc ? `<a href="/compare/${esc(cs)}.html">${esc(loadTool(cc.a).name)} vs ${esc(loadTool(cc.b).name)}</a>` : "";
    }).join("")}
    ${(g.articles || []).filter((ar) => fs.existsSync(path.join(ROOT, ar.url.replace(/^\//, "")))).map((ar) => `<a href="${esc(ar.url)}">${esc(ar.title)}</a>`).join("")}
    <a href="/best/">All best-tools guides</a>
    <a href="/tools/">All 91 indexed AI tools</a>
  </div>
</section>`;

  fs.writeFileSync(path.join(ROOT, "best", g.slug + ".html"), layoutShell({ title, description: g.metaDesc, canonicalPath, breadcrumbs, jsonLd, bodyHtml }), "utf8");
  newSitemapUrls.push(SITE + canonicalPath);
  createdPages.push(canonicalPath);
}

// /best/index.html hub
{
  const canonicalPath = "/best/";
  const breadcrumbs = [{ name: "Home", url: "/" }, { name: "Best Guides", url: canonicalPath }];
  const bodyHtml = `
<section class="reveal">
  <p class="eyebrow">By Audience &amp; Use Case &middot; Updated ${UPDATED_LABEL}</p>
  <h1>Best AI Tools by Use Case</h1>
  <p class="lede">Curated shortlists for students, marketers, developers, content creators, video editors, and anyone looking for genuine free tiers.</p>
  <p class="byline">By Syed Shahed &middot; Syeds Enterprises &middot; Last updated ${UPDATED_LABEL}</p>
</section>
<section class="reveal">
  <div class="grid">
    ${BEST_GUIDES.map((g) => `<article class="card"><h3><a href="/best/${esc(g.slug)}.html">${esc(g.title)}</a></h3><p>${esc(g.metaDesc)}</p><p class="form-note"><a href="/best/${esc(g.slug)}.html">Open guide &rarr;</a></p></article>`).join("\n    ")}
  </div>
</section>
<section class="reveal">
  <h2>More discovery hubs</h2>
  <div class="cat-links">
    <a href="/compare/">Tool Comparisons</a>
    <a href="/alternatives/">Tool Alternatives</a>
    <a href="/tools/">Full 91 AI Tools Directory</a>
    <a href="/free-tools/">20 Free Browser Utilities</a>
  </div>
</section>`;
  fs.writeFileSync(path.join(ROOT, "best", "index.html"), layoutShell({
    title: "Best AI Tools by Use Case (2026) | LookForIt",
    description: "Shortlists of manually reviewed AI tools for students, marketing, developers, content creators, video editing, and genuine free plans.",
    canonicalPath,
    breadcrumbs,
    jsonLd: [crumbLd(breadcrumbs)],
    bodyHtml,
  }), "utf8");
  newSitemapUrls.push(SITE + canonicalPath);
  createdPages.push(canonicalPath);
}

/* ----------------------------------------------------------------------
   4. Cross-link from individual top tool pages (idempotent marker!)
   ---------------------------------------------------------------------- */
const toolLinkMap = {};
function addToolLink(slug, href, label) {
  if (!toolLinkMap[slug]) toolLinkMap[slug] = [];
  if (!toolLinkMap[slug].some((x) => x.href === href)) toolLinkMap[slug].push({ href, label });
}
for (const c of COMPARISONS) {
  const A = loadTool(c.a), B = loadTool(c.b);
  addToolLink(c.a, `/compare/${c.slug}.html`, `${A.name} vs ${B.name}`);
  addToolLink(c.b, `/compare/${c.slug}.html`, `${A.name} vs ${B.name}`);
}
for (const a of ALTERNATIVES) {
  const T = loadTool(a.target);
  addToolLink(a.target, `/alternatives/${a.slug}.html`, `Best ${T.name} alternatives`);
}
let linkedToolsCount = 0;
for (const [slug, links] of Object.entries(toolLinkMap)) {
  const fp = path.join(ROOT, "tools", slug + ".html");
  let html = fs.readFileSync(fp, "utf8");
  const startMark = "<!-- lfi-seo-links:start -->";
  const endMark = "<!-- lfi-seo-links:end -->";
  const block = `${startMark}
<section class="reveal">
<h2>Comparisons &amp; alternatives</h2>
<div class="cat-links">
${links.map((l) => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join("\n")}
</div>
</section>
${endMark}`;
  if (html.includes(startMark) && html.includes(endMark)) {
    html = html.replace(new RegExp(startMark + "[\\s\\S]*?" + endMark), block);
  } else if (html.includes("<h2>Related tools</h2>")) {
    html = html.replace('<section class="reveal">\n<h2>Related tools</h2>', block + '\n<section class="reveal">\n<h2>Related tools</h2>');
  } else {
    continue;
  }
  fs.writeFileSync(fp, html, "utf8");
  linkedToolsCount++;
}

/* ----------------------------------------------------------------------
   5. Update sitemap.xml (idempotent — preserves all existing URLs!)
   ---------------------------------------------------------------------- */
const smPath = path.join(ROOT, "sitemap.xml");
let sm = fs.readFileSync(smPath, "utf8");
let addedToSitemap = 0;
const entries = [];
for (const loc of newSitemapUrls) {
  if (!sm.includes(`<loc>${loc}</loc>`)) {
    entries.push(`  <url>\n    <loc>${loc}</loc>\n    <lastmod>${UPDATED_ISO}</lastmod>\n  </url>`);
    addedToSitemap++;
  }
}
if (entries.length) {
  sm = sm.replace("</urlset>", entries.join("\n") + "\n</urlset>");
  fs.writeFileSync(smPath, sm, "utf8");
}

console.log(`Generated ${createdPages.length} SEO pages (compare: ${COMPARISONS.length + 1}, alternatives: ${ALTERNATIVES.length + 1}, best: ${BEST_GUIDES.length + 1}).`);
console.log(`Cross-linked ${linkedToolsCount} tool pages; added ${addedToSitemap} new URLs to sitemap.xml.`);
