/* ==========================================================================
   LookForIt.xyz — Concept C Discovery Feed Controller
   Reads the real /search-index.json (91 indexed tools + 57 articles) and real logos.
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
    "midjourney": "/assets/img/logos/midjourney.png",
    "mistral-ai": "/assets/img/logos/mistral-ai.png",
    "murf-ai": "/assets/img/logos/murf-ai.png",
    "n8n": "/assets/img/logos/n8n.png",
    "notion-ai": "/assets/img/logos/notion-ai.svg",
    "perplexity": "/assets/img/logos/perplexity.svg",
    "pika-labs": "/assets/img/logos/pika-labs.png",
    "runway": "/assets/img/logos/runway.png",
    "seoforge": "/assets/img/logos/seoforge.png",
    "stable-diffusion": "/assets/img/logos/stable-diffusion.png",
    "suno": "/assets/img/logos/suno.png",
    "surfer-seo": "/assets/img/logos/surfer-seo.png",
    "synthesia": "/assets/img/logos/synthesia.png",
    "v0": "/assets/img/logos/v0.svg",
    "windsurf": "/assets/img/logos/windsurf.png",
    "zapier-ai": "/assets/img/logos/zapier-ai.png"
  };

  var FEATURED_SLUGS = ["claude", "cursor", "notion-ai", "perplexity", "seoforge", "elevenlabs", "chatgpt", "n8n", "gamma"];
  var AVATAR_COLORS = ["#161614", "#c2410c", "#0f766e", "#374151", "#9a3412", "#1e3a5f", "#3f3f46", "#065f46", "#7c2d12"];

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function slugFromUrl(url) {
    var m = String(url || "").match(/\/tools\/([^/]+)\.html$/);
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
  var countEl = document.getElementById("discovery-count");
  var moreBtn = document.getElementById("discovery-more");
  var searchForm = document.getElementById("hero-search");
  var searchInput = document.getElementById("hero-search-input");

  var state = {
    entries: [],
    tab: "all",
    category: "All",
    query: "",
    limit: 12
  };

  function renderToolCard(t) {
    var slug = slugFromUrl(t.url);
    var logo = LOGOS[slug];
    var isFeatured = FEATURED_SLUGS.indexOf(slug) !== -1;
    var avatar = logo
      ? '<div class="feed-avatar has-logo"><img src="' + logo + '" alt="" width="28" height="28" loading="lazy" /></div>'
      : '<div class="feed-avatar" style="background:' + hashColor(t.title) + '">' + esc(monogram(t.title)) + '</div>';

    return (
      '<article class="feed-card">' +
        '<div class="feed-card-top">' +
          avatar +
          '<div class="feed-body">' +
            '<div class="feed-title-row">' +
              '<h3><a href="' + esc(t.url) + '">' + esc(t.title) + '</a></h3>' +
              (isFeatured ? '<span class="pill-featured">Featured</span>' : '') +
              '<span class="pill-verified">\u2713 Verified</span>' +
            '</div>' +
            '<p class="feed-desc">' + esc(t.description) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="feed-card-foot">' +
          '<span class="feed-cat-tag">' + esc(t.category || "AI Tool") + '</span>' +
          '<a class="feed-link" href="' + esc(t.url) + '">View listing &rarr;</a>' +
        '</div>' +
      '</article>'
    );
  }

  function renderGuideCard(a) {
    return (
      '<article class="feed-card feed-guide">' +
        '<div class="eyebrow">Field Guide</div>' +
        '<h3><a href="' + esc(a.url) + '">' + esc(a.title) + '</a></h3>' +
        '<p class="feed-desc">' + esc(a.description) + '</p>' +
        '<div class="feed-card-foot">' +
          '<span class="feed-cat-tag">Article</span>' +
          '<a class="feed-link" href="' + esc(a.url) + '">Read guide &rarr;</a>' +
        '</div>' +
      '</article>'
    );
  }

  function renderChips() {
    if (!chipsEl) return;
    var counts = { All: 0 };
    state.entries.forEach(function (e) {
      if (e.type !== "tool") return;
      counts.All++;
      var cat = e.category || "Other";
      counts[cat] = (counts[cat] || 0) + 1;
    });
    var ordered = Object.keys(counts).filter(function (k) { return k !== "All"; }).sort(function (a, b) {
      return counts[b] - counts[a];
    });
    var list = ["All"].concat(ordered.slice(0, 14));
    chipsEl.innerHTML = list.map(function (c) {
      var pressed = state.category === c ? "true" : "false";
      return '<button type="button" class="feed-chip" data-cat="' + esc(c) + '" aria-pressed="' + pressed + '">' +
        esc(c) + '<span class="chip-n">' + counts[c] + '</span></button>';
    }).join("");
    chipsEl.querySelectorAll(".feed-chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.category = btn.getAttribute("data-cat");
        state.limit = 12;
        if (state.tab === "guides") state.tab = "all";
        syncTabs();
        renderChips();
        renderStream();
      });
    });
  }

  function syncTabs() {
    document.querySelectorAll("[data-feed-tab]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-feed-tab") === state.tab ? "true" : "false");
    });
  }

  function renderStream() {
    var q = state.query.trim().toLowerCase();
    var filtered = state.entries.filter(function (e) {
      if (state.tab === "guides") {
        if (e.type !== "article") return false;
      } else if (state.tab === "featured") {
        if (e.type !== "tool") return false;
        if (FEATURED_SLUGS.indexOf(slugFromUrl(e.url)) === -1) return false;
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

    // Prioritize featured tools first on "All" default view
    if (state.tab === "all" && !q && state.category === "All") {
      var featured = [], articles = [], rest = [];
      filtered.forEach(function (e) {
        if (e.type === "tool" && FEATURED_SLUGS.indexOf(slugFromUrl(e.url)) !== -1) featured.push(e);
        else if (e.type === "article") articles.push(e);
        else rest.push(e);
      });
      var mixed = featured.concat(rest);
      // Interleave a real Field Guide after every 5 tools
      var out = [];
      var ai = 0;
      for (var i = 0; i < mixed.length; i++) {
        out.push(mixed[i]);
        if ((i + 1) % 5 === 0 && ai < articles.length) {
          out.push(articles[ai++]);
        }
      }
      filtered = out;
    }

    var shown = filtered.slice(0, state.limit);
    if (countEl) {
      countEl.textContent = "Showing " + shown.length + " of " + filtered.length;
    }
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
        return item.type === "article" ? renderGuideCard(item) : renderToolCard(item);
      }).join("");
    }
    if (moreBtn) {
      if (filtered.length > state.limit) {
        moreBtn.style.display = "inline-flex";
        moreBtn.textContent = "Load more (" + (filtered.length - state.limit) + " remaining)";
      } else {
        moreBtn.style.display = "none";
      }
    }
  }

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

  // Hydrate real Launch Winners in sticky right sidebar (never fake winners!)
  var winnersBox = document.getElementById("rail-winners");
  if (winnersBox) {
    fetch("/api/board/", { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (b) {
        if (!b) return;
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
      })
      .catch(function () {});
  }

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
