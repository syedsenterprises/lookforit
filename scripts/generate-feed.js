#!/usr/bin/env node
/**
 * Generates static RSS 2.0 feed at /feed.xml (no API function added).
 * Sources:
 *  - Latest indexed articles under articles/<slug>/index.html (sorted by datePublished desc)
 *  - Newly added/verified indexed AI tools from api/_mcp_data.json ordered by sitemap.xml recency
 *
 * Strictly excludes all protected/noindex pages and emits clean RFC 2822 UTC dates.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SITE_URL = "https://lookforit.xyz";
const FEED_URL = `${SITE_URL}/feed.xml`;
const FEED_TITLE = "LookForIt — Monday AI Tool Launches";
const FEED_DESC =
  "Latest AI tool guides and newly verified AI tool listings from LookForIt. Launch AI tools free every Monday. Zero fake ratings.";

const MAX_ARTICLES = 20;
const MAX_TOOLS = 15;

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&hellip;/g, "…")
    .replace(/&rsquo;/g, "’")
    .replace(/&lsquo;/g, "‘")
    .replace(/&rdquo;/g, "”")
    .replace(/&ldquo;/g, "“")
    .replace(/&middot;/g, "·")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cleanText(str) {
  return decodeHtmlEntities(str).replace(/\s+/g, " ").trim();
}

function cleanTitle(str) {
  return cleanText(str).replace(/\s*[—–|]\s*LookForIt(?:\.xyz)?\s*$/i, "");
}

function parseJsonLd(html) {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const parsed = [];
  for (const m of blocks) {
    try {
      const obj = JSON.parse(m[1]);
      if (Array.isArray(obj)) parsed.push(...obj);
      else parsed.push(obj);
    } catch (_) {
      // Ignore malformed JSON-LD blocks
    }
  }
  return parsed;
}

function toIsoDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = Date.parse(s + " UTC");
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return null;
}

function isoToRfc2822Utc(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid ISO date for RSS pubDate: ${isoDate}`);
  }
  return d.toUTCString().replace("GMT", "+0000");
}

function isNoindex(html) {
  return /<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html);
}

function loadArticles(sitemapLastmods) {
  const articlesDir = path.join(ROOT, "articles");
  const slugs = fs
    .readdirSync(articlesDir)
    .filter((d) => fs.existsSync(path.join(articlesDir, d, "index.html")));

  const articles = [];
  for (const slug of slugs) {
    const html = fs.readFileSync(path.join(articlesDir, slug, "index.html"), "utf8");
    if (isNoindex(html)) continue;

    const ldObjects = parseJsonLd(html);
    const articleLd = ldObjects.find((o) => o && /^(Article|BlogPosting|NewsArticle)$/i.test(String(o["@type"] || "")));

    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
    const ogDescMatch = html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
    const pubMetaMatch = html.match(/<meta[^>]*property=["']article:published_time["'][^>]*content=["']([^"']+)["']/i);

    const url = `${SITE_URL}/articles/${slug}/`;
    const dateIso =
      toIsoDate(articleLd && articleLd.datePublished) ||
      toIsoDate(pubMetaMatch && pubMetaMatch[1]) ||
      sitemapLastmods.get(url);

    if (!dateIso) continue;

    const title = cleanTitle((articleLd && articleLd.headline) || (titleMatch && titleMatch[1]) || slug);
    const description = cleanText(
      (articleLd && articleLd.description) ||
        (descMatch && descMatch[1]) ||
        (ogDescMatch && ogDescMatch[1]) ||
        title
    );

    articles.push({
      title,
      link: url,
      guid: url,
      dateIso,
      description,
      category: "Articles",
      sortType: 1,
      slug,
    });
  }

  articles.sort((a, b) => {
    if (a.dateIso !== b.dateIso) return b.dateIso.localeCompare(a.dateIso);
    return a.slug.localeCompare(b.slug);
  });

  return articles.slice(0, MAX_ARTICLES);
}

function loadNewlyAddedTools(sitemapToolOrder, sitemapLastmods) {
  const mcpData = JSON.parse(fs.readFileSync(path.join(ROOT, "api/_mcp_data.json"), "utf8"));
  const protectedSlugs = new Set(mcpData.protectedNoindexSlugs || []);
  const bySlug = new Map(mcpData.tools.map((t) => [t.slug, t]));

  // Pick the most recently added indexed tools from the tail of sitemap.xml order
  const ordered = [];
  for (let i = sitemapToolOrder.length - 1; i >= 0 && ordered.length < MAX_TOOLS; i--) {
    const slug = sitemapToolOrder[i];
    if (protectedSlugs.has(slug)) continue;
    const tool = bySlug.get(slug);
    if (!tool) continue;

    const fp = path.join(ROOT, "tools", slug, "index.html");
    if (!fs.existsSync(fp)) continue;
    const html = fs.readFileSync(fp, "utf8");
    if (isNoindex(html)) continue;

    const url = `${SITE_URL}/tools/${slug}/`;
    const dateIso = toIsoDate(tool.lastVerified) || sitemapLastmods.get(url);
    if (!dateIso) continue;

    const description = cleanText(tool.tagline || tool.description || `${tool.name} — verified AI tool listing on LookForIt.`);
    ordered.push({
      title: cleanText(`${tool.name} — ${tool.category || "AI Tool"}`),
      link: url,
      guid: url,
      dateIso,
      description,
      category: cleanText(tool.category || "AI Tools"),
      sortType: 0,
      slug,
    });
  }

  return ordered;
}

function main() {
  const smXml = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  const sitemapLastmods = new Map();
  const sitemapToolOrder = [];
  let maxSitemapDate = "";

  for (const m of smXml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = m[1];
    const loc = (block.match(/<loc>([^<]+)<\/loc>/) || [])[1];
    const lm = (block.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1];
    if (!loc) continue;
    const lmIso = toIsoDate(lm);
    if (lmIso) {
      sitemapLastmods.set(loc, lmIso);
      if (lmIso > maxSitemapDate) maxSitemapDate = lmIso;
    }
    const toolMatch = loc.match(/^https:\/\/lookforit\.xyz\/tools\/([^/]+)\/$/);
    if (toolMatch && toolMatch[1] !== "category") {
      sitemapToolOrder.push(toolMatch[1]);
    }
  }

  const tools = loadNewlyAddedTools(sitemapToolOrder, sitemapLastmods);
  const articles = loadArticles(sitemapLastmods);

  const items = [...tools, ...articles].sort((a, b) => {
    if (a.dateIso !== b.dateIso) return b.dateIso.localeCompare(a.dateIso);
    if (a.sortType !== b.sortType) return a.sortType - b.sortType;
    return a.slug.localeCompare(b.slug);
  });

  const maxItemDate = items.reduce((acc, it) => (it.dateIso > acc ? it.dateIso : acc), "");
  const buildDateIso = maxSitemapDate > maxItemDate ? maxSitemapDate : maxItemDate;
  const lastBuildDate = isoToRfc2822Utc(buildDateIso);

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(FEED_TITLE)}</title>`,
    `    <link>${escapeXml(`${SITE_URL}/`)}</link>`,
    `    <description>${escapeXml(FEED_DESC)}</description>`,
    "    <language>en</language>",
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(FEED_URL)}" rel="self" type="application/rss+xml" />`,
  ];

  for (const item of items) {
    lines.push("    <item>");
    lines.push(`      <title>${escapeXml(item.title)}</title>`);
    lines.push(`      <link>${escapeXml(item.link)}</link>`);
    lines.push(`      <guid isPermaLink="true">${escapeXml(item.guid)}</guid>`);
    lines.push(`      <pubDate>${escapeXml(isoToRfc2822Utc(item.dateIso))}</pubDate>`);
    lines.push(`      <description>${escapeXml(item.description)}</description>`);
    if (item.category) {
      lines.push(`      <category>${escapeXml(item.category)}</category>`);
    }
    lines.push("    </item>");
  }

  lines.push("  </channel>");
  lines.push("</rss>");
  lines.push("");

  const outPath = path.join(ROOT, "feed.xml");
  fs.writeFileSync(outPath, lines.join("\n"), "utf8");
  console.log(
    `Generated ${path.relative(ROOT, outPath)} with ${items.length} items (${tools.length} newly added tools, ${articles.length} latest articles); lastBuildDate=${lastBuildDate}`
  );
}

main();
