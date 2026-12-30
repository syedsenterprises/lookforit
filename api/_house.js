// Single source of truth for the 5 Syeds Enterprises house listings shown on
// the homepage, the founder account (@syedsenterprises) Dashboard → My Tools,
// public profile (/u/syedsenterprises/), and product pages (/p/<slug>/).
// Rules:
//   - Zero duplicate DB records, zero queue-status/pricing/URL changes.
//   - Zero fake upvotes, followers, or analytics.
//   - Always labelled "From Syeds Enterprises" (never "Sponsored" or paid "Verified").
const { isFounder } = require("./_lib");

const FOUNDER_USERNAME = "syedsenterprises";

const HOUSE_LISTINGS = [
  {
    ref: "HOUSE-SEOFORGE",
    slug: "seoforge",
    name: "SEOForge",
    url: "https://seoforge.syedsenterprises.org/",
    listingUrl: "/tools/seoforge/",
    tagline: "19 lightweight SEO tools — site audits, Google PageSpeed checks, keyword ideas, and link rel verification.",
    description: "19 lightweight SEO tools — site audits, Google PageSpeed checks, keyword ideas, and link rel verification. Free tier; Pro $9/mo, Agency $29/mo.",
    category: "SEO",
    pricing: "Free tier · Pro $9/mo",
    pathLabel: "From Syeds Enterprises",
    status: "From Syeds Enterprises",
    logo: "/assets/img/logos/seoforge.png",
    launchDate: "",
    username: FOUNDER_USERNAME,
    isHouse: true,
    isStatic: true,
    featured: false,
    sponsored: false,
    verified: false,
  },
  {
    ref: "HOUSE-FRAUD",
    slug: "fraud-checker",
    name: "Fraud Checker",
    url: "https://fraud.syedsenterprises.org/",
    listingUrl: "https://fraud.syedsenterprises.org/",
    tagline: "Free scam shield built for India: check suspicious messages, links, apps, calls, UPI IDs/QR codes, and screenshots in 14 Indian languages.",
    description: "Free scam shield built for India: check suspicious messages, links, apps, calls, UPI IDs/QR codes, and screenshots in 14 Indian languages.",
    category: "Security",
    pricing: "Free",
    pathLabel: "From Syeds Enterprises",
    status: "From Syeds Enterprises",
    logo: "/assets/img/logos/fraud-checker.png",
    launchDate: "",
    username: FOUNDER_USERNAME,
    isHouse: true,
    isStatic: true,
    featured: false,
    sponsored: false,
    verified: false,
  },
  {
    ref: "HOUSE-BADGE",
    slug: "lookforit-badge",
    name: "LookForIt Badge Launch",
    url: "https://lookforit.xyz/badge/",
    listingUrl: "/badge/",
    tagline: "Free $0 Monday launch queue for makers who place the Featured on LookForIt badge in their site footer.",
    description: "Free $0 Monday launch queue for makers who place the Featured on LookForIt badge in their site footer. Manual review by Syeds Enterprises.",
    category: "Launch",
    pricing: "$0 with badge",
    pathLabel: "From Syeds Enterprises",
    status: "From Syeds Enterprises",
    logo: "/assets/img/logos/lookforit-badge.png",
    launchDate: "",
    username: FOUNDER_USERNAME,
    isHouse: true,
    isStatic: true,
    featured: false,
    sponsored: false,
    verified: false,
  },
  {
    ref: "HOUSE-SE",
    slug: "syeds-enterprises",
    name: "Syeds Enterprises",
    url: "https://syedsenterprises.org/",
    listingUrl: "https://syedsenterprises.org/",
    tagline: "One-founder software studio in Hyderabad, India behind LookForIt, SEOForge, Fraud Checker, Web3User, and open-source projects built in public.",
    description: "One-founder software studio in Hyderabad, India behind LookForIt, SEOForge, Fraud Checker, Web3User, and open-source projects built in public.",
    category: "Studio",
    pricing: "Studio hub",
    pathLabel: "From Syeds Enterprises",
    status: "From Syeds Enterprises",
    logo: "/assets/img/logos/syeds-enterprises.png",
    launchDate: "",
    username: FOUNDER_USERNAME,
    isHouse: true,
    isStatic: true,
    featured: false,
    sponsored: false,
    verified: false,
  },
  {
    ref: "HOUSE-WEB3USER",
    slug: "web3user",
    name: "Web3User",
    url: "https://web3user.tech/",
    listingUrl: "https://web3user.tech/",
    tagline: "In development (21% production-ready — not for production yet). Off-chain policy checks for ERC-20 transfers using Ed25519-signed witnesses across EVM chains.",
    description: "In development (21% production-ready — not for production yet). Off-chain policy checks for ERC-20 transfers using Ed25519-signed witnesses across EVM chains.",
    category: "Web3",
    pricing: "In development",
    pathLabel: "From Syeds Enterprises",
    status: "From Syeds Enterprises",
    logo: "/assets/img/logos/web3user.png",
    launchDate: "",
    username: FOUNDER_USERNAME,
    isHouse: true,
    isStatic: true,
    featured: false,
    sponsored: false,
    verified: false,
  },
];

const HOUSE_LOGO_BY_SLUG = Object.fromEntries(HOUSE_LISTINGS.map((h) => [h.slug, h.logo]));

function isSeededFounderAccount(username, userObj) {
  return String(username || "").toLowerCase() === FOUNDER_USERNAME && isFounder(userObj);
}

function getHouseListingBySlug(slug) {
  const clean = String(slug || "").toLowerCase().trim();
  const found = HOUSE_LISTINGS.find((h) => h.slug === clean);
  return found ? Object.assign({}, found) : null;
}

/**
 * Merge the 5 house listings into a founder's tools list, deduped by slug.
 * Existing DB submissions keep precedence without modifying their URLs, pricing, or status;
 * if an existing submission lacks a logo, attach the matching house logo.
 */
function mergeFounderHouseTools(existingList) {
  const existing = Array.isArray(existingList) ? existingList : [];
  const enrichedExisting = existing.map((item) => {
    if (!item || item.logo) return item;
    const hLogo = HOUSE_LOGO_BY_SLUG[String(item.slug || "").toLowerCase()];
    return hLogo ? Object.assign({}, item, { logo: hLogo }) : item;
  });
  const seen = new Set(enrichedExisting.map((item) => String((item && item.slug) || "").toLowerCase()).filter(Boolean));
  const additions = HOUSE_LISTINGS
    .filter((h) => !seen.has(h.slug))
    .map((h) => Object.assign({}, h));
  return enrichedExisting.concat(additions);
}

module.exports = {
  FOUNDER_USERNAME,
  HOUSE_LISTINGS,
  HOUSE_LOGO_BY_SLUG,
  isSeededFounderAccount,
  getHouseListingBySlug,
  mergeFounderHouseTools,
};
