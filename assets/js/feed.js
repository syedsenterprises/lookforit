/* ==========================================================================
   LookForIt.xyz — Concept C Discovery Feed Controller
   Reads /search-index.json (91 indexed tools + 57 articles) + /api/board/
   for live paid Sponsored / Verified status and launch winners.
   No fake Featured badges, no unconditional Verified badges on 3P tools.
   ========================================================================== */
(function () {
  "use strict";

  var LOGOS = {
    "adobe-firefly": "/assets/img/logos/adobe-firefly.png",
    "bolt-new": "/assets/img/logos/bolt-new.svg",
    "canva-ai": "/assets/img/logos/canva-ai.png",
    "chatgpt": "/assets/img/logos/chatgpt.png",
    "claude": "/assets/img/logos/claude.png",
    "codeium": "/assets/img/logos/codeium.png",
    "copy-ai": "/assets/img/logos/copy-ai.png",
    "cursor": "/assets/img/logos/cursor.png",
    "dall-e": "/assets/img/logos/dall-e.svg",
    "deepseek": "/assets/img/logos/deepseek.png",
    "descript": "/assets/img/logos/descript.png",
    "elevenlabs": "/assets/img/logos/elevenlabs.png",
    "figma-ai": "/assets/img/logos/figma-ai.png",
    "fraud-checker": "/assets/img/logos/fraud-checker.png",
    "gamma": "/assets/img/logos/gamma.png",
    "github-copilot": "/assets/img/logos/github-copilot.png",
    "google-gemini": "/assets/img/logos/google-gemini.png",
    "grammarly": "/assets/img/logos/grammarly.png",
    "grok": "/assets/img/logos/grok.svg",
    "heygen": "/assets/img/logos/heygen.png",
    "ideogram": "/assets/img/logos/ideogram.png",
    "invideo-ai": "/assets/img/logos/invideo-ai.png",
    "jasper": "/assets/img/logos/jasper.png",
    "leonardo-ai": "/assets/img/logos/leonardo-ai.png",
    "llama-3": "/assets/img/logos/llama-3.png",
    "lookforit-badge": "/assets/img/logos/lookforit-badge.png",
    "midjourney": "/assets/img/logos/midjourney.png",
    "mistral-ai": "/assets/img/logos/mistral-ai.png",
    "murf-ai": "/assets/img/logos/murf-ai.png",
    "n8n": "/assets/img/logos/n8n.png",
    "notion-ai": "/assets/img/logos/notion-ai.svg",
    "perplexity": "/assets/img/logos/perplexity.svg",
    "pika-labs": "/assets/img/logos/pika-labs.png",
    "runway": "/assets/img/logos/runway.png",
    "seoforge": "/assets/img/logos/seoforge.png?v=2",
    "stable-diffusion": "/assets/img/logos/stable-diffusion.png",
    "suno": "/assets/img/logos/suno.png",
    "surfer-seo": "/assets/img/logos/surfer-seo.png",
    "syeds-enterprises": "/assets/img/logos/syeds-enterprises.png",
    "synthesia": "/assets/img/logos/synthesia.png",
    "v0": "/assets/img/logos/v0.svg",
    "web3user": "/assets/img/logos/web3user.png",
    "windsurf": "/assets/img/logos/windsurf.png",
    "zapier-ai": "/assets/img/logos/zapier-ai.png"
  };

  var MAX_FEATURED_SLOTS = 5;

  // Honest house slots filled ONLY when paid Featured slots (< 5) are open.
  // Always labelled "From Syeds Enterprises" — never "Sponsored" or "Featured".
  var HOUSE_SLOTS = [
    {
      slotType: "house",
      slug: "seoforge",
      title: "SEOForge",
      url: "https://seoforge.syedsenterprises.org/",
      external: true,
      secondaryUrl: "/tools/seoforge/",
      secondaryLabel: "View listing →",
      category: "SEO",
      logo: "/assets/img/logos/seoforge.png?v=2",
      monogram: "SF",
      metaLabel: "Free tier · Pro $9/mo",
      description: "19 lightweight SEO tools — site audits, Google PageSpeed checks, keyword ideas, and link rel verification. Free tier; Pro $9/mo, Agency $29/mo."
    },
    {
      slotType: "house",
      slug: "fraud-checker",
      title: "Fraud Checker",
      url: "https://fraud.syedsenterprises.org/",
      external: true,
      secondaryUrl: "https://fraud.syedsenterprises.org/",
      secondaryLabel: "Open Fraud Checker ↗",
      category: "Security",
      logo: "/assets/img/logos/fraud-checker.png",
      monogram: "FC",
      metaLabel: "Free",
      description: "Free scam shield built for India: check suspicious messages, links, apps, calls, UPI IDs/QR codes, and screenshots in 14 Indian languages."
    },
    {
      slotType: "house",
      slug: "lookforit-badge",
      title: "LookForIt Badge Launch",
      url: "/badge/",
      external: false,
      secondaryUrl: "/submit/",
      secondaryLabel: "Submit your tool →",
      category: "Launch",
      logo: "/assets/img/logos/lookforit-badge.png",
      monogram: "L",
      metaLabel: "$0 with badge",
      description: "Free $0 Monday launch queue for makers who place the Featured on LookForIt badge in their site footer. Manual review by Syeds Enterprises."
    },
    {
      slotType: "house",
      slug: "syeds-enterprises",
      title: "Syeds Enterprises",
      url: "https://syedsenterprises.org/",
      external: true,
      secondaryUrl: "https://syedsenterprises.org/",
      secondaryLabel: "Visit studio hub ↗",
      category: "Studio",
      logo: "/assets/img/logos/syeds-enterprises.png",
      monogram: "SE",
      metaLabel: "Studio hub",
      description: "One-founder software studio in Hyderabad, India behind LookForIt, SEOForge, Fraud Checker, Web3User, and open-source projects built in public."
    },
    {
      slotType: "house",
      slug: "web3user",
      title: "Web3User",
      url: "https://web3user.tech/",
      external: true,
      secondaryUrl: "https://web3user.tech/",
      secondaryLabel: "View preview ↗",
      category: "Web3",
      logo: "/assets/img/logos/web3user.png",
      monogram: "W3",
      metaLabel: "In development",
      description: "In development (21% production-ready — not for production yet). Off-chain policy checks for ERC-20 transfers using Ed25519-signed witnesses across EVM chains."
    }
  ];

  var AVATAR_COLORS = ["#161614", "#c2410c", "#0f766e", "#374151", "#9a3412", "#1e3a5f", "#3f3f46", "#065f46", "#7c2d12"];

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function slugFromUrl(url) {
    var m = String(url || "").match(/\/tools\/([^/]+?)(?:\.html)?\/?$/);
    return m ? m[1] : "";
  }

  function hashColor(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
  }

  function monogram(name) {
    var parts = String(name || "?").trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return String(name || "?").slice(0, 2).toUpperCase();
  }

  function isActivePaidFeatured(item, nowMs) {
    if (!item || item.isStatic || !(item.featured || item.sponsored)) return false;
    if (!item.featuredUntil) return true;
    var t = Date.parse(item.featuredUntil);
    return Number.isFinite(t) && t > nowMs;
  }

  function isActivePaidVerified(item, nowMs) {
    if (!item || item.isStatic) return false;
    if (typeof item.verifiedActive === "boolean") return item.verifiedActive;
    if (!item.verified) return false;
    if (!item.verifiedUntil) return true;
    var t = Date.parse(item.verifiedUntil);
    return Number.isFinite(t) && t > nowMs;
  }

  // Paid Sponsored listings ALWAYS come first (capped at 5); house slots fill remaining empty slots up to 5.
  function computeFeaturedSlots(paidItems) {
    var nowMs = Date.now();
    var seen = {};
    var paid = [];
    (paidItems || []).forEach(function (s) {
      if (!isActivePaidFeatured(s, nowMs)) return;
      var key = String(s.slug || s.name || "");
      if (!key || seen[key]) return;
      seen[key] = true;
      paid.push({
        slotType: "sponsored",
        slug: s.slug || "",
        title: s.name || s.slug || "Sponsored listing",
        url: "/p/" + encodeURIComponent(s.slug || "") + "/",
        external: false,
        secondaryUrl: "/p/" + encodeURIComponent(s.slug || "") + "/",
        secondaryLabel: "View listing →",
        category: s.category || "AI Tool",
        logo: LOGOS[s.slug] || null,
        monogram: monogram(s.name || "SP"),
        metaLabel: s.pricing || s.pricingLabel || "",
        description: s.tagline || "Paid Sponsored listing reviewed by Syeds Enterprises.",
        verified: isActivePaidVerified(s, nowMs)
      });
    });
    paid = paid.slice(0, MAX_FEATURED_SLOTS);
    var remaining = Math.max(0, MAX_FEATURED_SLOTS - paid.length);
    var house = HOUSE_SLOTS.slice(0, remaining);
    return { paid: paid, house: house, all: paid.concat(house) };
  }

  var BOOKED_MONDAYS = ["2027-01-04", "2027-01-11"];
  function isoDay(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function nextMonday(from) {
    var d = new Date(from || Date.now());
    d.setDate(d.getDate() + 7);
    while (d.getDay() !== 1 || BOOKED_MONDAYS.indexOf(isoDay(d)) !== -1) d.setDate(d.getDate() + 1);
    return d;
  }

  var openSlotEl = document.getElementById("next-open-monday");
  if (openSlotEl) {
    var m = nextMonday();
    openSlotEl.textContent = m.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  var streamEl = document.getElementById("discovery-stream");
  if (!streamEl) return;

  var chipsEl = document.getElementById("discovery-chips");
  var chipsWrap = document.getElementById("discovery-chips-wrap");
  var prevArrow = chipsWrap ? chipsWrap.querySelector(".chips-arrow-prev") : null;
  var nextArrow = chipsWrap ? chipsWrap.querySelector(".chips-arrow-next") : null;
  var countEl = document.getElementById("discovery-count");
  var moreBtn = document.getElementById("discovery-more");
  var searchForm = document.getElementById("hero-search");
  var searchInput = document.getElementById("hero-search-input");
  var railFeaturedEl = document.getElementById("rail-featured");

  var state = {
    entries: [],
    paidFeatured: [],
    verifiedSlugs: {},
    tab: "all",
    category: "All",
    query: "",
    limit: 12
  };

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function renderSlotCard(slot, isSpotlight) {
    var isSponsored = slot.slotType === "sponsored";
    var imgSize = isSpotlight ? 38 : 28;
    var avatar = slot.logo
      ? '<div class="feed-avatar has-logo"><img src="' + esc(slot.logo) + '" alt="" width="' + imgSize + '" height="' + imgSize + '" loading="lazy" /></div>'
      : '<div class="feed-avatar" style="background:' + hashColor(slot.title) + '">' + esc(slot.monogram || monogram(slot.title)) + "</div>";
    var linkAttrs = slot.external ? ' target="_blank" rel="noopener noreferrer"' : "";
    var badgeHtml = isSponsored
      ? '<span class="pill-featured"><span aria-hidden="true">\u2605</span> Sponsored</span>' + (slot.verified ? '<span class="pill-verified">\u2713 Verified</span>' : "")
      : '<span class="pill-house">From Syeds Enterprises</span>';
    var cardClass = (isSpotlight ? "feed-card feed-slot-spotlight " : "feed-card ") + (isSponsored ? "feed-sponsored" : "feed-house");
    var footLink = slot.secondaryUrl || slot.url;
    var footLabel = slot.secondaryLabel || (slot.external ? "Visit site ↗" : "View listing →");
    var footAttrs = (!slot.secondaryUrl && slot.external) ? ' target="_blank" rel="noopener noreferrer"' : "";

    if (isSpotlight) {
      var eyebrowText = isSponsored ? "Featured" : "Studio showcase";
      var metaHtml = '<span class="feed-cat-tag">' + esc(slot.category || "AI Tool") + "</span>" +
        (slot.metaLabel ? '<span class="feed-price-tag">' + esc(slot.metaLabel) + "</span>" : "");
      return (
        '<article class="' + cardClass + '">' +
          '<div class="feed-slot-ribbon">' +
            '<span class="feed-slot-eyebrow">' + eyebrowText + "</span>" +
            '<div class="feed-slot-badges">' + badgeHtml + "</div>" +
          "</div>" +
          '<div class="feed-card-top">' +
            avatar +
            '<div class="feed-body">' +
              '<div class="feed-title-row">' +
                '<h3><a href="' + esc(slot.url) + '"' + linkAttrs + ">" + esc(slot.title) + "</a></h3>" +
              "</div>" +
              '<p class="feed-desc">' + esc(slot.description) + "</p>" +
            "</div>" +
          "</div>" +
          '<div class="feed-card-foot">' +
            '<div class="feed-slot-meta">' + metaHtml + "</div>" +
            '<a class="feed-slot-cta" href="' + esc(footLink) + '"' + footAttrs + ">" + esc(footLabel) + "</a>" +
          "</div>" +
        "</article>"
      );
    }

    return (
      '<article class="' + cardClass + '">' +
        '<div class="feed-card-top">' +
          avatar +
          '<div class="feed-body">' +
            '<div class="feed-title-row">' +
              '<h3><a href="' + esc(slot.url) + '"' + linkAttrs + ">" + esc(slot.title) + "</a></h3>" +
              badgeHtml +
            "</div>" +
            '<p class="feed-desc">' + esc(slot.description) + "</p>" +
          "</div>" +
        "</div>" +
        '<div class="feed-card-foot">' +
          '<span class="feed-cat-tag">' + esc(slot.category || "AI Tool") + "</span>" +
          '<a class="feed-link" href="' + esc(footLink) + '"' + footAttrs + ">" + esc(footLabel) + "</a>" +
        "</div>" +
      "</article>"
    );
  }

  function renderToolCard(t) {
    var slug = slugFromUrl(t.url);
    var logo = LOGOS[slug];
    var isVerified = Boolean(state.verifiedSlugs[slug]);
    var avatar = logo
      ? '<div class="feed-avatar has-logo"><img src="' + logo + '" alt="" width="28" height="28" loading="lazy" /></div>'
      : '<div class="feed-avatar" style="background:' + hashColor(t.title) + '">' + esc(monogram(t.title)) + "</div>";

    return (
      '<article class="feed-card">' +
        '<div class="feed-card-top">' +
          avatar +
          '<div class="feed-body">' +
            '<div class="feed-title-row">' +
              '<h3><a href="' + esc(t.url) + '">' + esc(t.title) + "</a></h3>" +
              (isVerified ? '<span class="pill-verified">\u2713 Verified</span>' : "") +
            "</div>" +
            '<p class="feed-desc">' + esc(t.description) + "</p>" +
          "</div>" +
        "</div>" +
        '<div class="feed-card-foot">' +
          '<span class="feed-cat-tag">' + esc(t.category || "AI Tool") + "</span>" +
          '<a class="feed-link" href="' + esc(t.url) + '">View listing &rarr;</a>' +
        "</div>" +
      "</article>"
    );
  }

  function renderGuideCard(a) {
    return (
      '<article class="feed-card feed-guide">' +
        '<div class="eyebrow">Field Guide</div>' +
        '<h3><a href="' + esc(a.url) + '">' + esc(a.title) + "</a></h3>" +
        '<p class="feed-desc">' + esc(a.description) + "</p>" +
        '<div class="feed-card-foot">' +
          '<span class="feed-cat-tag">Article</span>' +
          '<a class="feed-link" href="' + esc(a.url) + '">Read guide &rarr;</a>' +
        "</div>" +
      "</article>"
    );
  }

  function renderSidebarFeatured() {
    if (!railFeaturedEl) return;
    var slots = computeFeaturedSlots(state.paidFeatured);
    var hasPaid = slots.paid.length > 0;
    var hasHouse = slots.house.length > 0;
    var heading = hasPaid ? "Featured Slots" : "From Syeds Enterprises";
    var badge = hasPaid && hasHouse ? "Sponsored &amp; House" : (hasPaid ? "Sponsored" : "House");
    var sub = hasPaid
      ? "Paid Featured listings take priority (5-slot cap). Empty slots show Syeds Enterprises products."
      : "No paid Featured slots active right now — showing our own products until makers book slots.";

    var itemsHtml = slots.all.map(function (slot) {
      var isSponsored = slot.slotType === "sponsored";
      var attrs = slot.external ? ' target="_blank" rel="noopener noreferrer"' : "";
      var icon = slot.logo
        ? '<img src="' + esc(slot.logo) + '" alt="" width="22" height="22" loading="lazy" />'
        : esc(slot.monogram || monogram(slot.title));
      var meta = isSponsored ? "Sponsored · " + (slot.category || "AI Tool") : "From Syeds Enterprises";
      return (
        '<a class="rail-item" href="' + esc(slot.url) + '"' + attrs + ">" +
          '<span class="rail-item-icon">' + icon + "</span>" +
          '<span class="rail-item-body">' +
            '<span class="rail-item-title">' + esc(slot.title) + "</span>" +
            '<span class="rail-item-meta">' + esc(meta) + "</span>" +
          "</span>" +
        "</a>"
      );
    }).join("");

    railFeaturedEl.innerHTML =
      '<div class="rail-card-head">' +
        "<h2>" + heading + "</h2>" +
        '<span class="rail-badge">' + badge + "</span>" +
      "</div>" +
      '<p class="rail-sub">' + esc(sub) + "</p>" +
      '<div class="rail-list">' + itemsHtml + "</div>";
  }

  function updateChipNav() {
    if (!chipsEl) return;
    var maxScroll = Math.max(0, chipsEl.scrollWidth - chipsEl.clientWidth);
    var hasOverflow = maxScroll > 1;
    var atStart = chipsEl.scrollLeft <= 1;
    var atEnd = chipsEl.scrollLeft >= maxScroll - 1;

    chipsEl.classList.toggle("more-start", hasOverflow && !atStart);
    chipsEl.classList.toggle("more-end", hasOverflow && !atEnd);

    if (prevArrow) {
      prevArrow.hidden = !hasOverflow;
      prevArrow.disabled = !hasOverflow || atStart;
    }
    if (nextArrow) {
      nextArrow.hidden = !hasOverflow;
      nextArrow.disabled = !hasOverflow || atEnd;
    }
  }

  function bindChipScrollInteractions() {
    if (!chipsEl) return;
    chipsEl.addEventListener("scroll", updateChipNav, { passive: true });
    window.addEventListener("resize", updateChipNav);

    if (typeof ResizeObserver === "function") {
      new ResizeObserver(updateChipNav).observe(chipsEl);
    }

    if (prevArrow) {
      prevArrow.addEventListener("click", function () {
        var step = Math.max(180, Math.round(chipsEl.clientWidth * 0.7));
        chipsEl.scrollBy({ left: -step, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      });
    }
    if (nextArrow) {
      nextArrow.addEventListener("click", function () {
        var step = Math.max(180, Math.round(chipsEl.clientWidth * 0.7));
        chipsEl.scrollBy({ left: step, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      });
    }

    // Shift + mouse wheel scrolls horizontally; trackpad horizontal deltaX works natively
    chipsEl.addEventListener("wheel", function (e) {
      if (e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        if (chipsEl.scrollWidth > chipsEl.clientWidth + 1) {
          chipsEl.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      }
    }, { passive: false });

    // Mouse drag-to-scroll (touch swipe remains 100% native)
    var dragging = false;
    var moved = false;
    var startX = 0;
    var startScroll = 0;
    var suppressClick = false;

    chipsEl.addEventListener("pointerdown", function (e) {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startScroll = chipsEl.scrollLeft;
    });
    window.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      var dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 5) {
        moved = true;
        chipsEl.classList.add("is-dragging");
      }
      if (moved) {
        chipsEl.scrollLeft = startScroll - dx;
      }
    });
    function endDrag() {
      if (!dragging) return;
      dragging = false;
      chipsEl.classList.remove("is-dragging");
      if (moved) {
        suppressClick = true;
        window.setTimeout(function () { suppressClick = false; }, 0);
      }
    }
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);

    chipsEl.addEventListener("click", function (e) {
      if (suppressClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressClick = false;
      }
    }, true);

    // Ensure keyboard-focused chip scrolls neatly into view away from edge fade
    chipsEl.addEventListener("focusin", function (e) {
      var target = e.target;
      if (target && target.classList && target.classList.contains("feed-chip")) {
        if (typeof target.scrollIntoView === "function") {
          target.scrollIntoView({
            behavior: prefersReducedMotion() ? "auto" : "smooth",
            block: "nearest",
            inline: "nearest"
          });
        }
      }
    });
  }

  function renderChips() {
    if (!chipsEl) return;
    var prevScroll = chipsEl.scrollLeft;
    var counts = { All: 0 };
    state.entries.forEach(function (e) {
      if (e.type !== "tool") return;
      counts.All++;
      var cat = e.category || "Other";
      counts[cat] = (counts[cat] || 0) + 1;
    });
    var ordered = Object.keys(counts).filter(function (k) { return k !== "All"; }).sort(function (a, b) {
      return counts[b] - counts[a] || a.localeCompare(b);
    });
    // Include ALL categories so chip counts sum to exactly All (91)
    var list = ["All"].concat(ordered);
    chipsEl.innerHTML = list.map(function (c) {
      var pressed = state.category === c ? "true" : "false";
      return '<button type="button" class="feed-chip" data-cat="' + esc(c) + '" aria-pressed="' + pressed + '">' +
        esc(c) + '<span class="chip-n">' + counts[c] + "</span></button>";
    }).join("");
    chipsEl.querySelectorAll(".feed-chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.category = btn.getAttribute("data-cat");
        state.limit = 12;
        if (state.tab === "guides") state.tab = "all";
        syncTabs();
        renderChips();
        renderStream();
        var active = chipsEl.querySelector('.feed-chip[data-cat="' + state.category.replace(/"/g, '\\"') + '"]');
        if (active && typeof active.scrollIntoView === "function") {
          active.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest", inline: "nearest" });
        }
      });
    });
    chipsEl.scrollLeft = prevScroll;
    requestAnimationFrame(updateChipNav);
  }

  function syncTabs() {
    document.querySelectorAll("[data-feed-tab]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-feed-tab") === state.tab ? "true" : "false");
    });
  }

  function renderStream() {
    var q = state.query.trim().toLowerCase();
    var slots = computeFeaturedSlots(state.paidFeatured);
    var slotSlugs = {};
    slots.all.forEach(function (s) { if (s.slug) slotSlugs[s.slug] = true; });

    var items = [];
    if (state.tab === "featured") {
      items = slots.all.filter(function (s) {
        if (state.category !== "All" && s.category !== state.category) return false;
        if (q) {
          var hay = ((s.title || "") + " " + (s.description || "") + " " + (s.category || "")).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      }).map(function (s) { return { kind: "slot", data: s }; });
    } else {
      var filtered = state.entries.filter(function (e) {
        if (state.tab === "guides") {
          if (e.type !== "article") return false;
        } else {
          if (e.type !== "tool" && e.type !== "article") return false;
        }
        if (state.category !== "All" && e.type === "tool" && e.category !== state.category) return false;
        if (state.category !== "All" && e.type === "article" && state.tab !== "guides") return false;
        if (q) {
          var hay = ((e.title || "") + " " + (e.description || "") + " " + (e.category || "") + " " + (e.keywords || []).join(" ")).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });

      if (state.tab === "all" && !q && state.category === "All") {
        var articles = [];
        var rest = [];
        filtered.forEach(function (e) {
          if (e.type === "article") {
            articles.push(e);
          } else {
            // Avoid rendering a duplicate SEOForge card when it already holds a house slot at the top
            if (slotSlugs[slugFromUrl(e.url)]) return;
            rest.push(e);
          }
        });
        slots.all.forEach(function (s) { items.push({ kind: "slot", data: s }); });
        var ai = 0;
        for (var i = 0; i < rest.length; i++) {
          items.push({ kind: "entry", data: rest[i] });
          if ((i + 1) % 5 === 0 && ai < articles.length) {
            items.push({ kind: "entry", data: articles[ai++] });
          }
        }
      } else {
        items = filtered.map(function (e) { return { kind: "entry", data: e }; });
      }
    }

    var shown = items.slice(0, state.limit);
    if (countEl) {
      if (state.tab === "featured") {
        var pCount = slots.paid.length;
        var hCount = slots.house.length;
        var detail = pCount > 0 && hCount > 0
          ? " (" + pCount + " Sponsored, " + hCount + " house)"
          : (pCount > 0 ? " (Sponsored)" : " (From Syeds Enterprises)");
        countEl.textContent = "Showing " + shown.length + " of " + items.length + detail;
      } else {
        countEl.textContent = "Showing " + shown.length + " of " + items.length;
      }
    }

    var isFeaturedTab = state.tab === "featured";
    streamEl.classList.toggle("is-featured-tab", isFeaturedTab);

    if (!shown.length) {
      streamEl.innerHTML = '<div class="empty-state"><p>No listings match your filter. <button type="button" class="button ghost" id="reset-feed-btn">Reset filters</button></p></div>';
      var rb = document.getElementById("reset-feed-btn");
      if (rb) rb.addEventListener("click", function () {
        state.category = "All"; state.query = ""; state.tab = "all"; state.limit = 12;
        if (searchInput) searchInput.value = "";
        syncTabs(); renderChips(); renderStream();
      });
    } else {
      streamEl.innerHTML = shown.map(function (item) {
        if (item.kind === "slot") return renderSlotCard(item.data, isFeaturedTab);
        return item.data.type === "article" ? renderGuideCard(item.data) : renderToolCard(item.data);
      }).join("");
    }

    if (moreBtn) {
      if (items.length > state.limit) {
        moreBtn.style.display = "inline-flex";
        moreBtn.textContent = "Load more (" + (items.length - state.limit) + " remaining)";
      } else {
        moreBtn.style.display = "none";
      }
    }
  }

  // Expose pure slot precedence helper for automated regression checks
  window.__lfiFeaturedSlots = computeFeaturedSlots;

  bindChipScrollInteractions();
  renderSidebarFeatured();

  document.querySelectorAll("[data-feed-tab]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.tab = btn.getAttribute("data-feed-tab");
      if (state.tab === "guides") state.category = "All";
      state.limit = 12;
      syncTabs();
      renderChips();
      renderStream();
    });
  });

  if (moreBtn) {
    moreBtn.addEventListener("click", function () {
      state.limit += 12;
      renderStream();
    });
  }

  if (searchForm && searchInput) {
    searchForm.setAttribute("data-feed-bound", "1");
    searchForm.addEventListener("submit", function (e) {
      e.preventDefault();
      state.query = searchInput.value;
      state.limit = 18;
      renderStream();
    });
    searchInput.addEventListener("input", function () {
      state.query = searchInput.value;
      state.limit = 12;
      renderStream();
    });
  }

  document.querySelectorAll("[data-quick-query]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var q = btn.getAttribute("data-quick-query");
      if (searchInput) searchInput.value = q;
      state.query = q;
      state.tab = "all";
      state.category = "All";
      state.limit = 16;
      syncTabs();
      renderChips();
      renderStream();
    });
  });

  fetch("/search-index.json")
    .then(function (r) { return r.json(); })
    .then(function (data) {
      state.entries = Array.isArray(data) ? data : [];
      renderChips();
      renderStream();
    })
    .catch(function () {
      streamEl.innerHTML = '<div class="empty-state"><p>Explore our <a href="/tools/">91 indexed AI tools directory</a> or <a href="/free-tools/">20 free browser utilities</a>.</p></div>';
    });

  // Hydrate real Launch Winners + live paid Featured / Verified status from /api/board/
  var winnersBox = document.getElementById("rail-winners");
  fetch("/api/board/", { credentials: "same-origin" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (b) {
      if (!b) return;

      // Paid Featured & Verified precedence (never fabricate paid/verified state!)
      var paidList = Array.isArray(b.featuredActive)
        ? b.featuredActive
        : [].concat(b.today || [], b.thisWeek || [], b.upcoming || []);
      state.paidFeatured = paidList;

      var vMap = {};
      if (Array.isArray(b.verifiedSlugs)) {
        b.verifiedSlugs.forEach(function (sl) { if (sl) vMap[sl] = true; });
      }
      state.verifiedSlugs = vMap;

      renderSidebarFeatured();
      if (state.entries.length) renderStream();

      if (winnersBox) {
        var day = b.winnerDay;
        var week = b.winnerWeek;
        if (!day && !week) {
          winnersBox.innerHTML = '<p class="rail-winner-empty">Voting open — no winner yet. Sign in and upvote launches on the <a href="/queue/">queue page</a>.</p>';
          return;
        }
        function row(label, item, isWeek) {
          if (!item) return "";
          var href = item.isStatic ? item.url : "/p/" + encodeURIComponent(item.slug || "") + "/";
          return '<a class="rail-winner-item" href="' + esc(href) + '">' +
            '<span class="rail-item-body">' +
              '<span class="winner-pill' + (isWeek ? " is-week" : "") + '" style="margin-bottom:0.2rem">' + esc(label) + "</span>" +
              '<span class="rail-item-title">' + esc(item.name) + "</span>" +
            "</span>" +
            '<span class="rail-item-date">&#9650; ' + Number(item.upvotes || 0) + "</span>" +
          "</a>";
        }
        winnersBox.innerHTML = '<div class="rail-list">' +
          row("Launch of the Day", day, false) +
          row("Launch of the Week", week, true) +
        "</div>";
      }
    })
    .catch(function () {});

  // Weekly Digest double opt-in form (DPDP consent required)
  var nlForm = document.getElementById("newsletter-form");
  if (nlForm) {
    nlForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var out = document.getElementById("newsletter-result");
      var btn = nlForm.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      if (out) out.textContent = "Submitting…";
      fetch("/api/newsletter/?action=subscribe", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: nlForm.elements.email.value.trim(),
          consent: Boolean(nlForm.elements.consent && nlForm.elements.consent.checked),
          hp: nlForm.elements.company_website_hp ? nlForm.elements.company_website_hp.value : "",
          source: "homepage",
        }),
      })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (x) {
          if (btn) btn.disabled = false;
          if (out) out.textContent = (x.j && (x.j.message || x.j.error)) || (x.ok ? "Subscribed!" : "Could not subscribe.");
          if (x.ok) nlForm.reset();
        })
        .catch(function () {
          if (btn) btn.disabled = false;
          if (out) out.textContent = "Newsletter service unavailable right now.";
        });
    });
  }
})();
