(function () {
  "use strict";
  function slugify(s) {
    return (s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "your-tool";
  }
  function badgeCode(slug, variant) {
    return '<a href="https://lookforit.xyz/tools/' + slug + '.html" target="_blank" rel="noopener"><img src="https://lookforit.xyz/assets/badge-' + (variant || "dark") + '.svg" alt="Featured on LookForIt" width="220" height="48" loading="lazy"></a>';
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
    af.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var out = document.getElementById("admin-result");
      var pass = document.getElementById("admin-pass").value;
      out.textContent = "Loading submissions from Upstash Redis…";
      function loadAdmin() {
        fetch("/api/admin", { headers: { "x-admin-password": pass } })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (x) {
            if (!x.ok) { out.innerHTML = '<p class="form-note">' + esc(x.j.error || "Admin unavailable.") + "</p>"; return; }
            if (!x.j.submissions.length) { out.innerHTML = '<p class="form-note">No submissions in Redis queue yet.</p>'; return; }
            out.innerHTML = x.j.submissions.map(function (s) {
              return '<div class="dash-card" style="margin-bottom:0.8rem">' +
                "<h3>" + esc(s.ref) + " — " + esc(s.name) + '</h3>' +
                '<p class="form-note">' + esc(s.url) + " &middot; " + esc(s.pathLabel || s.path) + " &middot; <strong>" + esc(s.status) + "</strong> &middot; launch " + esc(s.launchDate) + "<br>" + esc(s.email) + (s.username ? " (@" + esc(s.username) + ")" : "") + "</p>" +
                '<div style="display:flex;flex-wrap:wrap;gap:0.45rem;margin-top:0.5rem">' +
                  ["approve", "whitelist", "launch", "feature", "reject"].map(function (act) {
                    return '<button type="button" class="button ghost" style="padding:0.32rem 0.75rem;font-size:0.78rem" data-admin-ref="' + esc(s.ref) + '" data-admin-act="' + act + '">' + act + "</button>";
                  }).join("") +
                "</div></div>";
            }).join("");
            out.querySelectorAll("[data-admin-act]").forEach(function (btn) {
              btn.addEventListener("click", function () {
                fetch("/api/admin", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "x-admin-password": pass },
                  body: JSON.stringify({ ref: btn.getAttribute("data-admin-ref"), action: btn.getAttribute("data-admin-act") }),
                }).then(loadAdmin);
              });
            });
          }).catch(function () { out.innerHTML = '<p class="form-note">Admin API unavailable on this host.</p>'; });
      }
      loadAdmin();
    });
  }
})();
