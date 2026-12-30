(function () {
  "use strict";

  /* ------------------------------------------------------------------
     1. High-contrast SVG Dark / Light Mode Toggle
     ------------------------------------------------------------------ */
  var MOON_SVG = '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  var SUN_SVG = '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';

  var themeBtn = document.getElementById("theme-toggle");
  function syncThemeBtn() {
    if (!themeBtn) return;
    var isDark = document.documentElement.getAttribute("data-theme") === "dark";
    themeBtn.innerHTML = isDark ? SUN_SVG : MOON_SVG;
    themeBtn.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
    themeBtn.setAttribute("aria-pressed", isDark ? "true" : "false");
  }
  if (themeBtn) {
    syncThemeBtn();
    themeBtn.addEventListener("click", function () {
      var isDark = document.documentElement.getAttribute("data-theme") === "dark";
      if (isDark) {
        document.documentElement.removeAttribute("data-theme");
        try { localStorage.removeItem("lookforit-theme"); } catch (e) {}
      } else {
        document.documentElement.setAttribute("data-theme", "dark");
        try { localStorage.setItem("lookforit-theme", "dark"); } catch (e) {}
      }
      syncThemeBtn();
    });
  }

  /* ------------------------------------------------------------------
     2. Mobile Slide-Over Drawer (never expands sticky header!)
     ------------------------------------------------------------------ */
  var navToggle = document.getElementById("nav-toggle");
  var drawer = document.getElementById("nav-drawer");
  var backdrop = document.getElementById("nav-drawer-backdrop");
  var drawerClose = document.getElementById("nav-drawer-close");

  function setDrawer(open) {
    if (!drawer || !backdrop) return;
    drawer.classList.toggle("open", open);
    backdrop.classList.toggle("open", open);
    drawer.setAttribute("aria-hidden", open ? "false" : "true");
    if (navToggle) navToggle.setAttribute("aria-expanded", open ? "true" : "false");
    document.body.style.overflow = open ? "hidden" : "";
  }
  if (navToggle) navToggle.addEventListener("click", function () { setDrawer(true); });
  if (drawerClose) drawerClose.addEventListener("click", function () { setDrawer(false); });
  if (backdrop) backdrop.addEventListener("click", function () { setDrawer(false); });

  /* ------------------------------------------------------------------
     3. Reveal Animations & Back-to-Top
     ------------------------------------------------------------------ */
  var reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08 });
    reveals.forEach(function (el) { io.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add("visible"); });
  }

  var toTop = document.getElementById("to-top");
  if (toTop) {
    window.addEventListener("scroll", function () {
      toTop.style.display = window.scrollY > 560 ? "inline-flex" : "none";
      toTop.style.alignItems = "center";
      toTop.style.justifyContent = "center";
    }, { passive: true });
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* ------------------------------------------------------------------
     4. Copy link button (tool detail pages)
     ------------------------------------------------------------------ */
  var copyBtn = document.getElementById("copy-link-btn");
  if (copyBtn) {
    copyBtn.addEventListener("click", function () {
      var done = function () { copyBtn.textContent = "Link copied \u2713"; };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(window.location.href).then(done).catch(function () {});
      }
    });
  }

  /* ------------------------------------------------------------------
     5. Email Helpers & Unified Pricing Contact/Legacy Form Handlers
     ------------------------------------------------------------------ */
  var CONTACT_EMAIL = "syedsinterprises@gmail.com";
  function val(form, name) {
    var el = form.querySelector('[name="' + name + '"]');
    return el ? el.value.trim() : "";
  }
  function openMail(subject, lines) {
    window.location.href = "mailto:" + CONTACT_EMAIL + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(lines.join("\n"));
  }
  var SUBJECTS = {
    suggestion: "Suggest a Tool or Website",
    correction: "Report an Error",
    partnership: "Partnership / Collaboration",
    other: "Other"
  };
  var PLANS = {
    badge: "Badge Launch — $0 (Monday queue)",
    nobadge: "Standard Listing — $19 one-time",
    fast: "Skip the Queue — +$29 add-on",
    featured: "Featured Slot — $49/month (Sponsored — 30-day one-time, no auto-renewal)",
    verified: "Verified Listing — $9/month (30-day one-time, no auto-renewal)"
  };

  var contactForm = document.getElementById("contact-form");
  if (contactForm) {
    contactForm.setAttribute("action", "mailto:" + CONTACT_EMAIL);
    contactForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = val(contactForm, "name"), email = val(contactForm, "email"), subj = val(contactForm, "subject"), msg = val(contactForm, "message");
      if (!name || !email || !msg) return;
      openMail("LookForIt contact: " + (SUBJECTS[subj] || "General enquiry"), ["Name: " + name, "Email: " + email, "Subject: " + (SUBJECTS[subj] || subj || "-"), "", msg]);
    });
  }

  var listingForm = document.getElementById("listing-form");
  if (listingForm) {
    listingForm.setAttribute("action", "mailto:" + CONTACT_EMAIL);
    listingForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var tn = val(listingForm, "tool_name"), tu = val(listingForm, "tool_url"), fn = val(listingForm, "founder_name"), em = val(listingForm, "email"), pl = val(listingForm, "listing_plan"), cat = val(listingForm, "category"), desc = val(listingForm, "description");
      if (!tn || !tu || !fn || !em || !pl || !desc) return;
      openMail("New tool listing request: " + tn, ["Tool name: " + tn, "Official website: " + tu, "Your name: " + fn, "Contact email: " + em, "Listing plan: " + (PLANS[pl] || pl), "Suggested category: " + (cat || "-"), "", desc]);
    });
  }

  var mailLinks = document.querySelectorAll("a.js-email");
  for (var i = 0; i < mailLinks.length; i++) {
    var a = mailLinks[i];
    var addr = (a.getAttribute("data-email-user") || "syedsinterprises") + "@" + (a.getAttribute("data-email-domain") || "gmail.com");
    var s = a.getAttribute("data-email-subject");
    a.setAttribute("href", "mailto:" + addr + (s ? "?subject=" + encodeURIComponent(s) : ""));
    a.textContent = addr;
  }
  var mailSpans = document.querySelectorAll(".js-email-text");
  for (var j = 0; j < mailSpans.length; j++) {
    var sp = mailSpans[j];
    sp.textContent = (sp.getAttribute("data-email-user") || "syedsinterprises") + "@" + (sp.getAttribute("data-email-domain") || "gmail.com");
  }

  /* ------------------------------------------------------------------
     6. Global Hero Search Redirect (uses real /search/?q= results!)
     ------------------------------------------------------------------ */
  var heroSearch = document.getElementById("hero-search");
  if (heroSearch && !heroSearch.hasAttribute("data-feed-bound")) {
    heroSearch.addEventListener("submit", function (e) {
      e.preventDefault();
      var q = ((document.getElementById("hero-search-input") || {}).value || "").trim();
      window.location.href = q ? "/search/?q=" + encodeURIComponent(q) : "/tools/";
    });
  }

  /* ------------------------------------------------------------------
     7. Instant ⌘K Command Palette Search (reads live /search-index.json)
     ------------------------------------------------------------------ */
  var indexCache = null;
  var indexLoading = false;
  var modalEl = null;

  function loadIndex(cb) {
    if (indexCache) { cb(indexCache); return; }
    if (indexLoading) return;
    indexLoading = true;
    fetch("/search-index.json")
      .then(function (r) { return r.json(); })
      .then(function (data) { indexCache = Array.isArray(data) ? data : []; indexLoading = false; cb(indexCache); })
      .catch(function () { indexCache = []; indexLoading = false; cb([]); });
  }

  function esc(str) {
    return String(str || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var FREE_UTILS = [
    { title: "AI Cost Calculator", url: "/free-tools/ai-cost-calculator/", cat: "Free Tool" },
    { title: "Prompt Builder", url: "/free-tools/prompt-builder/", cat: "Free Tool" },
    { title: "Word Counter & Readability", url: "/free-tools/word-counter/", cat: "Free Tool" },
    { title: "JSON Formatter & Validator", url: "/free-tools/json-formatter/", cat: "Free Tool" },
    { title: "Password Generator", url: "/free-tools/password-generator/", cat: "Free Tool" },
    { title: "Meta Tag Generator", url: "/free-tools/meta-tag-generator/", cat: "Free Tool" },
    { title: "Color Contrast Checker", url: "/free-tools/contrast-checker/", cat: "Free Tool" },
    { title: "CSV to JSON Converter", url: "/free-tools/csv-to-json/", cat: "Free Tool" },
    { title: "Regex Tester", url: "/free-tools/regex-tester/", cat: "Free Tool" },
    { title: "Text Diff", url: "/free-tools/text-diff/", cat: "Free Tool" },
    { title: "UUID Generator", url: "/free-tools/uuid-generator/", cat: "Free Tool" },
    { title: "Base64 Encoder & Decoder", url: "/free-tools/base64-encoder/", cat: "Free Tool" }
  ];

  function renderPalette(q) {
    var box = document.getElementById("lfi-palette-results");
    if (!box) return;
    var needle = (q || "").trim().toLowerCase();
    var data = indexCache || [];
    var tools = [], articles = [], utils = [];

    for (var i = 0; i < data.length; i++) {
      var item = data[i];
      var hay = ((item.title || "") + " " + (item.category || "") + " " + (item.description || "") + " " + (item.keywords || []).join(" ")).toLowerCase();
      if (needle && hay.indexOf(needle) === -1) continue;
      if (item.type === "tool" && tools.length < 6) tools.push(item);
      if (item.type === "article" && articles.length < 4) articles.push(item);
    }
    for (var k = 0; k < FREE_UTILS.length && utils.length < 4; k++) {
      if (!needle || FREE_UTILS[k].title.toLowerCase().indexOf(needle) !== -1) utils.push(FREE_UTILS[k]);
    }

    var html = "";
    if (tools.length) {
      html += '<div class="lfi-search-group">AI Tools</div>';
      tools.forEach(function (t) {
        html += '<a class="lfi-search-item" href="' + esc(t.url) + '"><strong>' + esc(t.title) + '</strong><span>' + esc(t.category || "AI Tool") + '</span></a>';
      });
    }
    if (utils.length) {
      html += '<div class="lfi-search-group">Free Browser Tools</div>';
      utils.forEach(function (u) {
        html += '<a class="lfi-search-item" href="' + esc(u.url) + '"><strong>' + esc(u.title) + '</strong><span>Local</span></a>';
      });
    }
    if (articles.length) {
      html += '<div class="lfi-search-group">Guides &amp; Articles</div>';
      articles.forEach(function (ar) {
        html += '<a class="lfi-search-item" href="' + esc(ar.url) + '"><strong>' + esc(ar.title) + '</strong><span>Guide</span></a>';
      });
    }
    if (!html) {
      html = '<div style="padding:1rem;text-align:center;color:var(--muted);font-size:0.88rem;">No quick match — press Enter to run a full search.</div>';
    }
    box.innerHTML = html;
    var fullLink = document.getElementById("lfi-palette-full");
    if (fullLink) fullLink.href = needle ? "/search/?q=" + encodeURIComponent(q.trim()) : "/search/";
  }

  function ensurePalette() {
    if (modalEl) return modalEl;
    modalEl = document.createElement("div");
    modalEl.className = "lfi-search-modal";
    modalEl.setAttribute("role", "dialog");
    modalEl.setAttribute("aria-modal", "true");
    modalEl.setAttribute("aria-label", "Search LookForIt");
    modalEl.innerHTML =
      '<div class="lfi-search-dialog">' +
        '<form class="lfi-search-bar" action="/search/" method="get" role="search">' +
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--muted);flex-shrink:0"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>' +
          '<input id="lfi-palette-input" type="search" name="q" placeholder="Search 91 indexed AI tools, 20 free utilities, 57 guides…" autocomplete="off" />' +
          '<button type="button" id="lfi-palette-close">Esc</button>' +
        '</form>' +
        '<div id="lfi-palette-results" class="lfi-search-results"></div>' +
        '<div class="lfi-search-footer">' +
          '<span>Instant local search</span>' +
          '<a id="lfi-palette-full" href="/search/">Open full search page &rarr;</a>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modalEl);

    var inp = document.getElementById("lfi-palette-input");
    inp.addEventListener("input", function () { renderPalette(inp.value); });
    document.getElementById("lfi-palette-close").addEventListener("click", closePalette);
    modalEl.addEventListener("click", function (e) { if (e.target === modalEl) closePalette(); });
    return modalEl;
  }

  function openPalette() {
    var m = ensurePalette();
    m.classList.add("open");
    var inp = document.getElementById("lfi-palette-input");
    setTimeout(function () { if (inp) inp.focus(); }, 20);
    renderPalette(inp ? inp.value : "");
    loadIndex(function () { renderPalette(inp ? inp.value : ""); });
  }
  function closePalette() {
    if (modalEl) modalEl.classList.remove("open");
  }

  var triggers = document.querySelectorAll("#open-search-btn, .header-search-trigger");
  for (var t = 0; t < triggers.length; t++) {
    triggers[t].addEventListener("click", openPalette);
  }
  window.addEventListener("keydown", function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openPalette();
    } else if (e.key === "Escape") {
      closePalette();
      setDrawer(false);
    }
  });

  /* ------------------------------------------------------------------
     8. Cookie Consent & Consent-Gated Adsterra Banner Slots
        Neither GA4 nor Adsterra (/ads/banner.html) loads before Accept
        or after Decline. Visitors can withdraw/change via footer button.
     ------------------------------------------------------------------ */
  var GA_ID = "G-WKN1GKE1SJ";
  var consentBoundMsg = false;

  function loadGA(granted) {
    if (window.__lfGALoaded) {
      if (window.gtag) {
        window.gtag("consent", "update", { analytics_storage: granted ? "granted" : "denied", ad_storage: "denied" });
      }
      return;
    }
    if (!granted) return;
    window.__lfGALoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied" });
    var sc = document.createElement("script");
    sc.async = true;
    sc.src = "https://www.googletagmanager.com/gtag/js?id=" + GA_ID;
    document.head.appendChild(sc);
    window.gtag("js", new Date());
    window.gtag("config", GA_ID);
  }

  function removeAds() {
    var topEl = document.getElementById("lf-ad-top");
    var botEl = document.getElementById("lf-ad");
    if (topEl && topEl.parentNode) topEl.parentNode.removeChild(topEl);
    if (botEl && botEl.parentNode) botEl.parentNode.removeChild(botEl);
    window.__lfiAdsStarted = false;
  }

  // Adsterra banners appear ONLY on consumer content pages — never on B2B, maker, auth,
  // submission, checkout/billing, community, or admin routes. Consent gating stays intact.
  function isConsumerAdRoute(pathname) {
    var p = String(pathname || "/");
    return /^\/(articles|free-tools|earn-online|compare|alternatives|best|resources|reports|tools)(\/|$|\.html$)/.test(p);
  }

  function startAds() {
    if (window.__lfiAdsStarted) return;
    if (getConsent() !== "accepted") return;
    if (!isConsumerAdRoute(location.pathname)) return;
    window.__lfiAdsStarted = true;

    function createSlot(id, slotKey, width, height, insertFn) {
      if (document.getElementById(id)) return;
      var box = document.createElement("div");
      box.id = id;
      box.className = "lf-ad-slot";
      box.innerHTML = '<span class="lf-ad-label">Advertisement</span>';
      var fr = document.createElement("iframe");
      fr.src = "/ads/banner.html?s=" + width + "&slot=" + slotKey;
      fr.width = width;
      fr.height = height;
      fr.title = "Advertisement";
      fr.setAttribute("scrolling", "no");
      fr.setAttribute("loading", "lazy");
      box.appendChild(fr);
      insertFn(box);
    }

    var wide = window.innerWidth >= 768;
    var header = document.querySelector(".site-header");
    if (header && header.parentNode && !document.getElementById("lf-ad-top")) {
      createSlot("lf-ad-top", "top", wide ? 468 : 320, wide ? 60 : 50, function (box) {
        header.parentNode.insertBefore(box, header.nextSibling);
      });
    }
    var footer = document.querySelector(".site-footer");
    if (footer && footer.parentNode && !document.getElementById("lf-ad")) {
      createSlot("lf-ad", "bottom", wide ? 728 : 300, wide ? 90 : 250, function (box) {
        footer.parentNode.insertBefore(box, footer);
      });
    }

    if (!consentBoundMsg) {
      consentBoundMsg = true;
      window.addEventListener("message", function (ev) {
        if (ev.origin !== location.origin) return;
        var data = ev.data;
        if (!data || data.type !== "lf-ad-status") return;
        var el = document.getElementById(data.slot === "top" ? "lf-ad-top" : "lf-ad");
        if (!el) return;
        if (data.filled && data.height > 0) {
          var iframe = el.querySelector("iframe");
          if (iframe) iframe.height = String(data.height);
          el.classList.add("is-filled");
        } else {
          el.classList.remove("is-filled");
        }
      });
    }
  }

  function getConsent() {
    try { return localStorage.getItem("lookforit-consent"); } catch (e) { return null; }
  }

  function openConsentBanner() {
    var existing = document.getElementById("lf-consent");
    if (existing) existing.remove();

    var current = getConsent();
    var isDark = document.documentElement.getAttribute("data-theme") === "dark";
    var bar = document.createElement("div");
    bar.id = "lf-consent";
    bar.setAttribute("role", "dialog");
    bar.setAttribute("aria-label", "Cookie preferences");
    bar.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:90;max-width:340px;background:var(--surface);color:var(--ink-2);border:1px solid var(--line-strong);border-radius:14px;padding:12px 14px;font:13px/1.45 var(--sans);box-shadow:var(--shadow-lg);";
    var btnInk = isDark ? "#161614" : "#fff";
    var statusNote = current === "accepted"
      ? " Current choice: Accepted."
      : current === "declined"
        ? " Current choice: Declined."
        : "";
    bar.innerHTML =
      '<p style="margin:0 0 9px">We use cookies for analytics (GA4) and ads (Adsterra). Neither loads until you click Accept. Decline to browse without them.' + statusNote + ' <a href="/privacy-policy/">Privacy Policy</a></p>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
        '<button id="lf-consent-accept" type="button" style="cursor:pointer;border:0;border-radius:999px;padding:6px 14px;font:600 12px var(--sans);background:var(--accent);color:' + btnInk + '">Accept</button>' +
        '<button id="lf-consent-decline" type="button" style="cursor:pointer;border:1px solid var(--line-strong);border-radius:999px;padding:6px 14px;font:600 12px var(--sans);background:transparent;color:var(--ink)">Decline</button>' +
      '</div>';
    document.body.appendChild(bar);
    document.getElementById("lf-consent-accept").addEventListener("click", function () {
      try { localStorage.setItem("lookforit-consent", "accepted"); } catch (e) {}
      bar.remove();
      loadGA(true);
      startAds();
    });
    document.getElementById("lf-consent-decline").addEventListener("click", function () {
      try { localStorage.setItem("lookforit-consent", "declined"); } catch (e) {}
      bar.remove();
      removeAds();
      loadGA(false);
    });
  }

  function injectCookieSettingsLink() {
    var foot = document.querySelector(".site-footer .footer-bottom");
    if (!foot || document.getElementById("lf-cookie-settings")) return;
    var btn = document.createElement("button");
    btn.id = "lf-cookie-settings";
    btn.type = "button";
    btn.textContent = "Cookie Settings";
    btn.style.cssText = "background:none;border:0;padding:0;margin:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;";
    btn.addEventListener("click", openConsentBanner);
    foot.appendChild(btn);
  }

  window.__lfiOpenCookieSettings = openConsentBanner;

  function initConsent() {
    injectCookieSettingsLink();
    var status = getConsent();
    if (status === "accepted") {
      loadGA(true);
      startAds();
      return;
    }
    if (status === "declined") {
      removeAds();
      return;
    }
    openConsentBanner();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initConsent);
  else initConsent();

  /* ------------------------------------------------------------------
     10. Compact Header Auth Link (Sign in / Dashboard)
     ------------------------------------------------------------------ */
  (function initHeaderAuth() {
    var actions = document.querySelector(".header-actions");
    var submitBtn = actions && actions.querySelector(".header-submit");
    if (!actions || !submitBtn || document.getElementById("header-auth-link")) return;
    var hasUser = false;
    try { hasUser = Boolean(localStorage.getItem("lfi-username")); } catch (e) {}
    var link = document.createElement("a");
    link.id = "header-auth-link";
    link.className = "header-auth-link";
    link.href = hasUser ? "/dashboard/" : "/login/";
    link.textContent = hasUser ? "Dashboard" : "Sign in";
    actions.insertBefore(link, submitBtn);

    var drawerCta = document.querySelector("#nav-drawer .drawer-cta");
    if (drawerCta && !document.querySelector('#nav-drawer a[href="/dashboard/"]')) {
      var dl = document.createElement("a");
      dl.href = hasUser ? "/dashboard/" : "/login/";
      dl.textContent = hasUser ? "Dashboard" : "Sign in";
      drawerCta.parentNode.insertBefore(dl, drawerCta);
    }

    var nav = document.querySelector(".site-nav");
    if (nav && !nav.querySelector('a[href="/community/"]')) {
      var cLink = document.createElement("a");
      cLink.href = "/community/";
      cLink.textContent = "Community";
      if (location.pathname.indexOf("/community") === 0) cLink.setAttribute("aria-current", "page");
      var faq = nav.querySelector('a[href="/faq/"]');
      if (faq) nav.insertBefore(cLink, faq);
      else nav.appendChild(cLink);
    }
    var drawer = document.getElementById("nav-drawer");
    if (drawer && !drawer.querySelector('a[href="/community/"]')) {
      var dc = document.createElement("a");
      dc.href = "/community/";
      dc.textContent = "Community";
      var art = drawer.querySelector('a[href="/articles/"]');
      if (art && art.nextSibling) drawer.insertBefore(dc, art.nextSibling);
      else if (drawerCta) drawer.insertBefore(dc, drawerCta);
    }
  })();

  /* ------------------------------------------------------------------
     11. Privacy-Safe Maker Analytics (no visitor personal data stored!)
         Counts daily views, badge referral traffic (?ref=badge or
         ?utm_source=badge), and outbound official-site clicks on
         /tools/<slug>/ and /p/<slug>/.
     ------------------------------------------------------------------ */
  (function initPrivacySafeAnalytics() {
    var path = location.pathname || "";
    var toolMatch = path.match(/^\/tools\/([a-z0-9-]+)(?:\.html)?\/?$/i);
    var pMatch = path.match(/^\/p\/([a-z0-9-]+)\/?$/i);
    var slug = "";
    if (toolMatch && toolMatch[1].toLowerCase() !== "index") {
      slug = toolMatch[1].toLowerCase();
    } else if (pMatch) {
      slug = pMatch[1].toLowerCase();
    } else if (path === "/p/" || path === "/p/index.html") {
      try {
        slug = (new URLSearchParams(location.search).get("slug") || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
      } catch (e) {}
    }
    if (!slug) return;

    function sendEvent(metric) {
      var payload = JSON.stringify({ slug: slug, metric: metric });
      try {
        if (navigator.sendBeacon) {
          var blob = new Blob([payload], { type: "application/json" });
          if (navigator.sendBeacon("/api/track/", blob)) return;
        }
      } catch (e) {}
      try {
        fetch("/api/track/", {
          method: "POST",
          credentials: "same-origin",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: payload,
        }).catch(function () {});
      } catch (e) {}
    }

    sendEvent("view");

    try {
      var sp = new URLSearchParams(location.search);
      var ref = (sp.get("ref") || "").toLowerCase();
      var utm = (sp.get("utm_source") || "").toLowerCase();
      if (ref === "badge" || ref === "lookforit-badge" || utm === "badge") {
        sendEvent("badge");
      }
    } catch (e) {}

    var mainEl = document.querySelector("main") || document.body;
    mainEl.addEventListener("click", function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (!a) return;
      var href = a.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) return;
      try {
        var u = new URL(href);
        var host = u.hostname.toLowerCase();
        if (host === location.hostname.toLowerCase() || host.indexOf("lookforit.xyz") !== -1) return;
        sendEvent("click");
      } catch (e) {}
    }, { passive: true });
  })();

  /* ------------------------------------------------------------------
     12. Milestone 13 Maker Badges (Icon Chips + Tooltips)
         System-granted only; rendered from live API payloads.
     ------------------------------------------------------------------ */
  (function initBadgeHelpers() {
    var ICONS = {
      founder: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4 5.5v5.6c0 5.1 3.4 9.7 8 10.9 4.6-1.2 8-5.8 8-10.9V5.5L12 2zm0 5.4l1.9 3.6 3.6-2.1-.9 5.3H7.4l-.9-5.3 3.6 2.1L12 7.4z"/></svg>',
      featured: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.4l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.2l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.4z"/></svg>',
      verified: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
      winner_week: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12v2h3v3a4 4 0 0 1-3.3 3.9A6 6 0 0 1 13 16.8V19h4v2H7v-2h4v-2.2a6 6 0 0 1-4.7-4.9A4 4 0 0 1 3 8V5h3V3zm-1 4v1a2 2 0 0 0 1.2 1.8V7H5zm14 0h-1.2v2.8A2 2 0 0 0 19 8V7z"/></svg>',
      winner_day: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12v2h3v3a4 4 0 0 1-3.3 3.9A6 6 0 0 1 13 16.8V19h4v2H7v-2h4v-2.2a6 6 0 0 1-4.7-4.9A4 4 0 0 1 3 8V5h3V3zm-1 4v1a2 2 0 0 0 1.2 1.8V7H5zm14 0h-1.2v2.8A2 2 0 0 0 19 8V7z"/></svg>',
      early: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2c3.8 3.2 5.5 7.4 5.5 11.4l2.1 2.1-3.2 1.1-.9 2.4-2.1-1.3c-.9.2-1.9.2-2.8 0L8.5 19l-.9-2.4-3.2-1.1 2.1-2.1C6.5 9.4 8.2 5.2 12 2zm0 6.2a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2zM10.5 19.6l1.5 2.4 1.5-2.4c-1 .2-2 .2-3 0z"/></svg>',
      contributor: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.7 2.2c.6 2.8-.6 4.9-2.2 6.6-1.2 1.2-2 2.4-2 4.1 0 2 1.5 3.6 3.5 3.6s3.5-1.6 3.5-3.6c0-1.1-.5-2.2-1.2-3 2.5 1.3 4.2 3.8 4.2 6.8A6.5 6.5 0 0 1 12 23a6.5 6.5 0 0 1-6.5-6.5c0-4 2.5-6.8 4.6-9.1 1.1-1.2 2.1-2.8 2.6-5.2z"/></svg>',
    };

    var FALLBACK_FOUNDER = {
      id: "founder",
      label: "Founder",
      tone: "founder",
      priority: 1,
      desc: "Platform founder of LookForIt.xyz (Syeds Enterprises).",
    };

    function esc(s) {
      return String(s || "").replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function normalizeList(badges, fallbackIsFounder) {
      var list = Array.isArray(badges) ? badges.filter(Boolean) : [];
      if (!list.length && fallbackIsFounder) list = [FALLBACK_FOUNDER];
      return list;
    }

    function shortLabel(b) {
      if (b.id === "featured") return "Featured";
      if (b.id === "verified") return "Verified";
      if (b.id === "winner_week") return "Week Winner";
      if (b.id === "winner_day") return "Day Winner";
      if (b.id === "early") return "Early Maker";
      if (b.id === "contributor") return "Top Contributor";
      return b.label || b.id;
    }

    function renderChips(badges, fallbackIsFounder, opts) {
      var list = normalizeList(badges, fallbackIsFounder);
      if (!list.length) return "";
      var compact = opts && opts.compact;
      return '<span class="lfi-badge-row">' + list.map(function (b) {
        var id = String(b.id || "").toLowerCase();
        var tone = String(b.tone || id).replace(/[^a-z_]/g, "");
        var icon = ICONS[id] || ICONS.verified;
        var label = compact ? shortLabel(b) : (b.label || shortLabel(b));
        var desc = b.desc || label;
        var isFounder = id === "founder";
        var cls = isFounder ? "badge-chip badge-founder" : "badge-chip is-" + tone;
        return '<span class="' + cls + '" tabindex="0" title="' + esc(desc) + '" data-tip="' + esc(desc) + '" aria-label="' + esc(b.label || label) + ": " + esc(desc) + '">' +
          '<span class="badge-chip-icon">' + icon + "</span>" +
          '<span class="badge-chip-text">' + esc(label) + "</span>" +
        "</span>";
      }).join("") + "</span>";
    }

    function renderShowcase(badges, fallbackIsFounder) {
      var list = normalizeList(badges, fallbackIsFounder);
      if (!list.length) return "";
      return '<div class="profile-badges-section" aria-label="Earned badges">' +
        '<div class="profile-badges-head">Earned Badges (' + list.length + ")</div>" +
        '<div class="profile-badges-grid">' + list.map(function (b) {
          var id = String(b.id || "").toLowerCase();
          var tone = String(b.tone || id).replace(/[^a-z_]/g, "");
          var icon = ICONS[id] || ICONS.verified;
          var isFounder = id === "founder";
          var cls = isFounder ? "badge-chip badge-founder is-lg" : "badge-chip is-" + tone + " is-lg";
          return '<div class="profile-badge-card" tabindex="0" title="' + esc(b.desc || b.label) + '" data-tip="' + esc(b.desc || b.label) + '">' +
            '<span class="' + cls + '">' +
              '<span class="badge-chip-icon">' + icon + "</span>" +
              '<span class="badge-chip-text">' + esc(b.label) + "</span>" +
            "</span>" +
            '<p class="profile-badge-desc">' + esc(b.desc || "") + "</p>" +
          "</div>";
        }).join("") + "</div>" +
      "</div>";
    }

    window.LookForItBadges = {
      renderChips: renderChips,
      renderShowcase: renderShowcase,
      founderChip: function (isFounder) {
        return isFounder ? renderChips([FALLBACK_FOUNDER], true) : "";
      },
    };
  })();
})();
