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
      fetch("/api/verify-badge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: url, slug: slugify(nameI.value) }) })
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
      data.hp = form.elements.company_website_hp ? form.elements.company_website_hp.value : "";
      data.slug = slugify(data.name);
      try { data.username = localStorage.getItem("lfi-username") || ""; } catch (e) { data.username = ""; }
      data.ref = refCode();
      var fast = data.path.indexOf("fast") > -1;
      data.launchDate = fast ? new Date(Date.now() + 48 * 3600 * 1000).toISOString().slice(0, 10) : nextLaunchDate().toISOString().slice(0, 10);
      data.status = data.path.indexOf("badge") === 0 ? "Whitelisted — verification pending" : "Waitlist — review pending";
      data.submittedAt = new Date().toISOString();

      var fees = {
        badge: "Free (badge — Monday queue)",
        nobadge: "$19 one-time",
        "badge-fast": "+$29 fast-track",
        "nobadge-fast": "$48 ($19+$29)",
        featured: "$49/month Featured (Sponsored)",
        verified: "$9/month Verified add-on",
      };
      var lines = [
        "LookForIt launch submission " + data.ref,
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
      var mailto = "mailto:founder@syedsenterprises.org?subject=" + encodeURIComponent("LookForIt submission " + data.ref + " — " + data.name) + "&body=" + encodeURIComponent(lines.join("\n"));
      var result = document.getElementById("submit-result");
      result.innerHTML = '<p class="form-note">Saving submission to the launch queue…</p>';

      fetch("/api/submit", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (res.ok && res.j && res.j.stored) {
            try { localStorage.setItem("lfi-submission-" + data.ref, JSON.stringify(data)); localStorage.setItem("lfi-last-ref", data.ref); } catch (e) {}
            result.innerHTML =
              '<div class="key-box"><h3>Saved to launch queue: ' + esc(data.ref) + "</h3>" +
              "<p>Status: <strong>" + esc(data.status) + "</strong><br>" +
              "Estimated launch date: <strong>" + esc(data.launchDate) + "</strong>" + (fast ? " (fast-track, within 48h after approval &amp; payment)" : " (Monday launch queue)") + "<br>" +
              "Fee: <strong>" + esc(fees[data.path]) + "</strong> — invoiced via PayPal only after manual approval.</p>" +
              '<p style="display:flex;gap:0.5rem;flex-wrap:wrap">' +
                (res.j.linkedToAccount ? '<a class="button primary" href="/dashboard/#tools">View in Dashboard</a>' : '<a class="button primary" href="/queue/">Check queue status</a>') +
                '<a class="button ghost" href="' + mailto + '">Send optional email copy</a>' +
              "</p></div>";
          } else {
            result.innerHTML =
              '<div class="key-box"><h3>Queue entry prepared: ' + esc(data.ref) + "</h3>" +
              "<p>" + esc((res.j && res.j.note) || "Database not connected yet — send the prefilled email to complete submission.") + "</p>" +
              '<p><a class="button primary" href="' + mailto + '">Send confirmation email</a> <a class="button ghost" href="/queue/">Check status</a></p></div>';
          }
          result.scrollIntoView({ behavior: "smooth", block: "center" });
        })
        .catch(function () {
          result.innerHTML =
            '<div class="key-box"><h3>Queue entry prepared: ' + esc(data.ref) + "</h3>" +
            "<p>Server API unreachable — send the prefilled email to complete your submission.</p>" +
            '<p><a class="button primary" href="' + mailto + '">Send confirmation email</a></p></div>';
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
      fetch("/api/status?ref=" + encodeURIComponent(ref)).then(function (r) { return r.json(); }).then(function (j) {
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
    af.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var out = document.getElementById("admin-result");
      var pass = document.getElementById("admin-pass").value;
      var L = window.LookForItCode;
      out.textContent = "Loading queues from Upstash Redis…";
      function loadAdmin() {
        fetch("/api/admin", { headers: { "x-admin-password": pass } })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (x) {
            if (!x.ok) { out.innerHTML = '<p class="form-note">' + esc(x.j.error || "Admin unavailable.") + "</p>"; return; }
            var subs = x.j.submissions || [];
            var posts = x.j.posts || [];
            var payments = x.j.payments || [];
            var audit = x.j.audit || [];
            var blocked = x.j.blockedIps || [];
            var pendingN = Number(x.j.pendingPostCount || 0);

            var tabsHtml =
              '<div class="admin-tabs" role="group" aria-label="Moderation queues" style="flex-wrap:wrap">' +
                '<button type="button" class="admin-tab" data-admin-tab="posts" aria-pressed="' + (activeTab === "posts" ? "true" : "false") + '">Community Posts' + (pendingN ? " (" + pendingN + " pending)" : " (" + posts.length + ")") + "</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="subs" aria-pressed="' + (activeTab === "subs" ? "true" : "false") + '">Tool Submissions (' + subs.length + ")</button>" +
                '<button type="button" class="admin-tab" data-admin-tab="payments" aria-pressed="' + (activeTab === "payments" ? "true" : "false") + '">Payments (' + payments.length + ")</button>" +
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
            } else if (activeTab === "subs") {
              bodyHtml = subs.length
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
                : '<p class="form-note">No tool submissions in Redis queue yet.</p>';
            } else if (activeTab === "payments") {
              bodyHtml = payments.length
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
                : '<p class="form-note">No payments recorded yet.</p>';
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
                fetch("/api/admin", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "x-admin-password": pass },
                  body: JSON.stringify({ type: "post", id: id, action: act, reason: rInput ? rInput.value.trim() : "" }),
                }).then(loadAdmin);
              });
            });
            var blkBtn = document.getElementById("block-ip-btn");
            if (blkBtn) {
              blkBtn.addEventListener("click", function () {
                var ipVal = (document.getElementById("block-ip-input").value || "").trim();
                if (!ipVal) return;
                fetch("/api/admin", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "x-admin-password": pass },
                  body: JSON.stringify({ type: "ip", action: "block", ip: ipVal, reason: (document.getElementById("block-ip-reason").value || "").trim() }),
                }).then(loadAdmin);
              });
            }
            out.querySelectorAll("[data-unblock-ip]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                fetch("/api/admin", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "x-admin-password": pass },
                  body: JSON.stringify({ type: "ip", action: "unblock", ip: btn.getAttribute("data-unblock-ip") }),
                }).then(loadAdmin);
              });
            });
            out.querySelectorAll("[data-admin-act]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                fetch("/api/admin", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "x-admin-password": pass },
                  body: JSON.stringify({ ref: btn.getAttribute("data-admin-ref"), action: btn.getAttribute("data-admin-act") }),
                }).then(loadAdmin);
              });
            });
            out.querySelectorAll("[data-revoke-order]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var oid = btn.getAttribute("data-revoke-order");
                if (!confirm("Revoke this upgrade and mark payment " + oid + " as refunded/revoked?")) return;
                var rInp = out.querySelector('[data-revoke-reason="' + oid + '"]');
                fetch("/api/admin", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "x-admin-password": pass },
                  body: JSON.stringify({ type: "payment", orderId: oid, action: "revoke", reason: rInp ? rInp.value.trim() : "" }),
                }).then(loadAdmin);
              });
            });
          }).catch(function () { out.innerHTML = '<p class="form-note">Admin API unavailable on this host.</p>'; });
      }
      loadAdmin();
    });
  }

  /* ------------------------------------------------------------------
     Queue Page: Real Launch of the Day / Week Winners + Voting
     ------------------------------------------------------------------ */
  var qw = document.getElementById("queue-winners");
  var qv = document.getElementById("queue-voting");
  if (qw || qv) {
    function loadQueueBoard() {
      fetch("/api/board", { credentials: "same-origin" })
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
              var href = item.isStatic ? item.url : "/p/" + encodeURIComponent(item.slug || "");
              var snippet = '<a href="https://lookforit.xyz/p/' + encodeURIComponent(item.slug || "") + '?ref=badge" target="_blank" rel="noopener"><img src="https://lookforit.xyz/assets/' + svgFile + '" alt="' + esc(label) + ' on LookForIt.xyz" width="248" height="52" loading="lazy"></a>';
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
            qv.innerHTML = all.map(function (s) {
              var href = s.isStatic ? s.url : "/p/" + encodeURIComponent(s.slug || "");
              var voteControl = s.isStatic
                ? '<span class="rail-item-date">Scheduled</span>'
                : '<button type="button" class="vote-btn' + (s.viewerUpvoted ? " is-upvoted" : "") + '" aria-pressed="' + (s.viewerUpvoted ? "true" : "false") + '" data-queue-vote="' + esc(s.slug || "") + '">&#9650; ' + Number(s.upvotes || 0) + "</button>";
              var qBadges =
                (s.featured || s.sponsored ? ' <span class="pill-featured">Sponsored</span>' : "") +
                (s.verified ? ' <span class="pill-verified">&#10003; Verified</span>' : "");
              return '<div class="queue-vote-row">' +
                '<div>' +
                  '<a href="' + esc(href) + '" style="font-weight:700;color:var(--ink);text-decoration:none">' + esc(s.name) + "</a>" + qBadges +
                  '<p class="form-note" style="margin:0.2rem 0 0">' + esc(s.tagline || "") + " &middot; Launch <strong>" + esc(s.launchDate || "TBD") + "</strong> &middot; " + esc(s.status || "") + "</p>" +
                "</div>" +
                voteControl +
              "</div>";
            }).join("");

            qv.querySelectorAll("[data-queue-vote]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                var slug = btn.getAttribute("data-queue-vote");
                var stEl = document.getElementById("queue-vote-status");
                btn.disabled = true;
                fetch("/api/product?slug=" + encodeURIComponent(slug), {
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
