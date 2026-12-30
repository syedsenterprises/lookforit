(function () {
  "use strict";
  function slugify(s) {
    return (s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "your-tool";
  }
  function badgeCode(slug, variant) {
    return '<a href="https://lookforit.xyz/tools/' + slug + '.html?ref=badge" target="_blank" rel="noopener"><img src="https://lookforit.xyz/assets/badge-' + (variant || "dark") + '.svg" alt="Featured on LookForIt" width="220" height="48" loading="lazy"></a>';
  }
  var BOOKED_MONDAYS = ["2027-01-04", "2027-01-11"];
  function isoDay(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function nextLaunchDate(from) {
    var d = new Date(from || Date.now());
    d.setDate(d.getDate() + 7);
    while (d.getDay() !== 1 || BOOKED_MONDAYS.indexOf(isoDay(d)) !== -1) d.setDate(d.getDate() + 1);
    return d;
  }
  function refCode() {
    var c = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", s = "";
    for (var i = 0; i < 6; i++) s += c[Math.floor(Math.random() * c.length)];
    return "LFI-" + s;
  }
  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function copyText(t, btn) {
    function done() {
      if (btn) { var o = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(function () { btn.textContent = o; }, 1600); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(done).catch(fallback);
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = t;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) {}
      ta.remove();
      done();
    }
  }
  window.LookForItLaunch = { slugify: slugify, badgeCode: badgeCode, nextLaunchDate: nextLaunchDate, refCode: refCode };

  var form = document.getElementById("launch-form");
  if (form) {
    var nameI = form.elements.name, code = document.getElementById("badge-code"), path = document.getElementById("launch-path"), box = document.getElementById("badge-box");
    function refresh() {
      code.value = badgeCode(slugify(nameI.value), "dark");
      box.style.display = (path.value.indexOf("badge") === 0) ? "" : "none";
    }
    nameI.addEventListener("input", refresh);
    path.addEventListener("change", refresh);
    refresh();
    document.getElementById("copy-badge").addEventListener("click", function () { copyText(code.value, this); });
    document.getElementById("verify-badge").addEventListener("click", function () {
      var out = document.getElementById("verify-result"), url = form.elements.url.value.trim();
      if (!url) { out.textContent = "Enter your product URL first."; return; }
      out.textContent = "Checking your site for the badge link…";
      fetch("/api/verify-badge/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: url, slug: slugify(nameI.value) }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          out.textContent = j.verified
            ? "✓ Badge verified on your site. You are whitelisted for the free dated Monday queue."
            : "Badge not found yet (" + (j.reason || "not detected") + "). Add the code to your footer, or submit anyway — status: Whitelisted, verification pending (manual check).";
        })
        .catch(function () { out.textContent = "Automated check unavailable here. Submit anyway — verification pending."; });
    });

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!form.checkValidity()) { form.reportValidity(); return; }
      var data = {};
      ["name", "url", "tagline", "description", "category", "pricing", "email", "logo", "path"].forEach(function (k) {
        data[k] = form.elements[k].value.trim();
      });
      data.consent = Boolean(form.elements.consent && form.elements.consent.checked);
      data.hp = form.elements.company_website_hp ? form.elements.company_website_hp.value : "";
      data.slug = slugify(data.name);
      try { data.username = localStorage.getItem("lfi-username") || ""; } catch (e) { data.username = ""; }
      var fast = data.path.indexOf("fast") > -1;
      data.launchDate = fast ? new Date(Date.now() + 48 * 3600 * 1000).toISOString().slice(0, 10) : nextLaunchDate().toISOString().slice(0, 10);
      data.status = data.path.indexOf("badge") === 0 ? "Whitelisted — verification pending" : "Waitlist — review pending";
      data.submittedAt = new Date().toISOString();

      var fees = {
        badge: "Free (badge — Monday queue)",
        nobadge: "$19 one-time",
        "badge-fast": "+$29 fast-track",
        "nobadge-fast": "$48 ($19+$29)",
        featured: "$49/month Featured (Sponsored — 30-day one-time, no auto-renewal)",
        verified: "$9/month Verified add-on (30-day one-time, no auto-renewal)",
      };
      function makeMailto(refLabel) {
        var lines = [
          "LookForIt launch submission " + (refLabel || "(pending)"),
          "Product: " + data.name,
          "URL: " + data.url,
          "Tagline: " + data.tagline,
          "Description: " + data.description,
          "Category: " + data.category,
          "Pricing model: " + data.pricing,
          "Founder email: " + data.email,
          "Logo: " + (data.logo || "-"),
          "Path: " + data.path + " (" + fees[data.path] + ")",
          "Status: " + data.status,
          "Estimated launch date: " + data.launchDate,
          "Listing slug: " + data.slug,
        ];
        return "mailto:founder@syedsenterprises.org?subject=" + encodeURIComponent("LookForIt submission " + (refLabel || "") + " — " + data.name) + "&body=" + encodeURIComponent(lines.join("\n"));
      }
      var result = document.getElementById("submit-result");
      result.innerHTML = '<p class="form-note">Saving submission to the launch queue…</p>';

      fetch("/api/submit/", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          var serverRef = (res.j && res.j.ref) || "";
          var mailto = makeMailto(serverRef);
          if (res.ok && res.j && res.j.stored) {
            var saved = Object.assign({}, data, { ref: serverRef, status: res.j.status || data.status });
            try { localStorage.setItem("lfi-submission-" + serverRef, JSON.stringify(saved)); localStorage.setItem("lfi-last-ref", serverRef); } catch (e) {}
            result.innerHTML =
              '<div class="key-box"><h3>Saved to launch queue: ' + esc(serverRef) + "</h3>" +
              "<p>Status: <strong>" + esc(saved.status) + "</strong><br>" +
              "Estimated launch date: <strong>" + esc(saved.launchDate) + "</strong>" + (fast ? " (fast-track, within 48h after approval &amp; payment)" : " (Monday launch queue)") + "<br>" +
              "Fee: <strong>" + esc(fees[data.path]) + "</strong> — PayPal checkout opens only after manual approval.</p>" +
              '<p style="display:flex;gap:0.5rem;flex-wrap:wrap">' +
                (res.j.linkedToAccount ? '<a class="button primary" href="/dashboard/#tools">View in Dashboard</a>' : '<a class="button primary" href="/queue/">Check queue status</a>') +
                '<a class="button ghost" href="' + mailto + '">Send optional email copy</a>' +
              "</p></div>";
          } else if (!res.ok) {
            result.innerHTML =
              '<div class="key-box"><h3>Could not submit</h3>' +
              "<p>" + esc((res.j && res.j.error) || "Please check all fields and consent checkbox, then try again.") + "</p></div>";
          } else {
            result.innerHTML =
              '<div class="key-box"><h3>Queue entry prepared' + (serverRef ? ": " + esc(serverRef) : "") + "</h3>" +
              "<p>" + esc((res.j && res.j.note) || "Database not connected yet — send the prefilled email to complete submission.") + "</p>" +
              '<p><a class="button primary" href="' + mailto + '">Send confirmation email</a> <a class="button ghost" href="/queue/">Check status</a></p></div>';
          }
          result.scrollIntoView({ behavior: "smooth", block: "center" });
        })
        .catch(function () {
          result.innerHTML =
            '<div class="key-box"><h3>Submission unavailable</h3>' +
            "<p>Server API unreachable — send the prefilled email to complete your submission.</p>" +
            '<p><a class="button primary" href="' + makeMailto("") + '">Send confirmation email</a></p></div>';
        });
    });
  }

  var gen = document.getElementById("badge-gen");
  if (gen) {
    var slugI = document.getElementById("badge-slug"), varI = document.getElementById("badge-variant"), out = document.getElementById("badge-gen-code");
    function g() { out.value = badgeCode(slugify(slugI.value), varI.value); }
    slugI.addEventListener("input", g);
    varI.addEventListener("change", g);
    g();
    document.getElementById("copy-gen").addEventListener("click", function () { copyText(out.value, this); });
  }

  var sf = document.getElementById("status-form");
  if (sf) {
    sf.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var ref = document.getElementById("status-ref").value.trim().toUpperCase(), out = document.getElementById("status-result");
      function show(d, src) {
        out.innerHTML = '<div class="key-box"><p><strong>' + esc(d.ref) + "</strong> — " + esc(d.name) + "<br>Status: <strong>" + esc(d.status) + "</strong><br>Estimated launch: <strong>" + esc(d.launchDate) + '</strong><br><span class="form-note">Source: ' + esc(src) + ".</span></p></div>";
      }
      fetch("/api/status/?ref=" + encodeURIComponent(ref)).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.found) { show(j.submission, "Upstash Redis queue"); return; }
        throw new Error("notfound");
      }).catch(function () {
        try { var raw = localStorage.getItem("lfi-submission-" + ref); if (raw) { show(JSON.parse(raw), "this browser"); return; } } catch (e) {}
        out.innerHTML = '<p class="form-note">No entry found for that code. Check the code, or email founder@syedsenterprises.org.</p>';
      });
    });
  }

  var af = document.getElementById("admin-form");
  if (af) {
    var activeTab = "posts";
    var subsOffset = 0;
    var subsLimit = 150;
    var out = document.getElementById("admin-result");
    var sessBar = document.getElementById("admin-session-bar");
    var sessMeta = document.getElementById("admin-session-meta");
    var logoutBtn = document.getElementById("admin-logout-btn");
    var passInput = document.getElementById("admin-pass");
    var totpInput = document.getElementById("admin-totp");
    var L = window.LookForItCode;

    function showLoginView(msg) {
      af.style.display = "";
      if (sessBar) sessBar.style.display = "none";
      if (out) out.innerHTML = msg ? '<p class="form-note">' + esc(msg) + "</p>" : "";
    }

    function showSignedInView(expiresAt) {
      af.style.display = "none";
      if (sessBar) sessBar.style.display = "flex";
      if (sessMeta) {
        var expLabel = "";
        if (expiresAt) {
          var d = new Date(expiresAt);
          if (!isNaN(d.getTime())) expLabel = " · expires " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        }
        sessMeta.textContent = "Signed in with 2FA (2-hour HttpOnly session" + expLabel + ").";
      }
    }

    function adminPost(payload) {
      return fetch("/api/admin/", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then(function (r) {
        return r.json().then(function (j) { return { status: r.status, ok: r.ok, j: j }; });
      });
    }

    function handlePostResult(res) {
      if (res.status === 401) {
        showLoginView((res.j && res.j.error) || "Session expired. Please sign in again.");
        return;
      }
      if (!res.ok) {
        alert((res.j && res.j.error) || "Action failed.");
      }
      loadAdmin();
    }

    if (logoutBtn) {
      logoutBtn.addEventListener("click", function () {
        logoutBtn.disabled = true;
        adminPost({ action: "logout" }).then(function () {
          logoutBtn.disabled = false;
          showLoginView("Signed out. Your admin session has been revoked.");
        }).catch(function () {
          logoutBtn.disabled = false;
          showLoginView("Signed out locally.");
        });
      });
    }

    af.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var password = passInput ? passInput.value : "";
      var totp = totpInput ? totpInput.value.replace(/\s+/g, "") : "";
      if (passInput) passInput.value = "";
      if (totpInput) totpInput.value = "";
      out.textContent = "Verifying password and 2FA code…";
      adminPost({ action: "login", password: password, totp: totp })
        .then(function (res) {
          if (!res.ok) {
            showLoginView((res.j && res.j.error) || "Admin login failed.");
            return;
          }
          showSignedInView(res.j && res.j.expiresAt);
          loadAdmin();
        })
        .catch(function () {
          showLoginView("Admin API unavailable on this host.");
        });
    });

    function loadAdmin() {
      out.textContent = "Loading queues from Upstash Redis…";
      fetch("/api/admin/?subsOffset=" + subsOffset + "&subsLimit=" + subsLimit, { credentials: "same-origin" })
        .then(function (r) { return r.json().then(function (j) { return { status: r.status, ok: r.ok, j: j }; }); })
        .then(function (x) {
          if (x.status === 401) {
            showLoginView((x.j && x.j.error) || "Session expired. Please sign in again.");
            return;
          }
          if (!x.ok) { out.innerHTML = '<p class="form-note">' + esc((x.j && x.j.error) || "Admin unavailable.") + "</p>"; return; }
            var subs = x.j.submissions || [];
            var subsPag = x.j.submissionsPagination || { total: subs.length, offset: subsOffset, limit: subsLimit, nextOffset: null, hasMore: false };
            var posts = x.j.posts || [];
            var questions = x.j.questions || [];
            var pComments = x.j.productCommentsPending || [];
            var payments = x.j.payments || [];
            var featSlots = x.j.featuredSlots || { max: 5, used: 0, available: 5, waitlistCount: 0, waitlist: [] };
            var nl = x.j.newsletter || { emailConfigured: false, confirmedCount: 0, pendingCount: 0, unsubscribedCount: 0, suppressedCount: 0, reminderCount: 0, reminderSlugs: [], recentDigests: [] };
            var audit = x.j.audit || [];
            var blocked = x.j.blockedIps || [];
            var users = x.j.users || [];
            var pendingN = Number(x.j.pendingPostCount || 0);
            var pendingQaN = Number(x.j.pendingQaCount || 0);
            var pendingPcN = Number(x.j.pendingProductCommentCount || pComments.length || 0);

            var tabsHtml =
              '<div class="admin-tabs" role="group" aria-label="Moderation queues" style="flex-wrap:wrap">' +
                '<button type="button" class="admin-tab" data-admin-tab="posts" aria-pressed="' + (activeTab === "posts" ? "true" : "false") + '">Community Posts' + (pendingN ? " (" + pendingN + " pending)" : " (" + posts.length + ")") + "</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="qa" aria-pressed="' + (activeTab === "qa" ? "true" : "false") + '">Q&amp;A' + (pendingQaN ? " (" + pendingQaN + " pending)" : " (" + questions.length + ")") + "</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="comments" aria-pressed="' + (activeTab === "comments" ? "true" : "false") + '">Product Comments' + (pendingPcN ? " (" + pendingPcN + " pending)" : " (0)") + "</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="subs" aria-pressed="' + (activeTab === "subs" ? "true" : "false") + '">Tool Submissions (' + Number(subsPag.total || subs.length) + ")</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="users" aria-pressed="' + (activeTab === "users" ? "true" : "false") + '">Users (' + users.length + ")</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="payments" aria-pressed="' + (activeTab === "payments" ? "true" : "false") + '">Payments (' + payments.length + ")</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="newsletter" aria-pressed="' + (activeTab === "newsletter" ? "true" : "false") + '">Newsletter (' + Number(nl.confirmedCount || 0) + ")</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="ips" aria-pressed="' + (activeTab === "ips" ? "true" : "false") + '">Blocked IPs (' + blocked.length + ")</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="audit" aria-pressed="' + (activeTab === "audit" ? "true" : "false") + '">Audit Log (' + audit.length + ")</button>" +
              "</div>";

            var bodyHtml = "";
            if (activeTab === "posts") {
              bodyHtml = posts.length
                ? posts.map(function (p) {
                    var rendered = L ? L.renderBody(p.body) : esc(p.body);
                    var stCls = p.status === "approved" ? "is-ok" : p.status === "rejected" ? "is-err" : "is-warn";
                    return '<div class="comm-post-card" style="margin-bottom:0.85rem">' +
                      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap">' +
                        "<div><h3 style=\"margin:0;font-family:var(--serif)\">" + esc(p.title) + '</h3><p class="form-note" style="margin:0.15rem 0 0">By <strong>' + esc(p.authorName || p.username) + "</strong> (@" + esc(p.username) + ") &middot; " + esc((p.updatedAt || p.createdAt || "").slice(0, 10)) + "</p></div>" +
                        '<div style="display:flex;gap:0.4rem;align-items:center"><span class="comm-tag">Community</span><span class="dash-status-pill ' + stCls + '">' + esc(p.status) + "</span></div>" +
                      "</div>" +
                      '<div class="comm-body">' + rendered + "</div>" +
                      (p.url ? '<p class="form-note" style="margin:0">Link: ' + esc(p.url) + "</p>" : "") +
                      '<div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;padding-top:0.65rem;border-top:1px solid var(--line)">' +
                        '<input type="text" data-reason-for="' + esc(p.id) + '" placeholder="Optional rejection note…" style="flex:1;min-width:180px;padding:0.4rem 0.75rem;font-size:0.82rem" />' +
                        '<button type="button" class="button primary" style="padding:0.38rem 0.9rem;font-size:0.8rem" data-mod-post="' + esc(p.id) + '" data-mod-act="approve">Approve</button>' +
                        '<button type="button" class="button ghost" style="padding:0.38rem 0.9rem;font-size:0.8rem;border-color:#b91c1c;color:#b91c1c" data-mod-post="' + esc(p.id) + '" data-mod-act="reject">Reject</button>' +
                      "</div></div>";
                  }).join("")
                : '<p class="form-note">No community posts submitted yet.</p>';
            } else if (activeTab === "qa") {
              bodyHtml = questions.length
                ? questions.map(function (q) {
                    var qCls = q.status === "approved" ? "is-ok" : q.status === "rejected" ? "is-err" : "is-warn";
                    var aCls = q.answerStatus === "approved" ? "is-ok" : q.answerStatus === "rejected" ? "is-err" : "is-warn";
                    return '<div class="dash-card" style="margin-bottom:0.85rem">' +
                      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap">' +
                        '<div><strong>' + esc(q.toolName || q.slug) + '</strong> <span class="feed-count">/' + esc(q.slug) + '</span>' +
                        '<p class="form-note" style="margin:0.15rem 0 0">Question by @' + esc(q.askedBy) + " &middot; " + esc((q.createdAt || "").slice(0, 10)) + "</p></div>" +
                        '<span class="dash-status-pill ' + qCls + '">Q: ' + esc(q.status) + "</span>" +
                      "</div>" +
                      '<div class="comm-body" style="margin-top:0.5rem">' + (L ? L.renderBody(q.question) : esc(q.question)) + "</div>" +
                      '<div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;padding-top:0.55rem;border-top:1px solid var(--line);margin-top:0.5rem">' +
                        '<input type="text" data-qa-reason="' + esc(q.id) + '" placeholder="Optional moderation note…" style="flex:1;min-width:180px;padding:0.36rem 0.7rem;font-size:0.8rem" />' +
                        '<button type="button" class="button primary" style="padding:0.34rem 0.85rem;font-size:0.78rem" data-mod-qa="' + esc(q.id) + '" data-qa-act="approve_q">Approve Q</button>' +
                        '<button type="button" class="button ghost" style="padding:0.34rem 0.85rem;font-size:0.78rem;border-color:#b91c1c;color:#b91c1c" data-mod-qa="' + esc(q.id) + '" data-qa-act="reject_q">Reject Q</button>' +
                      "</div>" +
                      (q.answer
                        ? '<div class="qa-answer" style="margin-top:0.75rem">' +
                            '<div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap">' +
                              '<span class="form-note" style="margin:0">Maker answer by @' + esc(q.answeredBy || q.makerUsername) + "</span>" +
                              '<span class="dash-status-pill ' + aCls + '">A: ' + esc(q.answerStatus) + "</span>" +
                            "</div>" +
                            '<div class="comm-body" style="margin-top:0.35rem">' + (L ? L.renderBody(q.answer) : esc(q.answer)) + "</div>" +
                            '<div style="display:flex;gap:0.45rem;margin-top:0.5rem;flex-wrap:wrap">' +
                              '<button type="button" class="button primary" style="padding:0.3rem 0.8rem;font-size:0.76rem" data-mod-qa="' + esc(q.id) + '" data-qa-act="approve_a">Approve Answer</button>' +
                              '<button type="button" class="button ghost" style="padding:0.3rem 0.8rem;font-size:0.76rem;border-color:#b91c1c;color:#b91c1c" data-mod-qa="' + esc(q.id) + '" data-qa-act="reject_a">Reject Answer</button>' +
                            "</div>" +
                          "</div>"
                        : "") +
                    "</div>";
                  }).join("")
                : '<p class="form-note">No Ask-the-Maker questions submitted yet.</p>';
            } else if (activeTab === "comments") {
              bodyHtml = pComments.length
                ? pComments.map(function (c) {
                    return '<div class="dash-card" style="margin-bottom:0.85rem">' +
                      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap">' +
                        '<div><strong>' + esc(c.slug) + '</strong> <span class="feed-count">#' + esc(c.id) + '</span>' +
                        '<p class="form-note" style="margin:0.15rem 0 0">By @' + esc(c.user || "unknown") + " &middot; " + esc((c.at || "").slice(0, 16).replace("T", " ")) + "</p></div>" +
                        '<span class="dash-status-pill is-warn">pending</span>' +
                      "</div>" +
                      '<p style="margin:0.55rem 0;line-height:1.55">' + esc(c.text || "") + "</p>" +
                      '<div style="display:flex;gap:0.45rem;flex-wrap:wrap;padding-top:0.5rem;border-top:1px solid var(--line)">' +
                        '<button type="button" class="button primary" style="padding:0.34rem 0.85rem;font-size:0.78rem" data-mod-pc-id="' + esc(c.id) + '" data-mod-pc-slug="' + esc(c.slug) + '" data-mod-pc-act="approve">Approve</button>' +
                        '<button type="button" class="button ghost" style="padding:0.34rem 0.85rem;font-size:0.78rem;border-color:#b91c1c;color:#b91c1c" data-mod-pc-id="' + esc(c.id) + '" data-mod-pc-slug="' + esc(c.slug) + '" data-mod-pc-act="reject">Reject</button>' +
                      "</div></div>";
                  }).join("")
                : '<p class="form-note">No pending product comments to moderate.</p>';
            } else if (activeTab === "subs") {
              var pagBar = (subsPag.hasMore || subsPag.offset > 0)
                ? '<div style="display:flex;align-items:center;gap:0.6rem;margin-bottom:0.8rem;flex-wrap:wrap">' +
                    '<span class="form-note" style="margin:0">Showing ' + (subsPag.offset + 1) + "&ndash;" + (subsPag.offset + subs.length) + " of " + Number(subsPag.total || subs.length) + "</span>" +
                    (subsPag.offset > 0 ? '<button type="button" class="button ghost" style="padding:0.28rem 0.7rem;font-size:0.78rem" id="subs-prev-btn">&larr; Prev</button>' : "") +
                    (subsPag.hasMore ? '<button type="button" class="button ghost" style="padding:0.28rem 0.7rem;font-size:0.78rem" id="subs-next-btn">Next &rarr;</button>' : "") +
                  "</div>"
                : "";
              bodyHtml = pagBar + (subs.length
                ? subs.map(function (s) {
                    return '<div class="dash-card" style="margin-bottom:0.8rem">' +
                      "<h3>" + esc(s.ref) + " — " + esc(s.name) +
                        (s.featured || s.sponsored ? ' <span class="pill-featured">Sponsored</span>' : "") +
                        (s.verified ? ' <span class="pill-verified">&#10003; Verified</span>' : "") +
                      "</h3>" +
                      '<p class="form-note">' + esc(s.url) + " &middot; " + esc(s.pathLabel || s.path) + " &middot; <strong>" + esc(s.status) + "</strong> &middot; launch " + esc(s.launchDate) + "<br>" + esc(s.email) + (s.username ? " (@" + esc(s.username) + ")" : "") + "</p>" +
                      '<div style="display:flex;flex-wrap:wrap;gap:0.45rem;margin-top:0.5rem">' +
                        ["approve", "whitelist", "launch", "feature", "reject"].map(function (act) {
                          return '<button type="button" class="button ghost" style="padding:0.32rem 0.75rem;font-size:0.78rem" data-admin-ref="' + esc(s.ref) + '" data-admin-act="' + act + '">' + act + "</button>";
                        }).join("") +
                      "</div></div>";
                  }).join("")
                : '<p class="form-note">No tool submissions in Redis queue yet.</p>');
            } else if (activeTab === "users") {
              bodyHtml = users.length
                ? '<div class="dash-card" style="margin-bottom:0.85rem"><h3>Maker Accounts (' + users.length + ')</h3><p class="form-note" style="margin:0 0 0.7rem">Assign the honest <strong>Founder</strong> badge (and exemption from verification / rate limits) only via admin. Reset 2FA only after confirming a lost-phone recovery request — the user receives an email notice.</p><div style="overflow-x:auto"><table class="pay-table"><thead><tr><th>User</th><th>Email</th><th>Status</th><th>2FA</th><th>Role</th><th>Actions</th></tr></thead><tbody>' +
                    users.map(function (u) {
                      var vBadge = u.emailVerified
                        ? '<span class="dash-status-pill is-ok">' + (u.grandfathered ? "Verified (legacy)" : "Verified") + "</span>"
                        : '<span class="dash-status-pill is-warn">Unverified</span>';
                      var tfBadge = u.twoFactorEnabled
                        ? '<span class="dash-status-pill is-ok">Enabled</span>'
                        : '<span class="feed-count">Off</span>';
                      var rBadge = u.isFounder
                        ? '<span class="badge-founder">Founder</span>'
                        : '<span class="feed-count">user</span>';
                      var nextRole = u.isFounder ? "user" : "founder";
                      return "<tr>" +
                        "<td><strong>" + esc(u.name || u.username) + '</strong><br><span class="form-note">@' + esc(u.username) + "</span></td>" +
                        "<td>" + esc(u.email) + (u.pendingEmail ? '<br><span class="form-note">Pending: ' + esc(u.pendingEmail) + "</span>" : "") + "</td>" +
                        "<td>" + vBadge + "</td>" +
                        "<td>" + tfBadge + "</td>" +
                        "<td>" + rBadge + "</td>" +
                        '<td style="white-space:nowrap">' +
                          '<button type="button" class="button ghost" style="padding:0.25rem 0.65rem;font-size:0.75rem" data-user-role="' + esc(u.username) + '" data-next-role="' + nextRole + '">' + (u.isFounder ? "Remove Founder" : "Make Founder") + "</button> " +
                          (!u.emailVerified ? '<button type="button" class="button primary" style="padding:0.25rem 0.65rem;font-size:0.75rem" data-user-verify="' + esc(u.username) + '">Mark Verified</button> ' : "") +
                          (u.twoFactorEnabled ? '<button type="button" class="button ghost" style="padding:0.25rem 0.65rem;font-size:0.75rem;border-color:#b91c1c;color:#b91c1c" data-user-reset2fa="' + esc(u.username) + '">Reset 2FA</button>' : "") +
                        "</td>" +
                      "</tr>";
                    }).join("") +
                  "</tbody></table></div></div>"
                : '<p class="form-note">No user accounts found yet.</p>';
            } else if (activeTab === "payments") {
              var slotSummary =
                '<div class="dash-card" style="margin-bottom:0.85rem">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap">' +
                    '<h3 style="margin:0">Featured Slots: ' + Number(featSlots.used || 0) + " / " + Number(featSlots.max || 5) + " active</h3>" +
                    '<span class="dash-status-pill ' + (featSlots.full ? "is-warn" : "is-ok") + '">' + (featSlots.full ? "Full — Waitlist Open" : Number(featSlots.available) + " open") + "</span>" +
                  "</div>" +
                  ((featSlots.waitlist || []).length
                    ? '<p class="form-note" style="margin:0.55rem 0 0.25rem"><strong>Waiting list (' + featSlots.waitlist.length + '):</strong></p><ul style="margin:0;padding-left:1.2rem;font-size:0.84rem">' +
                        featSlots.waitlist.map(function (w) {
                          return "<li><strong>" + esc(w.toolName || w.ref) + "</strong> (<code>" + esc(w.ref) + "</code>) — @" + esc(w.username) + " &middot; " + esc((w.joinedAt || "").slice(0, 10)) + "</li>";
                        }).join("") +
                      "</ul>"
                    : '<p class="form-note" style="margin:0.4rem 0 0">Featured waiting list is empty.</p>') +
                "</div>";
              bodyHtml = slotSummary + (payments.length
                ? payments.map(function (p) {
                    var stCls = p.status === "completed" ? "is-ok" : (p.status === "revoked" || p.status === "failed") ? "is-err" : "is-warn";
                    return '<div class="dash-card" style="margin-bottom:0.8rem">' +
                      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;flex-wrap:wrap">' +
                        "<div><h3 style=\"margin:0\">" + esc(p.receiptNo || p.orderId) + " — $" + esc(p.amount) + " " + esc(p.currency || "USD") + '</h3>' +
                        '<p class="form-note" style="margin:0.15rem 0 0">' + esc(p.planLabel || p.plan) + " &middot; <strong>" + esc(p.toolName || p.ref) + "</strong> (" + esc(p.ref) + ") &middot; @" + esc(p.username) + " &middot; Order <code>" + esc(p.orderId) + "</code>" + (p.captureId ? " &middot; Capture <code>" + esc(p.captureId) + "</code>" : "") + "</p></div>" +
                        '<span class="dash-status-pill ' + stCls + '">' + esc(p.status) + "</span>" +
                      "</div>" +
                      (p.status === "completed"
                        ? '<div style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-top:0.6rem;align-items:center">' +
                            '<input type="text" data-revoke-reason="' + esc(p.orderId) + '" placeholder="Refund / revoke reason (optional)" style="flex:1;min-width:180px;padding:0.38rem 0.7rem;font-size:0.8rem" />' +
                            '<button type="button" class="button ghost" style="padding:0.32rem 0.85rem;font-size:0.78rem;border-color:#b91c1c;color:#b91c1c" data-revoke-order="' + esc(p.orderId) + '">Revoke / Refund</button>' +
                          "</div>"
                        : (p.revokeReason ? '<p class="form-note" style="margin:0.4rem 0 0">Note: ' + esc(p.revokeReason) + "</p>" : "")) +
                    "</div>";
                  }).join("")
                : '<p class="form-note">No payments recorded yet.</p>');
            } else if (activeTab === "newsletter") {
              var nlNotice = nl.emailConfigured
                ? '<div class="dash-card" style="margin-bottom:0.85rem;padding:0.75rem 1rem"><p class="form-note" style="margin:0"><strong>Email provider connected (Resend).</strong> Duplicate sends are blocked automatically and unsubscribes are honoured instantly.</p></div>'
                : '<div class="key-box" style="margin-bottom:0.85rem"><p style="margin:0;font-size:0.88rem"><strong>Email sending disabled:</strong> Set <code>RESEND_API_KEY</code> and <code>EMAIL_FROM</code> in Vercel Environment Variables to enable double opt-in delivery, weekly digests, and launch-day reminders. Subscribers are still collected honestly in Redis.</p></div>';
              bodyHtml = nlNotice +
                '<div class="dash-stats-grid" style="margin-bottom:0.9rem">' +
                  '<div class="dash-stat"><strong>' + Number(nl.confirmedCount || 0) + "</strong><span>Confirmed</span></div>" +
                  '<div class="dash-stat"><strong>' + Number(nl.pendingCount || 0) + "</strong><span>Pending Opt-In</span></div>" +
                  '<div class="dash-stat"><strong>' + Number(nl.unsubscribedCount || 0) + "</strong><span>Unsubscribed</span></div>" +
                  '<div class="dash-stat"><strong>' + Number(nl.suppressedCount || 0) + "</strong><span>Suppressed</span></div>" +
                  '<div class="dash-stat"><strong>' + Number(nl.reminderCount || 0) + "</strong><span>Launch Reminders</span></div>" +
                "</div>" +
                '<div class="dash-card" style="margin-bottom:0.9rem">' +
                  "<h3>Send Weekly Digest</h3>" +
                  '<p class="form-note" style="margin:0 0 0.6rem">Sends once per ISO week to confirmed, non-unsubscribed subscribers only.</p>' +
                  '<div style="display:flex;flex-direction:column;gap:0.5rem">' +
                    '<input type="text" id="digest-subject" placeholder="Optional custom subject…" style="padding:0.42rem 0.75rem;font-size:0.86rem" />' +
                    '<textarea id="digest-note" rows="2" placeholder="Optional intro note for this week…" style="padding:0.42rem 0.75rem;font-size:0.86rem"></textarea>' +
                    '<button type="button" id="send-digest-btn" class="button primary" style="align-self:flex-start"' + (nl.emailConfigured ? "" : " disabled") + '>' + (nl.emailConfigured ? "Send Weekly Digest" : "Sending disabled (configure Resend)") + "</button>" +
                    '<p id="digest-status" class="form-note" role="status" style="margin:0"></p>' +
                  "</div>" +
                "</div>" +
                '<div class="dash-card" style="margin-bottom:0.9rem"><h3>Launch-Day Reminders</h3>' +
                  ((nl.reminderSlugs || []).length
                    ? nl.reminderSlugs.map(function (rs) {
                        return '<div class="dash-notif-item" style="margin-top:0.5rem"><div><strong>' + esc(rs.slug) + '</strong><p>' + rs.count + " subscribed &middot; " + rs.sentCount + ' sent</p></div><button type="button" class="button ghost" style="padding:0.3rem 0.8rem;font-size:0.78rem" data-send-reminders="' + esc(rs.slug) + '"' + (nl.emailConfigured ? "" : " disabled") + ">Send launch-day email</button></div>";
                      }).join("")
                    : '<p class="form-note" style="margin:0.35rem 0 0">No launch reminder signups yet.</p>') +
                "</div>" +
                '<div class="dash-card"><h3>Digest Send History</h3>' +
                  ((nl.recentDigests || []).length
                    ? '<div style="overflow-x:auto"><table class="pay-table"><thead><tr><th>Week ID</th><th>Sent</th><th>Skipped</th><th>Failed</th><th>Time (UTC)</th></tr></thead><tbody>' +
                        nl.recentDigests.map(function (d) {
                          return "<tr><td><code>" + esc(d.digestId) + "</code></td><td>" + d.sent + "</td><td>" + d.skipped + "</td><td>" + d.failed + "</td><td>" + esc((d.at || "").slice(0, 16).replace("T", " ")) + "</td></tr>";
                        }).join("") +
                      "</tbody></table></div>"
                    : '<p class="form-note" style="margin:0.35rem 0 0">No digests sent yet.</p>') +
                "</div>";
            } else if (activeTab === "ips") {
              bodyHtml =
                '<div class="dash-card" style="margin-bottom:0.85rem"><h3>Block an abusive IP</h3>' +
                '<div style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-top:0.5rem">' +
                  '<input type="text" id="block-ip-input" placeholder="e.g. 203.0.113.42" style="flex:1;min-width:160px;padding:0.45rem 0.75rem;font-size:0.86rem" />' +
                  '<input type="text" id="block-ip-reason" placeholder="Reason (optional)" style="flex:1;min-width:180px;padding:0.45rem 0.75rem;font-size:0.86rem" />' +
                  '<button type="button" id="block-ip-btn" class="button primary" style="padding:0.42rem 0.95rem;font-size:0.82rem">Block IP</button>' +
                "</div></div>" +
                (blocked.length
                  ? blocked.map(function (b) {
                      return '<div class="dash-notif-item" style="margin-bottom:0.55rem"><div><strong>' + esc(b.ip) + '</strong><p>' + esc(b.reason) + " &middot; " + esc((b.at || "").slice(0, 16)) + '</p></div><button type="button" class="button ghost" style="padding:0.3rem 0.75rem;font-size:0.78rem" data-unblock-ip="' + esc(b.ip) + '">Unblock</button></div>';
                    }).join("")
                  : '<p class="form-note">No IPs currently blocked.</p>');
            } else {
              bodyHtml = audit.length
                ? '<table><thead><tr><th>Time (UTC)</th><th>Action</th><th>Target</th><th>IP</th><th>Detail</th></tr></thead><tbody>' +
                    audit.map(function (a) {
                      return "<tr><td>" + esc((a.at || "").slice(0, 19).replace("T", " ")) + "</td><td><code>" + esc(a.action) + "</code></td><td>" + esc(a.target) + "</td><td>" + esc(a.ip) + "</td><td>" + esc(a.detail) + "</td></tr>";
                    }).join("") +
                  "</tbody></table>"
                : '<p class="form-note">No admin audit entries yet.</p>';
            }

            out.innerHTML = tabsHtml + bodyHtml;
            out.querySelectorAll("[data-admin-tab]").forEach(function (t) {
              t.addEventListener("click", function () { activeTab = t.getAttribute("data-admin-tab"); loadAdmin(); });
            });
            out.querySelectorAll("[data-mod-post]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var id = btn.getAttribute("data-mod-post");
                var act = btn.getAttribute("data-mod-act");
                var rInput = out.querySelector('[data-reason-for="' + id + '"]');
                adminPost({ type: "post", id: id, action: act, reason: rInput ? rInput.value.trim() : "" }).then(handlePostResult);
              });
            });
            out.querySelectorAll("[data-mod-qa]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var id = btn.getAttribute("data-mod-qa");
                var act = btn.getAttribute("data-qa-act");
                var rInput = out.querySelector('[data-qa-reason="' + id + '"]');
                adminPost({ type: "qa", id: id, action: act, reason: rInput ? rInput.value.trim() : "" }).then(handlePostResult);
              });
            });
            out.querySelectorAll("[data-mod-pc-id]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                btn.disabled = true;
                adminPost({
                  type: "product_comment",
                  slug: btn.getAttribute("data-mod-pc-slug"),
                  id: btn.getAttribute("data-mod-pc-id"),
                  action: btn.getAttribute("data-mod-pc-act"),
                }).then(handlePostResult);
              });
            });
            var prevBtn = document.getElementById("subs-prev-btn");
            if (prevBtn) {
              prevBtn.addEventListener("click", function () {
                subsOffset = Math.max(0, subsOffset - subsLimit);
                loadAdmin();
              });
            }
            var nextBtn = document.getElementById("subs-next-btn");
            if (nextBtn) {
              nextBtn.addEventListener("click", function () {
                subsOffset = subsPag.nextOffset || (subsOffset + subsLimit);
                loadAdmin();
              });
            }
            var blkBtn = document.getElementById("block-ip-btn");
            if (blkBtn) {
              blkBtn.addEventListener("click", function () {
                var ipVal = (document.getElementById("block-ip-input").value || "").trim();
                if (!ipVal) return;
                adminPost({ type: "ip", action: "block", ip: ipVal, reason: (document.getElementById("block-ip-reason").value || "").trim() }).then(handlePostResult);
              });
            }
            out.querySelectorAll("[data-unblock-ip]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                adminPost({ type: "ip", action: "unblock", ip: btn.getAttribute("data-unblock-ip") }).then(handlePostResult);
              });
            });
            out.querySelectorAll("[data-user-role]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var uname = btn.getAttribute("data-user-role");
                var role = btn.getAttribute("data-next-role");
                btn.disabled = true;
                adminPost({ type: "user", action: "set_role", username: uname, role: role }).then(handlePostResult);
              });
            });
            out.querySelectorAll("[data-user-verify]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var uname = btn.getAttribute("data-user-verify");
                btn.disabled = true;
                adminPost({ type: "user", action: "set_verified", username: uname, verified: true }).then(handlePostResult);
              });
            });
            out.querySelectorAll("[data-user-reset2fa]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var uname = btn.getAttribute("data-user-reset2fa");
                if (!confirm("Reset authenticator 2FA and invalidate all backup codes for @" + uname + "? They will receive an email notification.")) return;
                btn.disabled = true;
                adminPost({ type: "user", action: "reset_2fa", username: uname }).then(handlePostResult);
              });
            });
            out.querySelectorAll("[data-admin-act]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                adminPost({ ref: btn.getAttribute("data-admin-ref"), action: btn.getAttribute("data-admin-act") }).then(handlePostResult);
              });
            });
            out.querySelectorAll("[data-revoke-order]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var oid = btn.getAttribute("data-revoke-order");
                if (!confirm("Revoke this upgrade and mark payment " + oid + " as refunded/revoked?")) return;
                var rInp = out.querySelector('[data-revoke-reason="' + oid + '"]');
                adminPost({ type: "payment", orderId: oid, action: "revoke", reason: rInp ? rInp.value.trim() : "" }).then(handlePostResult);
              });
            });
            var sendDigestBtn = document.getElementById("send-digest-btn");
            if (sendDigestBtn) {
              sendDigestBtn.addEventListener("click", function () {
                if (!confirm("Send this week's digest batch (up to 25 recipients per click) to confirmed, non-suppressed subscribers?")) return;
                sendDigestBtn.disabled = true;
                var stEl = document.getElementById("digest-status");
                if (stEl) stEl.textContent = "Sending digest batch…";
                adminPost({
                  type: "newsletter",
                  action: "send_digest",
                  subject: (document.getElementById("digest-subject") || {}).value || "",
                  note: (document.getElementById("digest-note") || {}).value || "",
                  resume: true,
                }).then(function (res) {
                  if (res.status === 401) {
                    showLoginView((res.j && res.j.error) || "Session expired. Please sign in again.");
                    return;
                  }
                  if (stEl) {
                    if (res.ok && res.j.digest) {
                      var dg = res.j.digest;
                      stEl.textContent = "Sent: " + dg.sent + ", skipped: " + dg.skipped + ", failed: " + dg.failed +
                        (dg.hasMore ? " (batch paused at " + dg.nextCursor + "/" + dg.total + " — click again to continue)" : " (complete)");
                    } else {
                      stEl.textContent = (res.j && res.j.error) || "Send failed.";
                    }
                  }
                  setTimeout(loadAdmin, 500);
                });
              });
            }
            out.querySelectorAll("[data-send-reminders]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var slug = btn.getAttribute("data-send-reminders");
                if (!confirm("Send one-time launch-day reminder batch (up to 25 recipients) for " + slug + "?")) return;
                btn.disabled = true;
                adminPost({ type: "newsletter", action: "send_reminders", slug: slug, resume: true }).then(handlePostResult);
              });
            });
          }).catch(function () { out.innerHTML = '<p class="form-note">Admin API unavailable on this host.</p>'; });
    }

    // Check existing 2-hour admin session cookie (or server config) without triggering lockout
    fetch("/api/admin/?action=session", { credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (s) {
        if (s && s.configured === false) {
          af.style.display = "none";
          out.innerHTML = '<p class="form-note">' + esc(s.error || "Admin panel is not configured on this server.") + "</p>";
          return;
        }
        if (s && s.authenticated) {
          showSignedInView(s.expiresAt);
          loadAdmin();
        }
      })
      .catch(function () {});
  }

  /* ------------------------------------------------------------------
     Queue Page: Real Launch of the Day / Week Winners + Voting + Notify Me
     ------------------------------------------------------------------ */
  var qw = document.getElementById("queue-winners");
  var qv = document.getElementById("queue-voting");
  if (qw || qv) {
    function loadQueueBoard() {
      fetch("/api/board/", { credentials: "same-origin" })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error("board error");
          var b = res.j || {};
          if (qw) {
            function wCard(label, item, isWeek) {
              var cls = isWeek ? "winner-card is-week" : "winner-card";
              var pillCls = isWeek ? "winner-pill is-week" : "winner-pill";
              var svgFile = isWeek ? "badge-winner-week.svg" : "badge-winner-day.svg";
              if (!item) {
                return '<article class="' + cls + '">' +
                  '<span class="' + pillCls + '" style="align-self:flex-start">' + esc(label) + "</span>" +
                  '<p class="form-note" style="margin:0">Voting open — no winner yet. Winners appear once real community votes are cast.</p>' +
                  '<img class="winner-badge-preview" src="/assets/' + svgFile + '" alt="' + esc(label) + ' badge preview" width="248" height="52" loading="lazy" />' +
                "</article>";
              }
              var href = item.isStatic ? item.url : "/p/" + encodeURIComponent(item.slug || "") + "/";
              var snippet = '<a href="https://lookforit.xyz/p/' + encodeURIComponent(item.slug || "") + '/?ref=badge" target="_blank" rel="noopener"><img src="https://lookforit.xyz/assets/' + svgFile + '" alt="' + esc(label) + ' on LookForIt.xyz" width="248" height="52" loading="lazy"></a>';
              var vCount = Number(item.upvotes || 0);
              return '<article class="' + cls + '">' +
                '<div class="rail-card-head" style="margin:0"><span class="' + pillCls + '">' + esc(label) + '</span><span class="feed-count">&#9650; ' + vCount + (vCount === 1 ? " vote" : " votes") + "</span></div>" +
                '<h3><a href="' + esc(href) + '">' + esc(item.name) + "</a></h3>" +
                '<p style="margin:0;font-size:0.88rem;color:var(--ink-2)">' + esc(item.tagline || "") + "</p>" +
                '<img class="winner-badge-preview" src="/assets/' + svgFile + '" alt="' + esc(label) + ' badge" width="248" height="52" loading="lazy" />' +
                '<textarea readonly rows="2" aria-label="Winner badge HTML" style="font-family:var(--mono);font-size:0.72rem">' + esc(snippet) + "</textarea>" +
                '<button type="button" class="button ghost" style="align-self:flex-start;padding:0.3rem 0.8rem;font-size:0.78rem" data-copy-snippet="' + esc(snippet) + '">Copy winner badge</button>' +
              "</article>";
            }
            qw.innerHTML = '<div class="winner-grid">' +
              wCard("Launch of the Day", b.winnerDay, false) +
              wCard("Launch of the Week", b.winnerWeek, true) +
            "</div>";
            qw.querySelectorAll("[data-copy-snippet]").forEach(function (btn) {
              btn.addEventListener("click", function () { copyText(btn.getAttribute("data-copy-snippet") || "", btn); });
            });
          }

          if (qv) {
            var all = [].concat(b.today || [], b.thisWeek || [], b.upcoming || []);
            if (!all.length) {
              qv.innerHTML = '<p class="form-note">No launches scheduled right now. <a href="/submit/">Submit your tool</a>.</p>';
              return;
            }
            var todayIso = new Date().toISOString().slice(0, 10);
            qv.innerHTML = all.map(function (s) {
              var href = s.isStatic ? s.url : "/p/" + encodeURIComponent(s.slug || "") + "/";
              var isUpcoming = s.launchDate && s.launchDate > todayIso;
              var notifyBtn = isUpcoming
                ? '<button type="button" class="button ghost" style="padding:0.28rem 0.72rem;font-size:0.76rem" data-notify-open="' + esc(s.slug || "") + '">Notify me</button>'
                : "";
              var voteControl = s.isStatic
                ? '<span class="rail-item-date">Scheduled</span>'
                : '<button type="button" class="vote-btn' + (s.viewerUpvoted ? " is-upvoted" : "") + '" aria-pressed="' + (s.viewerUpvoted ? "true" : "false") + '" data-queue-vote="' + esc(s.slug || "") + '">&#9650; ' + Number(s.upvotes || 0) + "</button>";
              var qBadges =
                (s.featured || s.sponsored ? ' <span class="pill-featured">Sponsored</span>' : "") +
                (s.verified ? ' <span class="pill-verified">&#10003; Verified</span>' : "");
              return '<div class="dash-card" style="padding:0.85rem 1rem">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">' +
                  '<div>' +
                    '<a href="' + esc(href) + '" style="font-weight:700;color:var(--ink);text-decoration:none">' + esc(s.name) + "</a>" + qBadges +
                    '<p class="form-note" style="margin:0.2rem 0 0">' + esc(s.tagline || "") + " &middot; Launch <strong>" + esc(s.launchDate || "TBD") + "</strong> &middot; " + esc(s.status || "") + "</p>" +
                  "</div>" +
                  '<div style="display:flex;gap:0.45rem;align-items:center;flex-wrap:wrap">' + notifyBtn + voteControl + "</div>" +
                "</div>" +
                (isUpcoming
                  ? '<form class="notify-inline-form" data-notify-form="' + esc(s.slug || "") + '" data-notify-name="' + esc(s.name) + '" data-notify-date="' + esc(s.launchDate || "") + '" style="display:none">' +
                      '<div style="display:flex;gap:0.45rem;flex-wrap:wrap">' +
                        '<input type="email" name="email" required placeholder="you@example.com" aria-label="Email for launch reminder" style="flex:1;min-width:180px;padding:0.36rem 0.7rem;font-size:0.82rem" />' +
                        '<input type="text" name="company_website_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;" aria-hidden="true" />' +
                        '<button type="submit" class="button primary" style="padding:0.35rem 0.85rem;font-size:0.78rem">Remind me once</button>' +
                      "</div>" +
                      '<label class="nl-consent"><input type="checkbox" name="consent" required /><span>One email on launch day for ' + esc(s.name) + ', nothing more. I consent under DPDP Act.</span></label>' +
                      '<p class="form-note" data-notify-status style="margin:0"></p>' +
                    "</form>"
                  : "") +
              "</div>";
            }).join("");

            qv.querySelectorAll("[data-notify-open]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var slug = btn.getAttribute("data-notify-open");
                var f = qv.querySelector('[data-notify-form="' + slug + '"]');
                if (f) f.style.display = f.style.display === "none" ? "flex" : "none";
              });
            });

            qv.querySelectorAll("[data-notify-form]").forEach(function (f) {
              f.addEventListener("submit", function (ev) {
                ev.preventDefault();
                var st = f.querySelector("[data-notify-status]");
                if (st) st.textContent = "Saving…";
                fetch("/api/newsletter/?action=notify", {
                  method: "POST",
                  credentials: "same-origin",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    slug: f.getAttribute("data-notify-form"),
                    toolName: f.getAttribute("data-notify-name"),
                    launchDate: f.getAttribute("data-notify-date"),
                    email: f.elements.email.value.trim(),
                    consent: Boolean(f.elements.consent && f.elements.consent.checked),
                    hp: f.elements.company_website_hp ? f.elements.company_website_hp.value : "",
                  }),
                })
                  .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
                  .then(function (x) {
                    if (st) st.textContent = (x.j && (x.j.message || x.j.error)) || (x.ok ? "Reminder saved!" : "Could not save reminder.");
                    if (x.ok) f.reset();
                  })
                  .catch(function () { if (st) st.textContent = "Reminder service unavailable right now."; });
              });
            });

            qv.querySelectorAll("[data-queue-vote]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var slug = btn.getAttribute("data-queue-vote");
                var stEl = document.getElementById("queue-vote-status");
                btn.disabled = true;
                fetch("/api/product/?slug=" + encodeURIComponent(slug), {
                  method: "POST",
                  credentials: "same-origin",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "upvote" }),
                })
                  .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
                  .then(function (y) {
                    btn.disabled = false;
                    if (y.ok) {
                      if (stEl) stEl.textContent = y.j.upvoted ? "Vote recorded ✓" : "Vote removed.";
                      loadQueueBoard();
                    } else if (stEl) {
                      stEl.textContent = y.j.error || "Sign in to upvote launches.";
                    }
                  })
                  .catch(function () {
                    btn.disabled = false;
                    if (stEl) stEl.textContent = "Voting API unavailable right now.";
                  });
              });
            });
          }
        })
        .catch(function () {
          if (qw) qw.innerHTML = '<p class="form-note">Live winners unavailable on this host right now.</p>';
          if (qv) qv.innerHTML = '<p class="form-note">Live queue unavailable on this host right now.</p>';
        });
    }
    loadQueueBoard();
  }
})();
