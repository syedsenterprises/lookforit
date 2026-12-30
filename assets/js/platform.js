(function () {
  "use strict";

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function api(path, opts) {
    return fetch(
      path,
      Object.assign({ credentials: "same-origin", headers: { "Content-Type": "application/json" } }, opts || {})
    ).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        return { ok: r.ok, status: r.status, j: j };
      });
    });
  }

  function initials(name, fallback) {
    var src = String(name || fallback || "M").trim();
    var parts = src.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
  }

  function statusClass(st) {
    var s = String(st || "").toLowerCase();
    if (/launch|verified|approved/.test(s)) return "is-ok";
    if (/reject/.test(s)) return "is-err";
    return "is-warn";
  }

  function setStoredUsername(u) {
    try {
      if (u) localStorage.setItem("lfi-username", u);
      else localStorage.removeItem("lfi-username");
    } catch (e) {}
  }

  function renderBadgeChips(badges, isFounder, opts) {
    if (window.LookForItBadges && window.LookForItBadges.renderChips) {
      return window.LookForItBadges.renderChips(badges, isFounder, opts);
    }
    return isFounder ? ' <span class="badge-founder" title="LookForIt.xyz platform founder">Founder</span>' : "";
  }

  function renderBadgeShowcase(badges, isFounder) {
    if (window.LookForItBadges && window.LookForItBadges.renderShowcase) {
      return window.LookForItBadges.renderShowcase(badges, isFounder);
    }
    return "";
  }

  function founderBadge(flag) {
    return renderBadgeChips(null, flag);
  }

  /* ------------------------------------------------------------------
     0. Email Verification Landing Page (/verify/)
     ------------------------------------------------------------------ */
  var verifyApp = document.getElementById("verify-email-app");
  if (verifyApp) {
    function renderResendForm(defaultMsg) {
      return (
        '<form id="verify-resend-form" style="margin-top:1.1rem;padding-top:1rem;border-top:1px solid var(--line)">' +
          '<p class="form-note" style="margin:0 0 0.6rem">' + esc(defaultMsg || "Need a fresh verification link? Enter your account email below (max 3/hour).") + "</p>" +
          '<div class="row">' +
            '<label>Account email<input type="email" name="email" required autocomplete="email" placeholder="you@company.com" /></label>' +
            '<div style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden" aria-hidden="true">' +
              '<label>Leave empty<input type="text" name="company_website_hp" tabindex="-1" autocomplete="off" /></label>' +
            "</div>" +
          "</div>" +
          '<p style="margin:0.85rem 0 0"><button type="submit" class="button primary">Resend verification email</button></p>' +
          '<p id="verify-resend-status" class="form-note" role="status" style="margin:0.55rem 0 0"></p>' +
        "</form>"
      );
    }

    function bindResendForm() {
      var rf = document.getElementById("verify-resend-form");
      if (!rf) return;
      rf.addEventListener("submit", function (e) {
        e.preventDefault();
        var btn = rf.querySelector('button[type="submit"]');
        var st = document.getElementById("verify-resend-status");
        if (btn) btn.disabled = true;
        if (st) st.textContent = "Sending verification link…";
        api("/api/auth/?action=resend_verification", {
          method: "POST",
          body: JSON.stringify({
            email: rf.elements.email.value.trim(),
            hp: rf.elements.company_website_hp ? rf.elements.company_website_hp.value : "",
          }),
        }).then(function (r) {
          if (btn) btn.disabled = false;
          if (st) st.textContent = (r.j && (r.j.message || r.j.error)) || (r.ok ? "Verification email sent." : "Could not resend email.");
        }).catch(function () {
          if (btn) btn.disabled = false;
          if (st) st.textContent = "Verification API unavailable right now.";
        });
      });
    }

    var tokenParam = "";
    try { tokenParam = new URLSearchParams(location.search).get("token") || ""; } catch (e) {}
    if (!tokenParam) {
      verifyApp.innerHTML =
        '<p class="eyebrow">Email Verification</p>' +
        "<h1>No verification token found</h1>" +
        '<p class="form-note">Open the link directly from your LookForIt.xyz verification email, or request a fresh link below.</p>' +
        renderResendForm() +
        '<p class="form-note" style="margin:0.9rem 0 0"><a href="/dashboard/">Go to dashboard &rarr;</a></p>';
      bindResendForm();
    } else {
      // Clear token from address bar immediately while verifying via POST (prevents referrer leaks & link-prefetch burn)
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
      api("/api/auth/?action=verify_email", {
        method: "POST",
        body: JSON.stringify({ token: tokenParam }),
      }).then(function (r) {
        if (r.ok && r.j && r.j.emailVerified) {
          verifyApp.innerHTML =
            '<p class="eyebrow">Email Verification</p>' +
            "<h1>Email verified &#10003;</h1>" +
            '<p style="margin:0.4rem 0 1rem">' + esc(r.j.message || "Your email address is verified. Submissions and community actions are now unlocked.") + "</p>" +
            '<p class="form-note" style="margin:0 0 0.85rem">Redirecting to your dashboard in a moment…</p>' +
            '<a class="button primary" href="/dashboard/">Open dashboard now &rarr;</a>';
          setTimeout(function () { location.href = "/dashboard/"; }, 2000);
        } else {
          verifyApp.innerHTML =
            '<p class="eyebrow">Email Verification</p>' +
            "<h1>Verification link failed</h1>" +
            '<p class="key-box" style="margin:0.5rem 0 0.85rem">' + esc((r.j && r.j.error) || "This verification link is invalid or has expired.") + "</p>" +
            renderResendForm("Enter your email to receive a new 24-hour single-use verification link (max 3/hour).") +
            '<p class="form-note" style="margin:0.9rem 0 0"><a href="/dashboard/">Back to dashboard</a> &middot; <a href="/login/">Sign in</a></p>';
          bindResendForm();
        }
      }).catch(function () {
        verifyApp.innerHTML =
          '<p class="eyebrow">Email Verification</p>' +
          "<h1>Could not verify right now</h1>" +
          '<p class="form-note">The verification service is temporarily unreachable. Please try again in a moment.</p>' +
          renderResendForm();
        bindResendForm();
      });
    }
  }

  /* ------------------------------------------------------------------
     1. Sign up & Sign in Forms
     ------------------------------------------------------------------ */
  var signup = document.getElementById("signup-form");
  if (signup) {
    signup.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = signup.elements;
      var out = document.getElementById("auth-result");
      var btn = signup.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      out.innerHTML = '<p class="form-note">Creating your account…</p>';
      api("/api/auth/?action=signup", {
        method: "POST",
        body: JSON.stringify({
          username: f.username.value,
          name: f.name.value,
          email: f.email.value,
          password: f.password.value,
          consent: f.consent ? Boolean(f.consent.checked) : false,
          hp: f.company_website_hp ? f.company_website_hp.value : "",
        }),
      })
        .then(function (x) {
          if (btn) btn.disabled = false;
          if (x.ok && x.j.user) {
            setStoredUsername(x.j.user.username);
            location.href = "/dashboard/";
          } else {
            out.innerHTML = '<p class="key-box" style="margin:0.75rem 0 0">' + esc(x.j.error || "Sign up failed.") + "</p>";
          }
        })
        .catch(function () {
          if (btn) btn.disabled = false;
          out.innerHTML = '<p class="form-note">Accounts API unavailable on this host yet. Submissions still work via <a href="/submit/">/submit/</a>.</p>';
        });
    });
  }

  var login = document.getElementById("login-form");
  if (login) {
    var pendingChallenge = "";
    login.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = login.elements;
      var out = document.getElementById("auth-result");
      var btn = login.querySelector('button[type="submit"]');
      if (pendingChallenge) {
        var codeInp = document.getElementById("login-2fa-code");
        var codeVal = codeInp ? codeInp.value.trim() : "";
        if (!codeVal) {
          out.innerHTML = '<p class="key-box" style="margin:0.75rem 0 0">Enter your 6-digit authenticator code or 8-character backup code.</p>';
          return;
        }
        if (btn) btn.disabled = true;
        out.innerHTML = '<p class="form-note">Verifying 2FA code…</p>';
        api("/api/auth/?action=login_2fa", {
          method: "POST",
          body: JSON.stringify({ challengeToken: pendingChallenge, code: codeVal }),
        })
          .then(function (x) {
            if (btn) btn.disabled = false;
            if (x.ok && x.j.user) {
              pendingChallenge = "";
              setStoredUsername(x.j.user.username);
              location.href = "/dashboard/";
            } else {
              out.innerHTML = '<p class="key-box" style="margin:0.75rem 0 0">' + esc((x.j && x.j.error) || "Invalid 2FA code.") + "</p>";
              if (x.status === 429 || (x.j && /expired/i.test(x.j.error || ""))) {
                pendingChallenge = "";
                var stepWrap = document.getElementById("login-2fa-wrap");
                if (stepWrap) stepWrap.remove();
                var creds = login.querySelectorAll('input[name="id"], input[name="password"]');
                creds.forEach(function (el) { el.closest("label").style.display = ""; el.required = true; });
                if (btn) btn.textContent = "Sign in \u2192";
              }
            }
          })
          .catch(function () {
            if (btn) btn.disabled = false;
            out.innerHTML = '<p class="form-note">Accounts API unavailable on this host yet.</p>';
          });
        return;
      }

      if (btn) btn.disabled = true;
      out.innerHTML = '<p class="form-note">Signing in…</p>';
      api("/api/auth/?action=login", {
        method: "POST",
        body: JSON.stringify({
          id: f.id.value,
          password: f.password.value,
          hp: f.company_website_hp ? f.company_website_hp.value : "",
        }),
      })
        .then(function (x) {
          if (btn) btn.disabled = false;
          if (x.ok && x.j.twoFactorRequired && x.j.challengeToken) {
            pendingChallenge = x.j.challengeToken;
            var idLabel = f.id.closest("label");
            var pwLabel = f.password.closest("label");
            if (idLabel) idLabel.style.display = "none";
            if (pwLabel) pwLabel.style.display = "none";
            f.id.required = false;
            f.password.required = false;
            f.password.value = "";
            var wrap = document.createElement("div");
            wrap.id = "login-2fa-wrap";
            wrap.innerHTML =
              '<label>Authenticator or backup code *<input type="text" id="login-2fa-code" inputmode="text" autocomplete="one-time-code" maxlength="16" placeholder="123456 or ABCD-EFGH" required /></label>' +
              '<p class="form-note" style="margin:0.3rem 0 0">Enter the 6-digit code from your authenticator app or one unused 8-character backup code.</p>' +
              '<p style="margin:0.45rem 0 0"><button type="button" class="button ghost" id="login-2fa-back" style="padding:0.3rem 0.7rem;font-size:0.8rem">&larr; Back to password</button></p>';
            var row = login.querySelector(".row");
            if (row) row.appendChild(wrap);
            if (btn) btn.textContent = "Verify & sign in \u2192";
            out.innerHTML = "";
            var ci = document.getElementById("login-2fa-code");
            if (ci) ci.focus();
            var back = document.getElementById("login-2fa-back");
            if (back) {
              back.addEventListener("click", function () {
                pendingChallenge = "";
                wrap.remove();
                if (idLabel) idLabel.style.display = "";
                if (pwLabel) pwLabel.style.display = "";
                f.id.required = true;
                f.password.required = true;
                if (btn) btn.textContent = "Sign in \u2192";
                out.innerHTML = "";
              });
            }
          } else if (x.ok && x.j.user) {
            setStoredUsername(x.j.user.username);
            location.href = "/dashboard/";
          } else {
            out.innerHTML = '<p class="key-box" style="margin:0.75rem 0 0">' + esc(x.j.error || "Invalid credentials.") + "</p>";
          }
        })
        .catch(function () {
          if (btn) btn.disabled = false;
          out.innerHTML = '<p class="form-note">Accounts API unavailable on this host yet.</p>';
        });
    });
  }

  /* ------------------------------------------------------------------
     2. LaunchPact-Style Logged-In Dashboard (/dashboard/)
     ------------------------------------------------------------------ */
  var ICONS = {
    dashboard: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>',
    tools: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>',
    posts: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>',
    analytics: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 16v-5"/><path d="M12 16V8"/><path d="M17 16v-3"/></svg>',
    billing: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>',
    queue: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    notifications: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    data: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    settings: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  };

  var dash = document.getElementById("dashboard");
  if (dash) {
    var dState = {
      user: null,
      submissions: [],
      stats: { totalTools: 0, inQueue: 0, totalPosts: 0, unreadNotifications: 0, followers: 0, following: 0 },
      posts: [],
      analytics: { days: [], tools: [] },
      selectedAnalyticsSlug: "",
      billing: { configured: false, mode: "unconfigured", plans: [], payments: [], featuredSlots: { max: 5, used: 0, available: 5, full: false, waitlistCount: 0, myWaitlistRefs: [] } },
      selectedBillingRef: "",
      billingMessage: "",
      openReceiptId: "",
      badgeTheme: "dark",
      board: { today: [], thisWeek: [], upcoming: [], winnerDay: null, winnerWeek: null },
      notifications: [],
      unreadCount: 0,
      section: (location.hash || "").replace(/^#/, "") || "dashboard",
    };

    var VALID_SECTIONS = ["dashboard", "tools", "posts", "analytics", "billing", "queue", "notifications", "data", "settings"];
    if (VALID_SECTIONS.indexOf(dState.section) === -1) dState.section = "dashboard";

    function copyToClipboard(text, btn, resetLabel) {
      function done() {
        if (!btn) return;
        var orig = resetLabel || btn.textContent;
        btn.textContent = "Copied ✓";
        setTimeout(function () { btn.textContent = orig; }, 1600);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(fallback);
      } else fallback();
      function fallback() {
        var ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); } catch (e) {}
        ta.remove();
        done();
      }
    }

    function toolBadgeSnippet(slug, variant) {
      var v = variant === "light" ? "light" : "dark";
      return '<a href="https://lookforit.xyz/p/' + encodeURIComponent(slug) + '/?ref=badge" target="_blank" rel="noopener"><img src="https://lookforit.xyz/assets/badge-' + v + '.svg" alt="Featured on LookForIt.xyz" width="220" height="48" loading="lazy"></a>';
    }

    function renderLoggedOut(unconfigured) {
      setStoredUsername(null);
      dash.innerHTML =
        '<div class="auth-card-wrap">' +
          '<div class="dash-card">' +
            '<p class="eyebrow">Maker Dashboard</p>' +
            '<h1>' + (unconfigured ? "Database setup pending" : "Sign in to your dashboard") + "</h1>" +
            '<p class="lede" style="font-size:0.96rem">' +
              (unconfigured
                ? "Connect Upstash Redis on Vercel (<code>UPSTASH_REDIS_REST_URL</code> and <code>UPSTASH_REDIS_REST_TOKEN</code>) to enable real accounts, posts, notifications, and queue storage."
                : "Track your submitted AI tools, launch queue dates, maker posts, analytics, billing, followers, notifications, data controls, and Syeds Enterprises profile.") +
            "</p>" +
            '<div style="display:flex;gap:0.65rem;flex-wrap:wrap;margin-top:1.1rem">' +
              '<a class="button primary" href="/login/">Sign in</a>' +
              '<a class="button ghost" href="/signup/">Create maker account</a>' +
              '<a class="button ghost" href="/submit/">Submit a tool</a>' +
            "</div>" +
          "</div>" +
        "</div>";
    }

    function renderDashboard() {
      var u = dState.user;
      var navItems = [
        { id: "dashboard", label: "Dashboard" },
        { id: "tools", label: "My Tools", badge: dState.stats.totalTools || 0 },
        { id: "posts", label: "My Posts", badge: dState.stats.totalPosts || 0 },
        { id: "analytics", label: "Analytics" },
        { id: "billing", label: "Billing" },
        { id: "queue", label: "Launch Queue" },
        { id: "notifications", label: "Notifications", badge: dState.unreadCount || 0, highlight: dState.unreadCount > 0 },
        { id: "data", label: "My Data" },
        { id: "settings", label: "Settings" },
      ];

      var fCount = Number(dState.stats.followers || 0);
      var sidebarHtml =
        '<aside class="dash-sidebar" aria-label="Dashboard navigation">' +
          '<div class="dash-profile-card">' +
            '<div class="dash-avatar" aria-hidden="true">' + esc(initials(u.name, u.username)) + "</div>" +
            '<div class="dash-profile-meta">' +
              '<span class="dash-profile-name">' + esc(u.name) + renderBadgeChips(u.badges, u.isFounder, { compact: true }) + "</span>" +
              '<span class="dash-profile-handle">@' + esc(u.username) + " &middot; " + fCount + (fCount === 1 ? " follower" : " followers") + "</span>" +
              '<a class="dash-profile-link" href="/u/' + encodeURIComponent(u.username) + '/">View public profile &rarr;</a>' +
            "</div>" +
          "</div>" +
          '<nav class="dash-nav" aria-label="Workspace sections">' +
            navItems.map(function (it) {
              var current = dState.section === it.id ? ' aria-current="page"' : "";
              var badge = it.highlight
                ? '<span class="dash-nav-badge">' + it.badge + "</span>"
                : it.badge
                  ? '<span class="feed-count">' + it.badge + "</span>"
                  : "";
              return '<button type="button" class="dash-nav-btn" data-dash-nav="' + it.id + '"' + current + ">" +
                '<span class="dash-nav-left">' + ICONS[it.id] + "<span>" + it.label + "</span></span>" +
                badge +
              "</button>";
            }).join("") +
          "</nav>" +
          '<div class="dash-review-card">' +
            "<h3>Feedback</h3>" +
            '<p>No reviews yet &mdash; share honest feedback: <a href="https://www.trustpilot.com/review/syedsenterprises.org" target="_blank" rel="noopener noreferrer">Review us on Trustpilot</a></p>' +
          "</div>" +
          '<button type="button" id="dash-logout" class="dash-signout">Sign out</button>' +
        "</aside>";

      var verifyBanner = "";
      if (u.emailVerified === false && !u.isFounder) {
        verifyBanner =
          '<div class="dash-verify-banner" role="alert">' +
            '<div class="dash-verify-banner-text">' +
              "<strong>Verify your email to unlock submissions</strong>" +
              "<span>Check " + esc(u.email || "your inbox") + " for a 24-hour verification link. Unverified accounts cannot submit tools, post, comment, upvote, or buy Featured/Verified upgrades.</span>" +
            "</div>" +
            '<div class="dash-verify-banner-actions">' +
              '<button type="button" id="dash-resend-verify" class="button primary" style="padding:0.42rem 0.95rem;font-size:0.82rem">Resend email</button>' +
            "</div>" +
            '<p id="dash-resend-verify-status" class="form-note" role="status"></p>' +
          "</div>";
      } else if (u.pendingEmail) {
        verifyBanner =
          '<div class="dash-verify-banner" role="status">' +
            '<div class="dash-verify-banner-text">' +
              "<strong>Pending email change verification</strong>" +
              "<span>Confirm the 24-hour link sent to " + esc(u.pendingEmail) + ". Your current email (" + esc(u.email || "") + ") remains active until verified.</span>" +
            "</div>" +
            '<div class="dash-verify-banner-actions">' +
              '<button type="button" id="dash-resend-verify" class="button ghost" style="padding:0.42rem 0.95rem;font-size:0.82rem">Resend confirmation</button>' +
            "</div>" +
            '<p id="dash-resend-verify-status" class="form-note" role="status"></p>' +
          "</div>";
      }

      var mainHtml = "";
      if (dState.section === "dashboard") mainHtml = renderOverviewPanel();
      else if (dState.section === "tools") mainHtml = renderToolsPanel();
      else if (dState.section === "posts") mainHtml = renderPostsPanel();
      else if (dState.section === "analytics") mainHtml = renderAnalyticsPanel();
      else if (dState.section === "billing") mainHtml = renderBillingPanel();
      else if (dState.section === "queue") mainHtml = renderQueuePanel();
      else if (dState.section === "notifications") mainHtml = renderNotificationsPanel();
      else if (dState.section === "data") mainHtml = renderDataPanel();
      else if (dState.section === "settings") mainHtml = renderSettingsPanel();

      dash.innerHTML = '<div class="dash-shell">' + sidebarHtml + '<section class="dash-main">' + verifyBanner + mainHtml + "</section></div>";
      bindDashboardEvents();
    }

    function toolRowCard(s, showEmbed) {
      var slug = s.slug || s.ref.toLowerCase();
      var isHouse = Boolean(s.isHouse);
      var rawLogo = String(s.logo || "");
      var imgSrc = rawLogo === "/assets/img/logos/seoforge.png" ? "/assets/img/logos/seoforge.png?v=2" : rawLogo;
      var listingHref = s.listingUrl || ("/p/" + encodeURIComponent(slug) + "/");
      var isExt = /^https?:\/\//i.test(listingHref);
      var linkAttrs = isExt ? ' target="_blank" rel="noopener"' : "";
      var badges = isHouse
        ? '<span class="comm-tag">From Syeds Enterprises</span>'
        : ((s.featured || s.sponsored ? '<span class="pill-featured">Sponsored</span>' : "") +
           (s.verified ? '<span class="pill-verified">&#10003; Verified</span>' : ""));
      var logoHtml = imgSrc
        ? '<img src="' + esc(imgSrc) + '" alt="' + esc(s.name) + ' logo" width="44" height="44" loading="lazy" style="width:44px;height:44px;object-fit:contain;border-radius:10px;border:1px solid var(--line);background:var(--surface-2);flex-shrink:0" />'
        : "";
      var embedHtml = "";
      if (showEmbed && !isHouse) {
        var variant = dState.badgeTheme === "light" ? "light" : "dark";
        var snippet = toolBadgeSnippet(slug, variant);
        embedHtml =
          '<div class="badge-embed-box">' +
            '<div class="badge-embed-head">' +
              '<strong>Embed LookForIt Badge on your site</strong>' +
              '<div style="display:flex;gap:0.35rem">' +
                '<button type="button" class="button ghost" style="padding:0.18rem 0.58rem;font-size:0.72rem" data-badge-theme="dark" aria-pressed="' + (variant === "dark" ? "true" : "false") + '">Dark</button>' +
                '<button type="button" class="button ghost" style="padding:0.18rem 0.58rem;font-size:0.72rem" data-badge-theme="light" aria-pressed="' + (variant === "light" ? "true" : "false") + '">Light</button>' +
              "</div>" +
            "</div>" +
            '<img src="/assets/badge-' + variant + '.svg" alt="Featured on LookForIt.xyz badge preview" width="200" height="44" loading="lazy" />' +
            '<textarea readonly rows="2" aria-label="Badge embed HTML for ' + esc(s.name) + '" style="font-family:var(--mono);font-size:0.74rem">' + esc(snippet) + "</textarea>" +
            '<div style="display:flex;flex-wrap:wrap;gap:0.65rem;align-items:center">' +
              '<button type="button" class="button ghost" style="padding:0.28rem 0.78rem;font-size:0.76rem" data-copy-badge="' + esc(snippet) + '">Copy badge HTML</button>' +
              '<span class="form-note" style="margin:0;font-size:0.76rem">Clicks from this badge include <code>?ref=badge</code> and count in your Analytics.</span>' +
            "</div>" +
          "</div>";
      }
      var metaLine = isHouse
        ? esc(s.category || "Product") + " &middot; " + esc(s.pricing || "Syeds Enterprises") + " &middot; House listing"
        : ("Ref: <code>" + esc(s.ref) + "</code> &middot; " +
           "Est. launch: <strong>" + esc(s.launchDate || "TBD") + "</strong>" +
           (s.queuePosition ? " &middot; Queue #" + s.queuePosition : "") +
           " &middot; Plan: " + esc(s.pathLabel || s.path));
      var actionsLine = isHouse
        ? '<a href="' + esc(listingHref) + '"' + linkAttrs + '>' + (isExt ? "Open site &#8599;" : "View listing &rarr;") + "</a>" +
          '<a href="/p/' + encodeURIComponent(slug) + '/">Product page &rarr;</a>'
        : '<a href="/p/' + encodeURIComponent(slug) + '/#ask-maker">Ask-the-maker Q&amp;A</a>' +
          '<a href="/queue/">Check queue</a>' +
          '<button type="button" class="button ghost" style="padding:0.26rem 0.78rem;font-size:0.78rem" data-upgrade-ref="' + esc(s.ref) + '">Upgrade / Pay &rarr;</button>';
      return (
        '<article class="dash-card">' +
          '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:0.75rem">' +
            '<div style="display:flex;align-items:flex-start;gap:0.75rem;flex:1;min-width:220px">' +
              logoHtml +
              "<div>" +
                '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem">' +
                  '<h3><a href="' + esc(listingHref) + '"' + linkAttrs + ">" + esc(s.name) + "</a></h3>" +
                  badges +
                "</div>" +
                '<p style="margin:0.2rem 0 0;font-size:0.9rem;color:var(--ink-2)">' + esc(s.tagline) + "</p>" +
              "</div>" +
            "</div>" +
            (isHouse ? "" : '<span class="dash-status-pill ' + statusClass(s.status) + '">' + esc(s.status) + "</span>") +
          "</div>" +
          '<p class="form-note" style="margin:0.7rem 0 0.55rem">' + metaLine + "</p>" +
          '<div style="display:flex;flex-wrap:wrap;gap:0.75rem;align-items:center;font-size:0.84rem;font-weight:600">' + actionsLine + "</div>" +
          embedHtml +
        "</article>"
      );
    }

    function renderOverviewPanel() {
      var recentSubs = dState.submissions.slice(0, 3);
      var recentNotifs = dState.notifications.slice(0, 3);
      return (
        '<div class="dash-panel-head">' +
          "<div><p class=\"eyebrow\">Maker Workspace</p><h1>Welcome back, " + esc(dState.user.name) + "</h1></div>" +
          '<a class="button primary" href="/submit/">+ Submit a tool</a>' +
        "</div>" +
        '<div class="analytics-stats-grid">' +
          '<div class="dash-stat"><strong>' + dState.stats.totalTools + "</strong><span>My Tools</span></div>" +
          '<div class="dash-stat"><strong>' + dState.stats.inQueue + "</strong><span>In Launch Queue</span></div>" +
          '<div class="dash-stat"><strong>' + dState.stats.totalPosts + "</strong><span>My Posts</span></div>" +
          '<div class="dash-stat"><strong>' + Number(dState.stats.followers || 0) + "</strong><span>Followers</span></div>" +
          '<div class="dash-stat"><strong>' + dState.unreadCount + "</strong><span>Unread Alerts</span></div>" +
        "</div>" +
        '<div class="dash-card">' +
          '<div class="rail-card-head"><h2>Recent submissions</h2><button type="button" class="feed-link" style="border:0;background:none;cursor:pointer;font-size:0.82rem" data-dash-nav="tools">View all &rarr;</button></div>' +
          (recentSubs.length
            ? '<div style="display:flex;flex-direction:column;gap:0.75rem;margin-top:0.5rem">' + recentSubs.map(function (s) { return toolRowCard(s, false); }).join("") + "</div>"
            : '<p class="form-note" style="margin:0.4rem 0 0">No tool submissions yet. Launch free with the LookForIt badge ($0), $19 without badge, +$29 skip queue, $49/mo Featured, or $9/mo Verified.</p>') +
        "</div>" +
        '<div class="dash-card">' +
          '<div class="rail-card-head"><h2>Latest notifications</h2><button type="button" class="feed-link" style="border:0;background:none;cursor:pointer;font-size:0.82rem" data-dash-nav="notifications">Open inbox &rarr;</button></div>' +
          (recentNotifs.length
            ? '<div style="display:flex;flex-direction:column;gap:0.6rem;margin-top:0.5rem">' + recentNotifs.map(function (n) {
                return '<div class="dash-notif-item' + (n.read ? "" : " unread") + '"><div><strong>' + esc(n.title) + "</strong><p>" + esc(n.body) + "</p></div><span class=\"feed-count\">" + esc((n.at || "").slice(0, 10)) + "</span></div>";
              }).join("") + "</div>"
            : '<p class="form-note" style="margin:0.4rem 0 0">No notifications yet.</p>') +
        "</div>"
      );
    }

    function renderToolsPanel() {
      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Submissions &amp; Embed Badges</p><h1>My Tools (' + dState.submissions.length + ")</h1></div>" +
          '<a class="button primary" href="/submit/">+ Submit new tool</a>' +
        "</div>" +
        (dState.submissions.length
          ? dState.submissions.map(function (s) { return toolRowCard(s, true); }).join("")
          : '<div class="dash-card"><h3>No tools submitted yet</h3><p class="form-note">Submit your product to join the Monday launch queue — $0 with the LookForIt badge, $19 without badge, +$29 to skip the queue, $49/mo Featured, or $9/mo Verified.</p><p><a class="button primary" href="/submit/">Submit your first tool &rarr;</a></p></div>')
      );
    }

    function postStatusPill(st) {
      if (st === "approved") return '<span class="dash-status-pill is-ok">Approved &middot; Live</span>';
      if (st === "rejected") return '<span class="dash-status-pill is-err">Rejected</span>';
      if (st === "pending" || st === "published") return '<span class="dash-status-pill is-warn">Pending review</span>';
      return '<span class="dash-status-pill">Draft</span>';
    }

    function renderPostsPanel() {
      var L = window.LookForItCode;
      var editing = dState.editingPost || null;
      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Community &middot; Moderated</p><h1>My Posts (' + dState.posts.length + ")</h1></div>" +
          '<a class="button ghost" href="/community/">View public feed &rarr;</a>' +
        "</div>" +
        '<form id="post-form" class="dash-card">' +
          '<div class="rail-card-head"><h3>' + (editing ? "Edit post (re-queued for review)" : "Write a community post") + '</h3>' +
            '<span class="comm-tag">Text &amp; code only</span>' +
          "</div>" +
          '<p class="form-note" style="margin:0 0 0.75rem">No image or video uploads. Use triple backticks (<code>```js</code>) for syntax-highlighted code blocks. All posts go through admin review before appearing publicly.</p>' +
          '<div class="row" style="max-width:100%">' +
            '<label>Title<input type="text" name="title" required maxlength="140" value="' + esc(editing ? editing.title : "") + '" placeholder="e.g. Fast token estimator snippet for Node.js" /></label>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:0.5rem;flex-wrap:wrap;gap:0.5rem">' +
              '<label for="post-body-input" style="margin:0">Content (text &amp; code blocks)</label>' +
              '<div style="display:flex;gap:0.45rem">' +
                '<button type="button" id="insert-code-btn" class="button ghost" style="padding:0.25rem 0.7rem;font-size:0.76rem">+ Insert code block</button>' +
                '<button type="button" id="preview-post-btn" class="button ghost" style="padding:0.25rem 0.7rem;font-size:0.76rem">Preview</button>' +
              "</div>" +
            "</div>" +
            '<textarea id="post-body-input" name="body" rows="7" required maxlength="8000" placeholder="Share a useful snippet, lesson, or launch note…&#10;&#10;```js&#10;console.log(&quot;hello lookforit&quot;);&#10;```">' + esc(editing ? editing.body : "") + "</textarea>" +
            '<div id="post-live-preview" class="comm-post-card" style="display:none;margin-top:0.5rem"></div>' +
            '<label>Reference link (optional)<input type="url" name="url" value="' + esc(editing ? (editing.url || "") : "") + '" placeholder="https://github.com/..." /></label>' +
            '<input type="hidden" name="id" value="' + esc(editing ? editing.id : "") + '" />' +
          "</div>" +
          '<div style="display:flex;flex-wrap:wrap;gap:0.6rem;align-items:center;margin-top:1rem">' +
            '<button class="button primary" type="submit" data-post-submit="pending">Submit for review &rarr;</button>' +
            '<button class="button ghost" type="submit" data-post-submit="draft">Save draft</button>' +
            (editing ? '<button class="button ghost" type="button" id="cancel-edit-post">Cancel edit</button>' : "") +
          "</div>" +
          '<p id="post-result" class="form-note" role="status" style="margin:0.65rem 0 0"></p>' +
        "</form>" +
        (dState.posts.length
          ? dState.posts.map(function (p) {
              var bodyHtml = L ? L.renderBody(p.body) : esc(p.body);
              return '<article class="comm-post-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap">' +
                  '<div><h3 style="margin:0;font-family:var(--serif);font-size:1.15rem">' + esc(p.title) + '</h3>' +
                  '<p class="form-note" style="margin:0.2rem 0 0">' + esc((p.updatedAt || p.createdAt || "").slice(0, 10)) +
                  (p.status === "approved" ? ' &middot; &#9650; ' + (p.upvotes || 0) + ' &middot; &#128172; ' + (p.commentCount || 0) : "") + "</p></div>" +
                  '<div style="display:flex;gap:0.4rem;align-items:center"><span class="comm-tag">Community</span>' + postStatusPill(p.status) + "</div>" +
                "</div>" +
                (p.status === "rejected" && p.moderationNote ? '<div class="key-box" style="margin:0.35rem 0;font-size:0.84rem"><strong>Moderator note:</strong> ' + esc(p.moderationNote) + "</div>" : "") +
                '<div class="comm-body">' + bodyHtml + "</div>" +
                '<div style="display:flex;gap:0.65rem;align-items:center;flex-wrap:wrap;padding-top:0.65rem;border-top:1px solid var(--line);font-size:0.84rem">' +
                  (p.status === "approved" ? '<a class="feed-link" href="/community/#post-' + esc(p.id) + '">View live &rarr;</a>' : "") +
                  (p.url ? '<a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">Reference &#8599;</a>' : "") +
                  '<button type="button" class="button ghost" style="padding:0.3rem 0.8rem;font-size:0.78rem" data-edit-post="' + esc(p.id) + '">Edit</button>' +
                  '<button type="button" class="button ghost" style="padding:0.3rem 0.8rem;font-size:0.78rem" data-delete-post="' + esc(p.id) + '">Delete</button>' +
                "</div>" +
              "</article>";
            }).join("")
          : '<div class="dash-card"><p class="form-note" style="margin:0">No posts saved yet. Submit a text + code post for moderation and it will appear on <strong>/community/</strong> and your public profile once approved.</p></div>')
      );
    }

    function renderGroupedBarChart(days, seriesList, emptyText) {
      var n = (days && days.length) || 0;
      if (!n) return '<p class="form-note" style="margin:0.4rem 0 0">No daily history available yet.</p>';
      var maxVal = 0;
      var totalSum = 0;
      for (var i = 0; i < n; i++) {
        for (var s = 0; s < seriesList.length; s++) {
          var v = Number((seriesList[s].values && seriesList[s].values[i]) || 0);
          if (v > maxVal) maxVal = v;
          totalSum += v;
        }
      }
      if (totalSum === 0) {
        return '<p class="form-note" style="margin:0.65rem 0 0.25rem">' + esc(emptyText || "No recorded activity in the last 30 days yet. Real counts appear as visitors interact with your tool page.") + "</p>";
      }

      var W = 640;
      var H = 160;
      var padTop = 10;
      var padBottom = 18;
      var padLeft = 28;
      var padRight = 8;
      var plotW = W - padLeft - padRight;
      var plotH = H - padTop - padBottom;
      var groupW = plotW / n;
      var barW = Math.max(2, (groupW - 3) / seriesList.length);
      var yMax = Math.max(1, maxVal);

      var grid = "";
      [0, 0.5, 1].forEach(function (frac) {
        var y = (padTop + plotH * (1 - frac)).toFixed(1);
        var label = Math.round(yMax * frac);
        grid += '<line x1="' + padLeft + '" y1="' + y + '" x2="' + (W - padRight) + '" y2="' + y + '" stroke="var(--line)" stroke-width="1" />' +
          '<text x="' + (padLeft - 6) + '" y="' + (Number(y) + 3) + '" text-anchor="end" font-size="9" fill="var(--muted)" font-family="var(--mono)">' + label + "</text>";
      });

      var bars = "";
      for (var di = 0; di < n; di++) {
        var x0 = padLeft + di * groupW + 1.5;
        for (var si = 0; si < seriesList.length; si++) {
          var val = Number((seriesList[si].values && seriesList[si].values[di]) || 0);
          if (val <= 0) continue;
          var bh = Math.max(2, (val / yMax) * plotH);
          var x = (x0 + si * barW).toFixed(1);
          var y = (padTop + plotH - bh).toFixed(1);
          bars += '<rect x="' + x + '" y="' + y + '" width="' + (barW - 0.5).toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="1.5" fill="' + seriesList[si].color + '">' +
            "<title>" + esc(days[di]) + " — " + esc(seriesList[si].label) + ": " + val + "</title></rect>";
        }
      }

      return (
        '<div class="chart-svg-wrap">' +
          '<svg class="chart-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="30-day daily metrics chart">' +
            grid + bars +
          "</svg>" +
        "</div>" +
        '<div class="chart-axis-row"><span>' + esc(days[0]) + "</span><span>" + esc(days[Math.floor(n / 2)]) + "</span><span>" + esc(days[n - 1]) + "</span></div>"
      );
    }

    function renderAnalyticsPanel() {
      var data = dState.analytics || { days: [], tools: [] };
      var tools = data.tools || [];
      if (!tools.length) {
        return (
          '<div class="dash-panel-head">' +
            '<div><p class="eyebrow">Privacy-Safe &middot; Last 30 Days</p><h1>Analytics</h1></div>' +
            '<a class="button primary" href="/submit/">+ Submit a tool</a>' +
          "</div>" +
          '<div class="dash-card"><h3>No tools to measure yet</h3><p class="form-note">Once you submit a tool, daily views, outbound clicks, badge referral traffic, upvotes, and comments will appear here. Real counts only — bot traffic is filtered and no personal data of visitors is stored.</p></div>'
        );
      }

      var current = tools.filter(function (t) { return t.slug === dState.selectedAnalyticsSlug; })[0] || tools[0];
      dState.selectedAnalyticsSlug = current.slug;
      var tot = current.totals || {};
      var s = current.series || {};
      var days = data.days || [];

      var wonDay = dState.board && dState.board.winnerDay && dState.board.winnerDay.slug === current.slug;
      var wonWeek = dState.board && dState.board.winnerWeek && dState.board.winnerWeek.slug === current.slug;
      var winnerBlock = "";
      if (wonDay || wonWeek) {
        var bFile = wonDay ? "badge-winner-day.svg" : "badge-winner-week.svg";
        var bAlt = wonDay ? "Launch of the Day on LookForIt.xyz" : "Launch of the Week on LookForIt.xyz";
        var snippet = '<a href="https://lookforit.xyz/p/' + encodeURIComponent(current.slug) + '/?ref=badge" target="_blank" rel="noopener"><img src="https://lookforit.xyz/assets/' + bFile + '" alt="' + bAlt + '" width="248" height="52" loading="lazy"></a>';
        var lv = Number(tot.lifetimeUpvotes || 0);
        winnerBlock =
          '<div class="winner-card' + (wonWeek && !wonDay ? " is-week" : "") + '">' +
            '<div class="rail-card-head" style="margin:0">' +
              '<span class="winner-pill' + (wonWeek && !wonDay ? " is-week" : "") + '">' + (wonDay ? "&#127942; Launch of the Day Winner" : "&#127941; Launch of the Week Winner") + "</span>" +
              '<span class="feed-count">' + lv + (lv === 1 ? " real vote" : " real votes") + "</span>" +
            "</div>" +
            '<p class="form-note" style="margin:0">Congratulations! Embed your official winner badge on your website:</p>' +
            '<img class="winner-badge-preview" src="/assets/' + bFile + '" alt="' + bAlt + '" width="248" height="52" />' +
            '<textarea id="winner-badge-snippet" rows="3" readonly aria-label="Winner badge HTML snippet" style="font-family:var(--mono);font-size:0.76rem">' + esc(snippet) + "</textarea>" +
            '<p style="margin:0"><button type="button" class="button ghost" id="copy-winner-badge" style="padding:0.35rem 0.9rem;font-size:0.8rem">Copy winner badge HTML</button></p>' +
          "</div>";
      }

      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Privacy-Safe &middot; Last 30 Days</p><h1>Analytics</h1></div>' +
          (tools.length > 1
            ? '<select id="analytics-tool-select" class="analytics-select" aria-label="Select tool">' +
                tools.map(function (t) {
                  return '<option value="' + esc(t.slug) + '"' + (t.slug === current.slug ? " selected" : "") + ">" + esc(t.name) + "</option>";
                }).join("") +
              "</select>"
            : '<span class="comm-tag">' + esc(current.name) + "</span>") +
        "</div>" +
        '<div class="dash-card" style="padding:0.75rem 1rem"><p class="form-note" style="margin:0">Real numbers only, updated daily (UTC). Automated bots are filtered out, counts are deduplicated hourly with a one-way hash, and <strong>no personal data of visitors is stored</strong>.</p></div>' +
        winnerBlock +
        '<div class="analytics-stats-grid">' +
          '<div class="dash-stat"><strong>' + Number(tot.view || 0) + "</strong><span>Tool Views (30d)</span></div>" +
          '<div class="dash-stat"><strong>' + Number(tot.click || 0) + "</strong><span>Website Clicks (30d)</span></div>" +
          '<div class="dash-stat"><strong>' + Number(tot.badge || 0) + "</strong><span>Badge Traffic (30d)</span></div>" +
          '<div class="dash-stat"><strong>' + Number(tot.lifetimeUpvotes || 0) + "</strong><span>Upvotes (Total)</span></div>" +
          '<div class="dash-stat"><strong>' + Number(tot.comment || 0) + "</strong><span>Comments (30d)</span></div>" +
        "</div>" +
        '<div class="chart-card">' +
          '<div class="chart-head"><h3>Traffic &amp; Referrals (30 days)</h3>' +
            '<div class="chart-legend">' +
              '<span><i class="chart-dot" style="background:var(--accent)"></i>Views</span>' +
              '<span><i class="chart-dot" style="background:var(--teal)"></i>Website clicks</span>' +
              '<span><i class="chart-dot" style="background:#6b7280"></i>Badge traffic</span>' +
            "</div>" +
          "</div>" +
          renderGroupedBarChart(days, [
            { label: "Views", color: "var(--accent)", values: s.view || [] },
            { label: "Website clicks", color: "var(--teal)", values: s.click || [] },
            { label: "Badge traffic", color: "#6b7280", values: s.badge || [] },
          ], "No views, clicks, or badge visits recorded in the last 30 days yet.") +
        "</div>" +
        '<div class="chart-card">' +
          '<div class="chart-head"><h3>Launch Engagement (30 days)</h3>' +
            '<div class="chart-legend">' +
              '<span><i class="chart-dot" style="background:var(--accent)"></i>Upvotes</span>' +
              '<span><i class="chart-dot" style="background:var(--teal)"></i>Comments</span>' +
            "</div>" +
          "</div>" +
          renderGroupedBarChart(days, [
            { label: "Upvotes", color: "var(--accent)", values: s.upvote || [] },
            { label: "Comments", color: "var(--teal)", values: s.comment || [] },
          ], "No upvotes or comments recorded in the last 30 days yet.") +
        "</div>"
      );
    }

    function payStatusPill(st) {
      if (st === "completed") return '<span class="dash-status-pill is-ok">Paid</span>';
      if (st === "revoked") return '<span class="dash-status-pill is-err">Revoked / Refunded</span>';
      if (st === "failed") return '<span class="dash-status-pill is-err">Failed</span>';
      if (st === "cancelled") return '<span class="dash-status-pill">Cancelled</span>';
      return '<span class="dash-status-pill is-warn">Pending</span>';
    }

    function renderBillingPanel() {
      var bill = dState.billing || { configured: false, mode: "unconfigured", plans: [], payments: [] };
      var subs = dState.submissions || [];
      var plans = (bill.plans && bill.plans.length) ? bill.plans : [
        { id: "featured", label: "Featured Slot (Sponsored)", amount: "49.00", currency: "USD", billing: "one_time_30d", description: "Featured slot (always labelled Sponsored) — 30-day one-time payment, no auto-renewal." },
        { id: "verified", label: "Verified Listing Add-on", amount: "9.00", currency: "USD", billing: "one_time_30d", description: "Verified badge displayed on your tool listing — 30-day one-time payment, no auto-renewal." },
        { id: "nobadge", label: "Standard Launch (no badge)", amount: "19.00", currency: "USD", billing: "one_time", description: "One-time launch fee without adding the LookForIt badge." },
        { id: "fast", label: "Skip the Queue Add-on", amount: "29.00", currency: "USD", billing: "one_time", description: "Moves your launch date to within 48 hours after approval & payment." },
      ];
      var selectedRef = dState.selectedBillingRef || (subs[0] && subs[0].ref) || "";
      dState.selectedBillingRef = selectedRef;
      var selectedSub = subs.find(function (s) { return s.ref === selectedRef; }) || null;
      var selectedSt = String((selectedSub && selectedSub.status) || "");
      var isApprovedForPay = Boolean(selectedSub && !/reject|pending|waitlist/i.test(selectedSt) && /^(approved|launched|whitelisted — badge verified)\b/i.test(selectedSt));
      var payments = bill.payments || [];

      var slots = bill.featuredSlots || { max: 5, used: 0, available: 5, full: false, waitlistCount: 0, myWaitlistRefs: [] };
      var isWaitlisted = Array.isArray(slots.myWaitlistRefs) && slots.myWaitlistRefs.indexOf(selectedRef) !== -1;

      var configBanner = bill.configured
        ? '<div class="dash-card" style="padding:0.75rem 1rem"><p class="form-note" style="margin:0">Payments are verified server-side via <strong>PayPal (' + esc(bill.mode) + ')</strong>. All plans (including 30-day Featured &amp; Verified) are <strong>one-time payments with no auto-renewal</strong>, unlocked only after manual approval. If cancelled or failed, nothing changes.</p></div>'
        : '<div class="key-box" style="margin:0"><p style="margin:0;font-size:0.88rem"><strong>PayPal setup pending:</strong> Add <code>PAYPAL_CLIENT_ID</code>, <code>PAYPAL_CLIENT_SECRET</code>, and <code>PAYPAL_MODE</code> (<code>sandbox</code> or <code>live</code>) in Vercel Environment Variables to activate live self-serve checkout. Exact prices below are locked server-side.</p></div>';

      var slotBanner =
        '<div class="dash-card" style="padding:0.75rem 1rem">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:0.65rem;flex-wrap:wrap">' +
            '<p class="form-note" style="margin:0"><strong>Featured Slots (max ' + Number(slots.max || 5) + ' at one time):</strong> ' +
              (slots.full
                ? '<span style="color:#b91c1c;font-weight:700">0 of ' + Number(slots.max || 5) + ' available — currently full</span>. Waiting list open (no payment taken).'
                : '<strong>' + Number(slots.available) + " of " + Number(slots.max || 5) + "</strong> available (" + Number(slots.used) + " active).") +
            "</p>" +
            '<span class="dash-status-pill ' + (slots.full ? "is-warn" : "is-ok") + '">' +
              (slots.full ? "Waitlist (" + Number(slots.waitlistCount || 0) + ")" : Number(slots.used) + " / " + Number(slots.max || 5) + " used") +
            "</span>" +
          "</div>" +
          '<div class="slot-meter" aria-hidden="true"><div style="width:' + Math.min(100, Math.round((Number(slots.used || 0) / Math.max(1, Number(slots.max || 5))) * 100)) + '%"></div></div>' +
        "</div>";

      var msgBanner = dState.billingMessage
        ? '<div class="key-box" role="status" style="margin:0">' + esc(dState.billingMessage) + "</div>"
        : "";

      var pickerHtml = subs.length
        ? '<div class="dash-card">' +
            '<div class="analytics-toolbar">' +
              '<div><h3 style="margin:0">Select tool to upgrade</h3><p class="form-note" style="margin:0.15rem 0 0">' +
                (isApprovedForPay ? "Choose one of your approved tools before starting PayPal checkout." : "This tool is awaiting manual approval — PayPal checkout opens after approval.") +
              "</p></div>" +
              '<select id="billing-tool-select" class="analytics-select" aria-label="Select tool">' +
                subs.map(function (s) {
                  return '<option value="' + esc(s.ref) + '"' + (s.ref === selectedRef ? " selected" : "") + ">" + esc(s.name) + " (" + esc(s.ref) + ")</option>";
                }).join("") +
              "</select>" +
            "</div>" +
          "</div>" +
          '<div class="billing-grid">' +
            plans.map(function (p) {
              var is30d = p.billing === "one_time_30d" || p.billing === "monthly";
              var priceText = "$" + p.amount.replace(/\.00$/, "") + (is30d ? "/mo" : "");
              if (p.id === "fast") priceText = "+$" + p.amount.replace(/\.00$/, "");
              var isFeaturedFull = p.id === "featured" && slots.full;
              var ctaHtml = isFeaturedFull
                ? (isWaitlisted
                    ? '<button type="button" class="button ghost" style="width:100%" disabled>On Featured Waiting List &#10003;</button>'
                    : '<button type="button" class="button ghost" style="width:100%" data-join-featured-waitlist="' + esc(selectedRef) + '">Join Featured Waiting List (no charge)</button>')
                : (!isApprovedForPay
                    ? '<button type="button" class="button ghost" style="width:100%" disabled>Awaiting manual approval</button>'
                    : '<button type="button" class="button primary" style="width:100%" data-buy-plan="' + esc(p.id) + '"' + (bill.configured ? "" : " disabled") + ">" +
                        (bill.configured ? "Pay " + esc(priceText) + " with PayPal &rarr;" : "PayPal not configured yet") +
                      "</button>");
              return '<article class="billing-plan-card">' +
                '<div class="rail-card-head" style="margin:0"><h3>' + esc(p.label) + '</h3><strong class="billing-price">' + esc(priceText) + "</strong></div>" +
                '<p class="form-note" style="margin:0;flex:1">' + esc(p.description || "") +
                  (isFeaturedFull ? " <strong>All " + Number(slots.max || 5) + " slots are taken right now — no money is charged to join the waiting list.</strong>" : "") +
                "</p>" +
                ctaHtml +
              "</article>";
            }).join("") +
          "</div>"
        : '<div class="dash-card"><h3>Submit a tool first</h3><p class="form-note">You need at least one tool submission under your account to purchase a listing upgrade or fast-track slot.</p><p><a class="button primary" href="/submit/">Submit a tool &rarr;</a></p></div>';

      var historyHtml = '<div class="dash-card">' +
        '<h3>Payment History &amp; Receipts</h3>' +
        (payments.length
          ? '<div style="overflow-x:auto"><table class="pay-table"><thead><tr><th>Receipt</th><th>Tool</th><th>Plan</th><th>Amount</th><th>Status</th><th>Date</th><th></th></tr></thead><tbody>' +
              payments.map(function (r) {
                var open = dState.openReceiptId === r.orderId;
                return "<tr>" +
                  "<td><code>" + esc(r.receiptNo || r.orderId) + "</code></td>" +
                  "<td>" + esc(r.toolName || r.ref) + ' <span class="feed-count">(' + esc(r.ref) + ")</span></td>" +
                  "<td>" + esc(r.planLabel || r.plan) + "</td>" +
                  "<td>$" + esc(r.amount) + " " + esc(r.currency || "USD") + "</td>" +
                  "<td>" + payStatusPill(r.status) + "</td>" +
                  "<td>" + esc((r.completedAt || r.createdAt || "").slice(0, 10)) + "</td>" +
                  '<td><button type="button" class="button ghost" style="padding:0.2rem 0.65rem;font-size:0.74rem" data-toggle-receipt="' + esc(r.orderId) + '">' + (open ? "Hide" : "Receipt") + "</button></td>" +
                "</tr>" +
                (open
                  ? '<tr><td colspan="7"><div class="receipt-box">' +
                      '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.5rem"><strong>Syeds Enterprises &middot; LookForIt.xyz Receipt</strong><code>' + esc(r.receiptNo) + "</code></div>" +
                      '<p class="form-note" style="margin:0.4rem 0 0">PayPal Order: <code>' + esc(r.orderId) + "</code>" + (r.captureId ? " &middot; Capture: <code>" + esc(r.captureId) + "</code>" : "") + "<br>" +
                      "Tool: <strong>" + esc(r.toolName) + "</strong> (" + esc(r.ref) + ") &middot; Plan: " + esc(r.planLabel) + "<br>" +
                      "Amount: <strong>$" + esc(r.amount) + " " + esc(r.currency || "USD") + "</strong> &middot; Status: <strong>" + esc(r.status) + "</strong>" +
                      (r.revokeReason ? "<br>Revoke / Refund note: " + esc(r.revokeReason) : "") + "</p>" +
                    "</div></td></tr>"
                  : "");
              }).join("") +
            "</tbody></table></div>"
          : '<p class="form-note" style="margin:0.35rem 0 0">No payments yet. Completed PayPal receipts appear here automatically.</p>') +
      "</div>";

      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Self-Serve Upgrades &middot; PayPal</p><h1>Billing &amp; Receipts</h1></div>' +
          '<span class="comm-tag">Syeds Enterprises</span>' +
        "</div>" +
        configBanner + msgBanner + pickerHtml + historyHtml
      );
    }

    function renderQueuePanel() {
      var groups = [
        { title: "Launching today", items: dState.board.today || [] },
        { title: "This week", items: dState.board.thisWeek || [] },
        { title: "Upcoming dated Monday queue", items: dState.board.upcoming || [] },
      ];
      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Schedule</p><h1>Launch Queue</h1></div>' +
          '<a class="button primary" href="/submit/">Reserve a slot &rarr;</a>' +
        "</div>" +
        '<div class="dash-card"><p class="form-note" style="margin:0">Free badge launches run on Mondays. Add <strong>+$29</strong> fast-track to launch within 48 hours after approval and payment. Featured slots are <strong>$49/month</strong> (Sponsored, max 5 active) and Verified add-on is <strong>$9/month</strong> — both 30-day one-time payments, no auto-renewal.</p></div>' +
        groups.map(function (g) {
          return '<div class="dash-card"><h3>' + g.title + "</h3>" +
            (g.items.length
              ? '<div style="display:flex;flex-direction:column;gap:0.65rem;margin-top:0.65rem">' + g.items.map(function (s) {
                  var href = s.isStatic ? s.url : "/p/" + encodeURIComponent(s.slug || "") + "/";
                  return '<div class="dash-notif-item">' +
                    '<div><a href="' + esc(href) + '" style="font-weight:700;color:var(--ink);text-decoration:none">' + esc(s.name) + '</a><p>' + esc(s.tagline || "") + "</p></div>" +
                    '<div style="text-align:right;flex-shrink:0"><span class="rail-item-date">' + esc(s.launchDate || "TBD") + '</span><span style="display:block;font-size:0.72rem;color:var(--muted);margin-top:0.2rem">' + esc(s.status) + "</span></div>" +
                  "</div>";
                }).join("") + "</div>"
              : '<p class="form-note" style="margin:0.4rem 0 0">No launches scheduled in this window.</p>') +
          "</div>";
        }).join("")
      );
    }

    function renderNotificationsPanel() {
      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Inbox</p><h1>Notifications' + (dState.unreadCount ? " (" + dState.unreadCount + " unread)" : "") + "</h1></div>" +
          (dState.unreadCount ? '<button type="button" id="mark-all-read" class="button ghost">Mark all read</button>' : "") +
        "</div>" +
        (dState.notifications.length
          ? dState.notifications.map(function (n) {
              return '<div class="dash-notif-item' + (n.read ? "" : " unread") + '">' +
                "<div>" +
                  "<strong>" + esc(n.title) + "</strong>" +
                  "<p>" + esc(n.body) + "</p>" +
                  (n.link ? '<p style="margin-top:0.35rem"><a href="' + esc(n.link) + '" style="font-size:0.8rem;font-weight:600">Open &rarr;</a></p>' : "") +
                "</div>" +
                '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:0.35rem;flex-shrink:0">' +
                  '<span class="feed-count">' + esc((n.at || "").slice(0, 10)) + "</span>" +
                  (!n.read ? '<button type="button" class="button ghost" style="padding:0.2rem 0.6rem;font-size:0.72rem" data-read-notif="' + esc(n.id) + '">Mark read</button>' : "") +
                "</div>" +
              "</div>";
            }).join("")
          : '<div class="dash-card"><p class="form-note" style="margin:0">You are all caught up.</p></div>')
      );
    }

    function renderDataPanel() {
      var u = dState.user;
      var items = [
        { label: "Account & Profile", value: "@" + esc(u.username) + " (" + esc(u.email) + ")", detail: "Display name, bio, website, socials, DPDP consent timestamp, and salted scrypt password hash (never plain text)." },
        { label: "Tool Submissions", value: dState.stats.totalTools + (dState.stats.totalTools === 1 ? " tool" : " tools"), detail: "Tool details, launch dates, queue status, badge verification status, and reference codes." },
        { label: "Community Posts", value: dState.stats.totalPosts + (dState.stats.totalPosts === 1 ? " post" : " posts"), detail: "Your text + code community posts, moderation status, upvotes, and comments." },
        { label: "Ask-the-Maker Q&A", value: "Stored when you ask or answer", detail: "Questions you ask on tool pages (and answers as a maker) are moderated before going public and included in your export." },
        { label: "Followers & Following", value: Number(dState.stats.followers || 0) + " followers &middot; " + Number(dState.stats.following || 0) + " following", detail: "Used strictly to show real counts and send in-app launch notifications." },
        { label: "Notifications & Receipts", value: dState.notifications.length + " alerts &middot; " + ((dState.billing.payments || []).length) + " receipts", detail: "In-app inbox alerts and PayPal upgrade receipts (non-personal ledger anonymized if you delete your account)." },
        { label: "Visitor Analytics", value: "Zero personal data", detail: "Daily views, clicks, and badge traffic use a short-lived one-way hash only. No visitor IPs or profiles are stored." },
      ];
      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">DPDP Act, 2023 &middot; Syeds Enterprises</p><h1>My Data &amp; Privacy</h1></div>' +
          '<a class="button ghost" href="/privacy-policy/">Privacy Policy &rarr;</a>' +
        "</div>" +
        '<div class="dash-card">' +
          '<h3>What data LookForIt keeps about you</h3>' +
          '<p class="form-note" style="margin:0 0 0.85rem">No hidden tracking or third-party ad profiling profiles. Below is a clear summary of every category of data stored under <strong>@' + esc(u.username) + "</strong>.</p>" +
          '<div class="data-summary-grid">' +
            items.map(function (it) {
              return '<div class="data-summary-item">' +
                '<strong>' + esc(it.label) + "</strong>" +
                '<span class="data-summary-val">' + it.value + "</span>" +
                "<p>" + esc(it.detail) + "</p>" +
              "</div>";
            }).join("") +
          "</div>" +
        "</div>" +
        '<div class="dash-card">' +
          "<h3>Download My Data</h3>" +
          '<p class="form-note" style="margin:0 0 0.75rem">Export a complete JSON copy of your profile, tool submissions, community posts, Q&amp;A questions, follower graph, notifications, payment receipts, Featured waitlist entries, and newsletter status.</p>' +
          '<a class="button primary" href="/api/auth/?action=export" download>Download my data (JSON) &darr;</a>' +
        "</div>" +
        '<form id="delete-account-form" class="dash-card dash-danger">' +
          "<h3>Delete My Data &amp; Account</h3>" +
          '<p class="form-note" style="margin:0 0 0.7rem">Permanently deletes your profile, email lookup, active sessions, notifications, follower links, Featured waitlist entries, <strong>all community posts</strong> (with comments &amp; upvotes), <strong>all questions you asked</strong>, newsletter signup, and pending submissions, and scrubs your personal data from launched listings. Payment receipt ledgers are anonymized to <code>erased_user</code>. Enter your password to confirm.</p>' +
          '<div class="row">' +
            '<label>Confirm password<input type="password" name="password" required autocomplete="current-password" /></label>' +
          "</div>" +
          '<p style="margin:0.9rem 0 0"><button class="button ghost" style="border-color:#b91c1c;color:#b91c1c" type="submit">Delete my account &amp; data</button></p>' +
          '<p id="delete-result" class="form-note" role="status"></p>' +
        "</form>"
      );
    }

    function renderSettingsPanel() {
      var u = dState.user;
      var emailUpdates = !u.prefs || u.prefs.emailUpdates !== false;
      var tf = u.twoFactor || { enabled: Boolean(u.twoFactorEnabled), backupCodesRemaining: 0 };
      var tfEnabled = Boolean(tf.enabled || u.twoFactorEnabled);
      var tfHtml = "";

      if (dState.newBackupCodes && dState.newBackupCodes.length) {
        tfHtml +=
          '<div class="key-box" style="margin:0 0 0.85rem;border-color:var(--accent)">' +
            '<p style="margin:0 0 0.4rem"><strong>Save your 8 one-time backup codes now</strong></p>' +
            '<p class="form-note" style="margin:0 0 0.55rem">Each code works once if you lose your phone. They are stored hashed and <strong>will not be shown again</strong>.</p>' +
            '<pre id="tfa-backup-pre" style="margin:0 0 0.6rem;padding:0.65rem 0.8rem;border-radius:8px;background:var(--surface-alt);font-family:var(--mono);font-size:0.86rem;line-height:1.65;user-select:all">' + esc(dState.newBackupCodes.join("\n")) + "</pre>" +
            '<div style="display:flex;flex-wrap:wrap;gap:0.5rem">' +
              '<button type="button" class="button primary" id="tfa-copy-backups" style="padding:0.35rem 0.85rem;font-size:0.82rem">Copy codes</button>' +
              '<button type="button" class="button ghost" id="tfa-dl-backups" style="padding:0.35rem 0.85rem;font-size:0.82rem">Download .txt</button>' +
              '<button type="button" class="button ghost" id="tfa-dismiss-backups" style="padding:0.35rem 0.85rem;font-size:0.82rem">I saved them</button>' +
            "</div>" +
          "</div>";
      }

      if (!tfEnabled) {
        if (dState.pendingTotpSetup) {
          var st = dState.pendingTotpSetup;
          tfHtml +=
            '<div style="margin:0.5rem 0 0.85rem">' +
              '<p class="form-note" style="margin:0 0 0.6rem">1. Scan this QR code (generated locally — never sent to any external service) in Google Authenticator, 1Password, Authy, Bitwarden, or Apple Passwords, or enter the setup key manually:</p>' +
              '<div style="display:flex;flex-wrap:wrap;gap:1rem;align-items:center;margin:0 0 0.75rem">' +
                '<div style="padding:8px;background:#ffffff;border:1px solid var(--line);border-radius:10px;line-height:0">' + st.qrSvg + "</div>" +
                '<div style="min-width:200px;flex:1">' +
                  '<p class="form-note" style="margin:0 0 0.25rem">Manual setup key:</p>' +
                  '<code id="tfa-setup-secret" style="display:inline-block;padding:0.4rem 0.6rem;border-radius:6px;background:var(--surface-alt);font-size:0.82rem;word-break:break-all;user-select:all">' + esc(st.secret) + "</code>" +
                  '<p style="margin:0.45rem 0 0"><button type="button" class="button ghost" id="tfa-copy-secret" style="padding:0.25rem 0.65rem;font-size:0.78rem">Copy setup key</button></p>' +
                "</div>" +
              "</div>" +
              '<form id="tfa-confirm-form">' +
                '<label>2. Enter the 6-digit code from your app to confirm<input type="text" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" placeholder="000000" required /></label>' +
                '<p style="margin:0.65rem 0 0;display:flex;flex-wrap:wrap;gap:0.5rem">' +
                  '<button type="submit" class="button primary">Confirm &amp; Enable 2FA</button>' +
                  '<button type="button" class="button ghost" id="tfa-cancel-setup">Cancel</button>' +
                "</p>" +
                '<p id="tfa-status" class="form-note" role="status"></p>' +
              "</form>" +
            "</div>";
        } else {
          tfHtml +=
            '<p class="form-note" style="margin:0 0 0.75rem">Optional extra protection for your account. Email verification is already required; enabling an authenticator app (TOTP) adds a 6-digit code step on sign-in, password changes, and email changes.</p>' +
            '<p style="margin:0"><button type="button" class="button primary" id="tfa-start-btn">Enable authenticator 2FA</button></p>' +
            '<p id="tfa-status" class="form-note" role="status"></p>';
        }
      } else {
        tfHtml +=
          '<p class="form-note" style="margin:0 0 0.75rem">Authenticator 2FA is <strong>active</strong>. Unused one-time backup codes remaining: <strong>' + Number(tf.backupCodesRemaining || 0) + ' / 8</strong>.</p>' +
          '<details style="margin:0 0 0.75rem"><summary style="cursor:pointer;font-weight:600;font-size:0.88rem">Regenerate backup codes</summary>' +
            '<form id="tfa-regen-form" style="margin-top:0.6rem">' +
              '<p class="form-note" style="margin:0 0 0.5rem">Generates 8 fresh codes and immediately invalidates all old ones.</p>' +
              '<div class="row">' +
                '<label>Current password<input type="password" name="password" required autocomplete="current-password" /></label>' +
                '<label>Current 6-digit code (or backup code)<input type="text" name="code" required autocomplete="one-time-code" placeholder="123456 or ABCD-EFGH" /></label>' +
              "</div>" +
              '<p style="margin:0.6rem 0 0"><button type="submit" class="button ghost">Generate 8 new codes</button></p>' +
              '<p id="tfa-regen-status" class="form-note" role="status"></p>' +
            "</form>" +
          "</details>" +
          '<details><summary style="cursor:pointer;font-weight:600;font-size:0.88rem;color:#b91c1c">Disable authenticator 2FA</summary>' +
            '<form id="tfa-disable-form" style="margin-top:0.6rem">' +
              '<div class="row">' +
                '<label>Current password<input type="password" name="password" required autocomplete="current-password" /></label>' +
                '<label>Current 6-digit code (or backup code)<input type="text" name="code" required autocomplete="one-time-code" placeholder="123456 or ABCD-EFGH" /></label>' +
              "</div>" +
              '<p style="margin:0.6rem 0 0"><button type="submit" class="button ghost" style="border-color:#b91c1c;color:#b91c1c">Disable 2FA</button></p>' +
              '<p id="tfa-disable-status" class="form-note" role="status"></p>' +
            "</form>" +
          "</details>" +
          '<p class="form-note" style="margin:0.75rem 0 0">Lost your phone and backup codes? Email <a href="mailto:founder@syedsenterprises.org">founder@syedsenterprises.org</a> for a verified admin 2FA reset.</p>';
      }

      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Account</p><h1>Settings</h1></div>' +
          '<a class="button ghost" href="/u/' + encodeURIComponent(u.username) + '/">View public profile</a>' +
        "</div>" +
        '<form id="profile-form" class="dash-card">' +
          "<h3>Maker Profile</h3>" +
          '<div class="row">' +
            '<label>Display name<input type="text" name="name" maxlength="60" value="' + esc(u.name) + '" /></label>' +
            '<label>Email address<input type="email" name="email" maxlength="200" value="' + esc(u.email || "") + '" /></label>' +
            '<p class="form-note" style="margin:-0.35rem 0 0.2rem">' +
              (u.pendingEmail
                ? "Pending change to <strong>" + esc(u.pendingEmail) + "</strong> — click the link sent to the new address. Your current email stays active until verified."
                : "Changing your email requires verifying the new address before it replaces the current one.") +
            "</p>" +
            (tfEnabled
              ? '<label>Authenticator or backup code (only needed to change email)<input type="text" name="totp" maxlength="16" autocomplete="one-time-code" placeholder="123456 or ABCD-EFGH" /></label>'
              : "") +
            '<label>Bio<textarea name="bio" rows="3" maxlength="500">' + esc(u.bio || "") + "</textarea></label>" +
            '<label>Website<input type="url" name="website" placeholder="https://" value="' + esc(u.website || "") + '" /></label>' +
            '<label>X handle<input type="text" name="x" placeholder="@handle" value="' + esc((u.socials || {}).x || "") + '" /></label>' +
            '<label>GitHub<input type="text" name="github" placeholder="username" value="' + esc((u.socials || {}).github || "") + '" /></label>' +
            '<label style="display:flex;align-items:center;gap:0.5rem;font-weight:500"><input type="checkbox" name="emailUpdates"' + (emailUpdates ? " checked" : "") + " /> Receive launch queue email updates</label>" +
          "</div>" +
          '<p style="margin:0.9rem 0 0"><button class="button primary" type="submit">Save profile</button></p>' +
          '<p id="profile-result" class="form-note" role="status"></p>' +
        "</form>" +
        '<div class="dash-card" id="settings-security">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.45rem">' +
            '<h3 style="margin:0">Security &mdash; Two-Factor Authentication</h3>' +
            '<span class="dash-status-pill ' + (tfEnabled ? "is-ok" : "is-warn") + '">' + (tfEnabled ? "Enabled" : "Optional &middot; Off") + "</span>" +
          "</div>" +
          tfHtml +
        "</div>" +
        '<form id="password-form" class="dash-card">' +
          "<h3>Change Password</h3>" +
          '<p class="form-note" style="margin:0 0 0.7rem">Passwords are salted and scrypt-hashed server-side. Updating signs out other sessions.</p>' +
          '<div class="row">' +
            '<label>Current password<input type="password" name="currentPassword" required autocomplete="current-password" /></label>' +
            '<label>New password (min 8 chars)<input type="password" name="newPassword" required minlength="8" autocomplete="new-password" /></label>' +
            (tfEnabled
              ? '<label>Authenticator or backup code *<input type="text" name="totp" required maxlength="16" autocomplete="one-time-code" placeholder="123456 or ABCD-EFGH" /></label>'
              : "") +
          "</div>" +
          '<p style="margin:0.9rem 0 0"><button class="button primary" type="submit">Update password</button></p>' +
          '<p id="password-result" class="form-note" role="status"></p>' +
        "</form>" +
        '<div class="dash-card">' +
          "<h3>Your Data (DPDP Act, 2023)</h3>" +
          '<p class="form-note" style="margin:0 0 0.75rem">See exactly what personal data LookForIt stores about you, download a JSON export, or permanently delete your account (including any 2FA secret and backup codes) with password confirmation on the <strong>My Data</strong> page.</p>' +
          '<button type="button" class="button ghost" data-dash-nav="data">Open My Data &amp; Privacy &rarr;</button>' +
        "</div>"
      );
    }

    function bindDashboardEvents() {
      dash.querySelectorAll("[data-dash-nav]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var next = btn.getAttribute("data-dash-nav");
          if (VALID_SECTIONS.indexOf(next) === -1) return;
          dState.section = next;
          history.replaceState(null, "", "#" + next);
          renderDashboard();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      });

      var resendBtn = document.getElementById("dash-resend-verify");
      if (resendBtn) {
        resendBtn.addEventListener("click", function () {
          var stEl = document.getElementById("dash-resend-verify-status");
          resendBtn.disabled = true;
          if (stEl) stEl.textContent = "Sending verification link…";
          api("/api/auth/?action=resend_verification", {
            method: "POST",
            body: JSON.stringify({}),
          }).then(function (x) {
            resendBtn.disabled = false;
            if (stEl) stEl.textContent = (x.j && (x.j.message || x.j.error)) || (x.ok ? "Verification email sent." : "Could not resend email.");
            if (x.ok && x.j && x.j.alreadyVerified) {
              dState.user.emailVerified = true;
              setTimeout(renderDashboard, 500);
            }
          }).catch(function () {
            resendBtn.disabled = false;
            if (stEl) stEl.textContent = "Verification API unavailable right now.";
          });
        });
      }

      var lo = document.getElementById("dash-logout");
      if (lo) {
        lo.addEventListener("click", function () {
          api("/api/auth/?action=logout", { method: "POST", body: "{}" }).finally(function () {
            setStoredUsername(null);
            location.href = "/";
          });
        });
      }

      var pf = document.getElementById("profile-form");
      if (pf) {
        pf.addEventListener("submit", function (e) {
          e.preventDefault();
          var f = pf.elements;
          var out = document.getElementById("profile-result");
          out.textContent = "Saving…";
          api("/api/profile/", {
            method: "POST",
            body: JSON.stringify({
              name: f.name.value,
              email: f.email ? f.email.value : undefined,
              totp: f.totp ? f.totp.value.trim() : undefined,
              bio: f.bio.value,
              website: f.website.value,
              emailUpdates: f.emailUpdates.checked,
              socials: { x: f.x.value, github: f.github.value },
            }),
          }).then(function (x) {
            if (x.ok && x.j.user) {
              dState.user = x.j.user;
              if (x.j.emailChangeRequested) {
                out.textContent = x.j.pendingEmailSent
                  ? "Profile saved ✓ Check your new email inbox to confirm the switch (old email stays active until verified)."
                  : "Profile saved ✓ Email change is pending verification — use Resend in the banner once email sending is configured.";
              } else {
                out.textContent = "Profile saved ✓";
              }
              setTimeout(renderDashboard, 600);
            } else {
              out.textContent = x.j.error || "Save failed.";
            }
          });
        });
      }

      var tfaStartBtn = document.getElementById("tfa-start-btn");
      if (tfaStartBtn) {
        tfaStartBtn.addEventListener("click", function () {
          var stEl = document.getElementById("tfa-status");
          tfaStartBtn.disabled = true;
          if (stEl) stEl.textContent = "Generating secret & QR code locally…";
          api("/api/auth/?action=totp_setup", { method: "POST", body: "{}" }).then(function (x) {
            tfaStartBtn.disabled = false;
            if (x.ok && x.j.secret && x.j.qrSvg) {
              dState.pendingTotpSetup = { secret: x.j.secret, qrSvg: x.j.qrSvg };
              renderDashboard();
            } else if (stEl) {
              stEl.textContent = (x.j && x.j.error) || "Could not start 2FA setup.";
            }
          }).catch(function () {
            tfaStartBtn.disabled = false;
            if (stEl) stEl.textContent = "2FA setup unavailable right now.";
          });
        });
      }

      var tfaCopySecret = document.getElementById("tfa-copy-secret");
      if (tfaCopySecret && dState.pendingTotpSetup) {
        tfaCopySecret.addEventListener("click", function () {
          if (navigator.clipboard) navigator.clipboard.writeText(dState.pendingTotpSetup.secret).catch(function () {});
          tfaCopySecret.textContent = "Copied ✓";
          setTimeout(function () { tfaCopySecret.textContent = "Copy setup key"; }, 1800);
        });
      }

      var tfaCancelSetup = document.getElementById("tfa-cancel-setup");
      if (tfaCancelSetup) {
        tfaCancelSetup.addEventListener("click", function () {
          dState.pendingTotpSetup = null;
          renderDashboard();
        });
      }

      var tfaConfirmForm = document.getElementById("tfa-confirm-form");
      if (tfaConfirmForm) {
        tfaConfirmForm.addEventListener("submit", function (e) {
          e.preventDefault();
          var stEl = document.getElementById("tfa-status");
          var code = tfaConfirmForm.elements.code.value.replace(/\s+/g, "");
          if (stEl) stEl.textContent = "Verifying 6-digit code…";
          api("/api/auth/?action=totp_enable", {
            method: "POST",
            body: JSON.stringify({ code: code }),
          }).then(function (x) {
            if (x.ok && x.j.user) {
              dState.user = x.j.user;
              dState.pendingTotpSetup = null;
              dState.newBackupCodes = Array.isArray(x.j.backupCodes) ? x.j.backupCodes : [];
              renderDashboard();
            } else if (stEl) {
              stEl.textContent = (x.j && x.j.error) || "Invalid 6-digit code.";
            }
          });
        });
      }

      var tfaCopyBackups = document.getElementById("tfa-copy-backups");
      if (tfaCopyBackups && dState.newBackupCodes) {
        tfaCopyBackups.addEventListener("click", function () {
          if (navigator.clipboard) navigator.clipboard.writeText(dState.newBackupCodes.join("\n")).catch(function () {});
          tfaCopyBackups.textContent = "Copied ✓";
          setTimeout(function () { tfaCopyBackups.textContent = "Copy codes"; }, 1800);
        });
      }

      var tfaDlBackups = document.getElementById("tfa-dl-backups");
      if (tfaDlBackups && dState.newBackupCodes) {
        tfaDlBackups.addEventListener("click", function () {
          var blob = new Blob(
            ["LookForIt.xyz — One-time 2FA backup codes (@" + dState.user.username + ")\n\n" + dState.newBackupCodes.join("\n") + "\n\nEach code works once. Keep this file private.\n"],
            { type: "text/plain;charset=utf-8" }
          );
          var a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "lookforit-2fa-backup-codes.txt";
          a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
        });
      }

      var tfaDismissBackups = document.getElementById("tfa-dismiss-backups");
      if (tfaDismissBackups) {
        tfaDismissBackups.addEventListener("click", function () {
          dState.newBackupCodes = null;
          renderDashboard();
        });
      }

      var tfaRegenForm = document.getElementById("tfa-regen-form");
      if (tfaRegenForm) {
        tfaRegenForm.addEventListener("submit", function (e) {
          e.preventDefault();
          var stEl = document.getElementById("tfa-regen-status");
          if (stEl) stEl.textContent = "Regenerating codes…";
          api("/api/auth/?action=totp_regenerate_backups", {
            method: "POST",
            body: JSON.stringify({
              password: tfaRegenForm.elements.password.value,
              code: tfaRegenForm.elements.code.value.trim(),
            }),
          }).then(function (x) {
            if (x.ok && x.j.user) {
              dState.user = x.j.user;
              dState.newBackupCodes = Array.isArray(x.j.backupCodes) ? x.j.backupCodes : [];
              renderDashboard();
            } else if (stEl) {
              stEl.textContent = (x.j && x.j.error) || "Could not regenerate backup codes.";
            }
          });
        });
      }

      var tfaDisableForm = document.getElementById("tfa-disable-form");
      if (tfaDisableForm) {
        tfaDisableForm.addEventListener("submit", function (e) {
          e.preventDefault();
          if (!confirm("Disable authenticator 2FA and delete all backup codes from your account?")) return;
          var stEl = document.getElementById("tfa-disable-status");
          if (stEl) stEl.textContent = "Disabling 2FA…";
          api("/api/auth/?action=totp_disable", {
            method: "POST",
            body: JSON.stringify({
              password: tfaDisableForm.elements.password.value,
              code: tfaDisableForm.elements.code.value.trim(),
            }),
          }).then(function (x) {
            if (x.ok && x.j.user) {
              dState.user = x.j.user;
              dState.newBackupCodes = null;
              dState.pendingTotpSetup = null;
              renderDashboard();
            } else if (stEl) {
              stEl.textContent = (x.j && x.j.error) || "Could not disable 2FA.";
            }
          });
        });
      }

      var pwf = document.getElementById("password-form");
      if (pwf) {
        pwf.addEventListener("submit", function (e) {
          e.preventDefault();
          var f = pwf.elements;
          var out = document.getElementById("password-result");
          out.textContent = "Updating password…";
          api("/api/auth/?action=change_password", {
            method: "POST",
            body: JSON.stringify({
              currentPassword: f.currentPassword.value,
              newPassword: f.newPassword.value,
              totp: f.totp ? f.totp.value.trim() : undefined,
            }),
          }).then(function (x) {
            out.textContent = x.ok ? "Password updated ✓ Other sessions signed out." : (x.j.error || "Update failed.");
            if (x.ok) pwf.reset();
          });
        });
      }

      var daf = document.getElementById("delete-account-form");
      if (daf) {
        daf.addEventListener("submit", function (e) {
          e.preventDefault();
          if (!confirm("Permanently delete your LookForIt maker account? This cannot be undone.")) return;
          var out = document.getElementById("delete-result");
          api("/api/auth/?action=delete_account", {
            method: "POST",
            body: JSON.stringify({ password: daf.elements.password.value }),
          }).then(function (x) {
            if (x.ok) {
              setStoredUsername(null);
              location.href = "/";
            } else {
              out.textContent = x.j.error || "Delete failed.";
            }
          });
        });
      }

      var postForm = document.getElementById("post-form");
      if (postForm) {
        var submitMode = "pending";
        postForm.querySelectorAll("[data-post-submit]").forEach(function (b) {
          b.addEventListener("click", function () { submitMode = b.getAttribute("data-post-submit") || "pending"; });
        });
        var insertBtn = document.getElementById("insert-code-btn");
        var bodyInput = document.getElementById("post-body-input");
        if (insertBtn && bodyInput) {
          insertBtn.addEventListener("click", function () {
            var tpl = "\n```js\n// Paste your code snippet here\n```\n";
            var start = bodyInput.selectionStart || bodyInput.value.length;
            bodyInput.value = bodyInput.value.slice(0, start) + tpl + bodyInput.value.slice(start);
            bodyInput.focus();
          });
        }
        var previewBtn = document.getElementById("preview-post-btn");
        var previewBox = document.getElementById("post-live-preview");
        if (previewBtn && previewBox && bodyInput) {
          previewBtn.addEventListener("click", function () {
            var showing = previewBox.style.display !== "none";
            if (showing) {
              previewBox.style.display = "none";
              previewBtn.textContent = "Preview";
            } else {
              var L = window.LookForItCode;
              previewBox.innerHTML =
                '<div class="rail-card-head" style="margin:0"><span class="comm-tag">Community</span><span class="feed-count">Live Preview</span></div>' +
                '<h3 style="margin:0;font-family:var(--serif)">' + esc(postForm.elements.title.value || "Untitled post") + "</h3>" +
                '<div class="comm-body">' + (L ? L.renderBody(bodyInput.value) : esc(bodyInput.value)) + "</div>";
              previewBox.style.display = "flex";
              previewBtn.textContent = "Hide preview";
            }
          });
        }
        var cancelEdit = document.getElementById("cancel-edit-post");
        if (cancelEdit) {
          cancelEdit.addEventListener("click", function () { dState.editingPost = null; renderDashboard(); });
        }
        postForm.addEventListener("submit", function (e) {
          e.preventDefault();
          var f = postForm.elements;
          var out = document.getElementById("post-result");
          out.textContent = submitMode === "draft" ? "Saving draft…" : "Submitting for moderation review…";
          api("/api/posts/", {
            method: "POST",
            body: JSON.stringify({
              id: f.id.value || undefined,
              title: f.title.value,
              body: f.body.value,
              url: f.url.value,
              status: submitMode,
            }),
          }).then(function (x) {
            if (x.ok && x.j.post) {
              dState.editingPost = null;
              out.textContent = submitMode === "draft"
                ? "Draft saved ✓"
                : "Submitted for review ✓ It will go live on /community/ once approved by an admin.";
              loadDashboardData();
            } else {
              out.textContent = x.j.error || "Save failed.";
            }
          });
        });
      }

      dash.querySelectorAll("[data-edit-post]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = btn.getAttribute("data-edit-post");
          var found = dState.posts.filter(function (p) { return p.id === id; })[0];
          if (found) {
            dState.editingPost = found;
            renderDashboard();
            var f = document.getElementById("post-form");
            if (f) f.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        });
      });

      dash.querySelectorAll("[data-delete-post]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = btn.getAttribute("data-delete-post");
          api("/api/posts/?id=" + encodeURIComponent(id), { method: "DELETE" }).then(function (x) {
            if (x.ok) {
              if (dState.editingPost && dState.editingPost.id === id) dState.editingPost = null;
              loadDashboardData();
            }
          });
        });
      });

      var markAll = document.getElementById("mark-all-read");
      if (markAll) {
        markAll.addEventListener("click", function () {
          api("/api/notifications/", { method: "POST", body: JSON.stringify({ id: "all" }) }).then(function (x) {
            if (x.ok) {
              dState.notifications = x.j.notifications || [];
              dState.unreadCount = x.j.unreadCount || 0;
              dState.stats.unreadNotifications = dState.unreadCount;
              renderDashboard();
            }
          });
        });
      }

      dash.querySelectorAll("[data-read-notif]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = btn.getAttribute("data-read-notif");
          api("/api/notifications/", { method: "POST", body: JSON.stringify({ id: id }) }).then(function (x) {
            if (x.ok) {
              dState.notifications = x.j.notifications || [];
              dState.unreadCount = x.j.unreadCount || 0;
              dState.stats.unreadNotifications = dState.unreadCount;
              renderDashboard();
            }
          });
        });
      });

      var aSelect = document.getElementById("analytics-tool-select");
      if (aSelect) {
        aSelect.addEventListener("change", function () {
          dState.selectedAnalyticsSlug = aSelect.value;
          renderDashboard();
        });
      }

      var copyWinner = document.getElementById("copy-winner-badge");
      if (copyWinner) {
        copyWinner.addEventListener("click", function () {
          var ta = document.getElementById("winner-badge-snippet");
          if (!ta) return;
          var done = function () {
            copyWinner.textContent = "Copied ✓";
            setTimeout(function () { copyWinner.textContent = "Copy winner badge HTML"; }, 1600);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(ta.value).then(done).catch(function () {});
          } else {
            ta.select();
            try { document.execCommand("copy"); } catch (e) {}
            done();
          }
        });
      }

      dash.querySelectorAll("[data-upgrade-ref]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          dState.selectedBillingRef = btn.getAttribute("data-upgrade-ref") || "";
          dState.billingMessage = "";
          dState.section = "billing";
          history.replaceState(null, "", "#billing");
          renderDashboard();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      });

      dash.querySelectorAll("[data-badge-theme]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          dState.badgeTheme = btn.getAttribute("data-badge-theme") === "light" ? "light" : "dark";
          renderDashboard();
        });
      });

      dash.querySelectorAll("[data-copy-badge]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          copyToClipboard(btn.getAttribute("data-copy-badge") || "", btn, "Copy badge HTML");
        });
      });

      var bSelect = document.getElementById("billing-tool-select");
      if (bSelect) {
        bSelect.addEventListener("change", function () {
          dState.selectedBillingRef = bSelect.value;
          renderDashboard();
        });
      }

      dash.querySelectorAll("[data-join-featured-waitlist]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var ref = btn.getAttribute("data-join-featured-waitlist") || dState.selectedBillingRef || "";
          if (!ref) return;
          btn.disabled = true;
          dState.billingMessage = "Adding your tool to the Featured waiting list (no charge)…";
          api("/api/payments/?action=featured_waitlist", {
            method: "POST",
            body: JSON.stringify({ ref: ref }),
          }).then(function (x) {
            if (x.ok && x.j) {
              if (x.j.featuredSlots) dState.billing.featuredSlots = x.j.featuredSlots;
              dState.billingMessage = x.j.message || "Added to the Featured waiting list (no payment taken).";
            } else {
              dState.billingMessage = (x.j && x.j.error) || "Could not join waiting list.";
            }
            renderDashboard();
          }).catch(function () {
            btn.disabled = false;
            dState.billingMessage = "Payments API unreachable right now.";
            renderDashboard();
          });
        });
      });

      dash.querySelectorAll("[data-buy-plan]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var plan = btn.getAttribute("data-buy-plan");
          var ref = dState.selectedBillingRef || (dState.submissions[0] && dState.submissions[0].ref) || "";
          if (!ref) {
            dState.billingMessage = "Please select one of your tools first.";
            renderDashboard();
            return;
          }
          btn.disabled = true;
          dState.billingMessage = "Creating secure PayPal checkout session…";
          api("/api/payments/?action=create", {
            method: "POST",
            body: JSON.stringify({ plan: plan, ref: ref }),
          }).then(function (x) {
            if (x.ok && x.j && x.j.approveUrl) {
              location.href = x.j.approveUrl;
            } else {
              btn.disabled = false;
              if (x.j && x.j.featuredSlots) dState.billing.featuredSlots = x.j.featuredSlots;
              dState.billingMessage = (x.j && x.j.error) || "Could not start PayPal checkout.";
              renderDashboard();
            }
          }).catch(function () {
            btn.disabled = false;
            dState.billingMessage = "Payments API unreachable right now.";
            renderDashboard();
          });
        });
      });

      dash.querySelectorAll("[data-toggle-receipt]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = btn.getAttribute("data-toggle-receipt");
          dState.openReceiptId = dState.openReceiptId === id ? "" : id;
          renderDashboard();
        });
      });
    }

    function handlePaypalReturnIfPresent() {
      var sp;
      try { sp = new URLSearchParams(location.search); } catch (e) { return Promise.resolve(); }
      var ppStatus = (sp.get("paypal") || "").toLowerCase();
      var token = sp.get("token") || "";
      if (!ppStatus || !token) return Promise.resolve();
      // Clean query params immediately so refresh won't re-submit capture
      history.replaceState(null, "", location.pathname + "#billing");
      dState.section = "billing";
      if (ppStatus === "cancel") {
        dState.billingMessage = "Payment cancelled — no charges made and nothing changed on your listing.";
        return api("/api/payments/?action=cancel", { method: "POST", body: JSON.stringify({ orderId: token }) });
      }
      if (ppStatus === "return") {
        dState.billingMessage = "Verifying payment with PayPal on the server…";
        return api("/api/payments/?action=capture", { method: "POST", body: JSON.stringify({ orderId: token }) }).then(function (x) {
          if (x.ok && x.j && x.j.payment) {
            dState.billingMessage = "Payment verified ✓ " + x.j.payment.planLabel + " activated for " + x.j.payment.toolName + " (Receipt " + x.j.payment.receiptNo + ").";
          } else {
            dState.billingMessage = (x.j && x.j.error) || "Payment could not be verified. Nothing changed on your listing.";
          }
        });
      }
      return Promise.resolve();
    }

    function loadDashboardData() {
      return Promise.all([
        api("/api/my/"),
        api("/api/posts/"),
        api("/api/board/"),
        api("/api/notifications/"),
        api("/api/analytics/"),
        api("/api/payments/"),
      ]).then(function (res) {
        if (res[0].ok) {
          dState.submissions = res[0].j.submissions || [];
          dState.stats = res[0].j.stats || dState.stats;
        }
        if (res[1].ok) dState.posts = res[1].j.posts || [];
        if (res[2].ok) dState.board = res[2].j || dState.board;
        if (res[3].ok) {
          dState.notifications = res[3].j.notifications || [];
          dState.unreadCount = res[3].j.unreadCount || 0;
        }
        if (res[4].ok && res[4].j) {
          dState.analytics = res[4].j;
        }
        if (res[5].ok && res[5].j) {
          dState.billing = res[5].j;
        }
        renderDashboard();
      });
    }

    api("/api/auth/?action=me")
      .then(function (x) {
        if (x.j && x.j.storageConfigured === false) {
          renderLoggedOut(true);
          return;
        }
        if (!x.ok || !x.j.user) {
          renderLoggedOut(false);
          return;
        }
        dState.user = x.j.user;
        setStoredUsername(x.j.user.username);
        handlePaypalReturnIfPresent().finally(loadDashboardData);
      })
      .catch(function () {
        renderLoggedOut(true);
      });

    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (VALID_SECTIONS.indexOf(h) !== -1 && dState.user) {
        dState.section = h;
        renderDashboard();
      }
    });
  }

  /* ------------------------------------------------------------------
     3. Public Maker Profile (/u/:username)
     ------------------------------------------------------------------ */
  var prof = document.getElementById("maker-profile");
  if (prof) {
    var username = (location.pathname.match(/\/u\/([a-z0-9_]+)/i) || [])[1] || new URLSearchParams(location.search).get("username") || "";
    function loadProfile() {
      api("/api/profile/?username=" + encodeURIComponent(username))
        .then(function (x) {
          if (!x.ok) {
            prof.innerHTML = '<p class="form-note">' + esc(x.j.error || "Profile not found.") + "</p>";
            return;
          }
          var p = x.j.profile;
          var fCount = Number(x.j.followerCount || 0);
          var gCount = Number(x.j.followingCount || 0);
          var isFollowing = Boolean(x.j.viewerFollowing);
          var isSelf = Boolean(x.j.viewerIsSelf);
          var followHtml = isSelf
            ? '<span class="comm-tag" style="margin-left:auto">Your profile</span>'
            : '<button type="button" id="follow-maker-btn" class="follow-btn' + (isFollowing ? " is-following" : "") + '" aria-pressed="' + (isFollowing ? "true" : "false") + '" style="margin-left:auto">' + (isFollowing ? "Following &#10003;" : "+ Follow") + "</button>";
          prof.innerHTML =
            '<div class="dash-card" style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap">' +
              '<div class="dash-avatar" style="width:60px;height:60px;font-size:1.3rem">' + esc(initials(p.name, p.username)) + "</div>" +
              '<div style="flex:1;min-width:200px"><h1 style="margin:0">' + esc(p.name) + renderBadgeChips(p.badges, p.isFounder) + '</h1><p class="form-note" style="margin:0.15rem 0 0">@' + esc(p.username) + " &middot; Maker since " + esc((p.createdAt || "").slice(0, 10)) + ' &middot; <strong id="maker-follower-count">' + fCount + "</strong> " + (fCount === 1 ? "follower" : "followers") + " &middot; " + gCount + " following</p>" +
              (p.bio ? '<p style="margin:0.5rem 0 0">' + esc(p.bio) + "</p>" : "") +
              '<p class="form-note" style="margin:0.4rem 0 0">' +
                (p.website ? '<a href="' + esc(p.website) + '" rel="noopener" target="_blank">' + esc(p.website) + "</a> " : "") +
                ((p.socials || {}).x ? "&middot; X: " + esc(p.socials.x) + " " : "") +
                ((p.socials || {}).github ? "&middot; GitHub: " + esc(p.socials.github) : "") +
              "</p></div>" +
              followHtml +
            "</div>" +
            '<p id="follow-status" class="form-note" role="status" style="margin:0.35rem 0 0.5rem"></p>' +
            renderBadgeShowcase(p.badges, p.isFounder) +
            "<h2>Launched products</h2>" +
            (x.j.products.length
              ? '<div class="grid">' + x.j.products.map(function (s) {
                  var isHouse = Boolean(s.isHouse);
                  var rawLogo = String(s.logo || "");
                  var imgSrc = rawLogo === "/assets/img/logos/seoforge.png" ? "/assets/img/logos/seoforge.png?v=2" : rawLogo;
                  var href = s.listingUrl || ("/p/" + encodeURIComponent(s.slug) + "/");
                  var isExt = /^https?:\/\//i.test(href);
                  var attrs = isExt ? ' target="_blank" rel="noopener"' : "";
                  var meta = isHouse
                    ? esc(s.category || "Product") + " &middot; " + esc(s.pricing || "From Syeds Enterprises") + " &middot; From Syeds Enterprises"
                    : esc(s.status) + (s.launchDate ? " &middot; Launch " + esc(s.launchDate) : "");
                  return '<article class="card">' +
                    '<div style="display:flex;align-items:center;gap:0.75rem;margin-bottom:0.55rem">' +
                      (imgSrc ? '<img src="' + esc(imgSrc) + '" alt="' + esc(s.name) + ' logo" width="48" height="48" loading="lazy" style="width:48px;height:48px;object-fit:contain;border-radius:11px;border:1px solid var(--line);background:var(--surface-2);flex-shrink:0" />' : "") +
                      '<h3 style="margin:0"><a href="' + esc(href) + '"' + attrs + ">" + esc(s.name) + "</a></h3>" +
                    "</div>" +
                    "<p>" + esc(s.tagline) + "</p>" +
                    '<p class="form-note">' + meta + "</p>" +
                  "</article>";
                }).join("") + "</div>"
              : '<p class="form-note">No launches yet.</p>') +
            '<h2 style="margin-top:2.2rem">Community Posts</h2>' +
            ((x.j.posts || []).length
              ? '<div style="display:flex;flex-direction:column;gap:0.9rem">' + (x.j.posts || []).map(function (cp) {
                  var L = window.LookForItCode;
                  return '<article class="comm-post-card">' +
                    '<div class="comm-post-head">' +
                      '<div class="comm-author"><span class="comm-avatar" aria-hidden="true">' + esc(initials(p.name, p.username)) + "</span>" +
                      '<span><span class="comm-author-name">' + esc(p.name) + renderBadgeChips(cp.authorBadges || p.badges, cp.authorIsFounder || p.isFounder, { compact: true }) + '</span><span class="comm-author-meta">@' + esc(p.username) + " &middot; " + esc((cp.approvedAt || cp.createdAt || "").slice(0, 10)) + "</span></span></div>" +
                      '<span class="comm-tag">Community</span>' +
                    "</div>" +
                    '<h3 class="comm-post-title"><a href="/community/#post-' + esc(cp.id) + '">' + esc(cp.title) + "</a></h3>" +
                    '<div class="comm-body">' + (L ? L.renderBody(cp.body) : esc(cp.body)) + "</div>" +
                    '<div class="comm-post-actions"><span class="form-note" style="margin:0">&#9650; ' + (cp.upvotes || 0) + " &middot; &#128172; " + (cp.commentCount || 0) + '</span><a class="feed-link" style="margin-left:auto" href="/community/#post-' + esc(cp.id) + '">View &amp; discuss &rarr;</a></div>' +
                  "</article>";
                }).join("") + "</div>"
              : '<p class="form-note">No approved community posts yet.</p>');

          var fBtn = document.getElementById("follow-maker-btn");
          if (fBtn) {
            fBtn.addEventListener("click", function () {
              var st = document.getElementById("follow-status");
              fBtn.disabled = true;
              api("/api/follow/", {
                method: "POST",
                body: JSON.stringify({ targetUsername: p.username }),
              }).then(function (y) {
                fBtn.disabled = false;
                if (y.ok) {
                  if (st) st.textContent = y.j.following ? "Following @" + p.username + " — you'll get in-app alerts when they launch a new tool." : "Unfollowed @" + p.username + ".";
                  loadProfile();
                } else {
                  if (st) st.textContent = (y.j && y.j.error) || "Sign in to follow makers.";
                }
              }).catch(function () {
                fBtn.disabled = false;
                if (st) st.textContent = "Follow API unavailable right now.";
              });
            });
          }
        })
        .catch(function () { prof.innerHTML = '<p class="form-note">Profiles API unavailable on this host yet.</p>'; });
    }
    loadProfile();
  }

  /* ------------------------------------------------------------------
     4. Product Page (/p/:slug)
     ------------------------------------------------------------------ */
  var prod = document.getElementById("product-page");
  if (prod) {
    var slug = (location.pathname.match(/\/p\/([a-z0-9-]+)/i) || [])[1] || new URLSearchParams(location.search).get("slug") || "";
    function loadProduct() {
      Promise.all([
        api("/api/product/?slug=" + encodeURIComponent(slug)),
        api("/api/qa/?slug=" + encodeURIComponent(slug)),
      ])
        .then(function (both) {
          var x = both[0];
          var qaRes = both[1];
          if (!x.ok) {
            prod.innerHTML = '<p class="form-note">' + esc(x.j.error || "Product not found.") + ' Browse the <a href="/tools/">catalog</a>.</p>';
            return;
          }
          var s = x.j.product;
          var L = window.LookForItCode;
          var qaData = (qaRes && qaRes.ok && qaRes.j) ? qaRes.j : { isMaker: false, questions: [] };
          var qaList = qaData.questions || [];
          var isUp = Boolean(x.j.viewerUpvoted);
          var upBadges =
            (s.featured || s.sponsored ? ' <span class="pill-featured">Sponsored</span>' : "") +
            (s.verified ? ' <span class="pill-verified">&#10003; Verified</span>' : "");
          var isUpcoming = s.launchDate && s.launchDate > new Date().toISOString().slice(0, 10);

          var qaHtml =
            '<section id="ask-maker" style="margin-top:2.2rem">' +
              '<div class="rail-card-head" style="margin-bottom:0.65rem">' +
                '<h2 style="margin:0">Ask the Maker</h2>' +
                '<span class="comm-tag">Moderated &middot; Text &amp; code only</span>' +
              "</div>" +
              '<p class="form-note" style="margin:0 0 0.9rem">Questions and maker answers follow the same strict moderation rules as community posts — no images or videos, reviewed by an admin before going public.</p>' +
              (qaList.length
                ? '<div style="display:flex;flex-direction:column;gap:0.85rem;margin-bottom:1.1rem">' + qaList.map(function (q) {
                    var qPill = q.status === "pending"
                      ? '<span class="dash-status-pill is-warn">Pending moderation</span>'
                      : q.status === "rejected"
                        ? '<span class="dash-status-pill is-err">Not approved</span>'
                        : "";
                    var aBlock = "";
                    if (q.answer && (q.answerStatus === "approved" || qaData.isMaker)) {
                      var aPill = q.answerStatus === "pending"
                        ? '<span class="dash-status-pill is-warn">Answer pending review</span>'
                        : q.answerStatus === "rejected"
                          ? '<span class="dash-status-pill is-err">Answer rejected</span>'
                          : '<span class="dash-status-pill is-ok">Maker answer</span>';
                      aBlock =
                        '<div class="qa-answer">' +
                          '<div class="rail-card-head" style="margin:0 0 0.35rem">' +
                            '<span class="form-note" style="margin:0"><strong>@' + esc(q.answeredBy || s.username) + "</strong>" + renderBadgeChips(q.answeredByBadges, q.answeredByIsFounder, { compact: true }) + " &middot; " + esc((q.answeredAt || "").slice(0, 10)) + "</span>" +
                            aPill +
                          "</div>" +
                          '<div class="comm-body">' + (L ? L.renderBody(q.answer) : esc(q.answer)) + "</div>" +
                          (qaData.isMaker && q.answerStatus === "rejected" && q.answerModerationNote ? '<p class="form-note" style="margin:0.35rem 0 0"><strong>Moderator note:</strong> ' + esc(q.answerModerationNote) + "</p>" : "") +
                        "</div>";
                    }
                    var answerForm = (qaData.isMaker && q.status === "approved" && (!q.answer || q.answerStatus === "rejected"))
                      ? '<form class="qa-answer-form" data-answer-q="' + esc(q.id) + '" style="margin-top:0.65rem">' +
                          '<input type="text" name="company_website_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;" aria-hidden="true" />' +
                          '<textarea name="answer" rows="3" maxlength="4000" required placeholder="Write your answer (text & code blocks allowed; moderated before going live)…"></textarea>' +
                          '<p style="margin:0.45rem 0 0"><button type="submit" class="button primary" style="padding:0.36rem 0.9rem;font-size:0.8rem">Submit answer for review</button></p>' +
                          '<p class="form-note" data-answer-status style="margin:0.35rem 0 0"></p>' +
                        "</form>"
                      : "";
                    return '<article class="qa-card">' +
                      '<div class="rail-card-head" style="margin:0 0 0.35rem">' +
                        '<span class="form-note" style="margin:0"><strong>' + esc(q.askedByName || q.askedBy) + "</strong>" + renderBadgeChips(q.askedByBadges, q.askedByIsFounder, { compact: true }) + " (@" + esc(q.askedBy) + ") &middot; " + esc((q.createdAt || "").slice(0, 10)) + "</span>" +
                        qPill +
                      "</div>" +
                      '<div class="comm-body">' + (L ? L.renderBody(q.question) : esc(q.question)) + "</div>" +
                      (q.status === "rejected" && q.moderationNote ? '<p class="form-note" style="margin:0.35rem 0 0"><strong>Moderator note:</strong> ' + esc(q.moderationNote) + "</p>" : "") +
                      aBlock +
                      answerForm +
                    "</article>";
                  }).join("") + "</div>"
                : '<p class="form-note">No approved questions yet. Ask the maker the first question below.</p>') +
              '<form id="qa-ask-form" class="tool-panel">' +
                '<div class="row">' +
                  '<label>Ask a question (sign-in required &middot; moderated before publishing)<textarea name="question" rows="3" maxlength="2000" required placeholder="e.g. How do you handle API rate limits on the free plan?"></textarea></label>' +
                  '<input type="text" name="company_website_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;" aria-hidden="true" />' +
                "</div>" +
                '<p style="display:flex;gap:0.65rem;align-items:center;flex-wrap:wrap"><button class="button primary" type="submit">Submit question for review</button><a class="form-note" href="/login/">Need an account? Sign in</a></p>' +
                '<p id="qa-ask-status" class="form-note" role="status" style="margin:0"></p>' +
              "</form>" +
            "</section>";

          var pIsHouse = Boolean(s.isHouse);
          var pRawLogo = String(s.logo || "");
          var pImgSrc = pRawLogo === "/assets/img/logos/seoforge.png" ? "/assets/img/logos/seoforge.png?v=2" : pRawLogo;
          var pHousePill = pIsHouse ? '<span class="comm-tag" style="margin-left:0.45rem;vertical-align:middle">From Syeds Enterprises</span>' : "";
          var pListingBtn = s.listingUrl && s.listingUrl !== "/p/" + slug + "/"
            ? ' <a class="button ghost" href="' + esc(s.listingUrl) + '"' + (/^https?:\/\//i.test(s.listingUrl) ? ' rel="noopener" target="_blank"' : "") + ">View listing &rarr;</a>"
            : "";
          var pMeta = pIsHouse
            ? esc(s.category) + " &middot; " + esc(s.pricing) + " &middot; From Syeds Enterprises" +
              (s.username ? ' &middot; Maker: <a href="/u/' + encodeURIComponent(s.username) + '/">@' + esc(s.username) + "</a>" + renderBadgeChips(s.makerBadges, s.makerIsFounder, { compact: true }) : "")
            : esc(s.category) + " &middot; " + esc(s.pricing) + (s.launchDate ? " &middot; Launch " + esc(s.launchDate) : "") + " &middot; " + esc(s.status) +
              (/whitelist|badge verified/i.test(s.status) ? " &middot; &#10003; Badge verified" : "") +
              (s.username ? ' &middot; Maker: <a href="/u/' + encodeURIComponent(s.username) + '/">@' + esc(s.username) + "</a>" + renderBadgeChips(s.makerBadges, s.makerIsFounder, { compact: true }) : "");
          prod.innerHTML =
            (pImgSrc ? '<p><img src="' + esc(pImgSrc) + '" alt="' + esc(s.name) + ' logo" width="72" height="72" style="width:72px;height:72px;object-fit:contain;border-radius:14px;border:1px solid var(--line);background:var(--surface-2)"></p>' : "") +
            "<h1>" + esc(s.name) + pHousePill + upBadges + '</h1><p class="lede">' + esc(s.tagline) + "</p><p>" + esc(s.description) + "</p>" +
            '<p class="form-note">' + pMeta + "</p>" +
            '<p style="display:flex;gap:0.6rem;flex-wrap:wrap;align-items:center"><a class="button primary" href="' + esc(s.url) + '" rel="noopener" target="_blank">Visit product &#8599;</a>' + pListingBtn + " " +
            '<button type="button" class="vote-btn' + (isUp ? " is-upvoted" : "") + '" id="upvote" aria-pressed="' + (isUp ? "true" : "false") + '">&#9650; ' + (isUp ? "Upvoted" : "Upvote") + " (" + x.j.upvotes + ")</button>" +
            (isUpcoming ? ' <button type="button" class="button ghost" id="p-notify-toggle">Notify me on launch</button>' : "") + "</p>" +
            (isUpcoming
              ? '<form id="p-notify-form" class="notify-inline-form" style="display:none;max-width:460px">' +
                  '<div style="display:flex;gap:0.45rem;flex-wrap:wrap">' +
                    '<input type="email" name="email" required placeholder="you@example.com" aria-label="Email for launch reminder" style="flex:1;min-width:180px;padding:0.36rem 0.7rem;font-size:0.84rem" />' +
                    '<input type="text" name="company_website_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;" aria-hidden="true" />' +
                    '<button type="submit" class="button primary" style="padding:0.36rem 0.9rem;font-size:0.8rem">Remind me once</button>' +
                  "</div>" +
                  '<label class="nl-consent"><input type="checkbox" name="consent" required /><span>One email on launch day for ' + esc(s.name) + ', nothing more. I consent under DPDP Act.</span></label>' +
                  '<p class="form-note" id="p-notify-status" style="margin:0"></p>' +
                "</form>"
              : "") +
            '<p id="upvote-result" class="form-note" role="status"></p>' +
            qaHtml +
            '<h2 style="margin-top:2.2rem">Comments</h2><div>' +
            (x.j.comments.length
              ? x.j.comments.map(function (c) {
                  return '<div class="search-result"><p><strong><a href="/u/' + encodeURIComponent(c.user) + '/" style="color:inherit;text-decoration:none">@' + esc(c.user) + "</a></strong>" + renderBadgeChips(c.authorBadges, c.authorIsFounder, { compact: true }) + " &middot; " + esc((c.at || "").slice(0, 10)) + "</p><p>" + esc(c.text) + "</p></div>";
                }).join("")
              : '<p class="form-note">No comments yet.</p>') +
            '</div><form id="comment-form" class="tool-panel"><div class="row"><label>Comment (sign-in required; moderated before publishing)<textarea name="text" rows="3" maxlength="1000"></textarea></label><input type="text" name="company_website_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;" aria-hidden="true" /></div><p><button class="button primary" type="submit">Post comment</button></p><p id="comment-status" class="form-note" role="status"></p></form>';

          var pnTog = document.getElementById("p-notify-toggle");
          var pnForm = document.getElementById("p-notify-form");
          if (pnTog && pnForm) {
            pnTog.addEventListener("click", function () {
              pnForm.style.display = pnForm.style.display === "none" ? "flex" : "none";
            });
            pnForm.addEventListener("submit", function (ev) {
              ev.preventDefault();
              var st = document.getElementById("p-notify-status");
              if (st) st.textContent = "Saving…";
              api("/api/newsletter/?action=notify", {
                method: "POST",
                body: JSON.stringify({
                  slug: slug,
                  toolName: s.name,
                  launchDate: s.launchDate,
                  email: pnForm.elements.email.value.trim(),
                  consent: Boolean(pnForm.elements.consent && pnForm.elements.consent.checked),
                  hp: pnForm.elements.company_website_hp ? pnForm.elements.company_website_hp.value : "",
                }),
              }).then(function (y) {
                if (st) st.textContent = (y.j && (y.j.message || y.j.error)) || (y.ok ? "Reminder saved!" : "Failed.");
                if (y.ok) pnForm.reset();
              });
            });
          }
          var qaAsk = document.getElementById("qa-ask-form");
          if (qaAsk) {
            qaAsk.addEventListener("submit", function (ev) {
              ev.preventDefault();
              var st = document.getElementById("qa-ask-status");
              if (st) st.textContent = "Submitting for moderation…";
              api("/api/qa/?action=ask", {
                method: "POST",
                body: JSON.stringify({
                  slug: slug,
                  question: qaAsk.elements.question.value,
                  hp: qaAsk.elements.company_website_hp ? qaAsk.elements.company_website_hp.value : "",
                }),
              }).then(function (y) {
                if (y.ok) {
                  qaAsk.reset();
                  if (st) st.textContent = y.j.message || "Question submitted for moderation ✓";
                  setTimeout(loadProduct, 600);
                } else if (st) {
                  st.textContent = (y.j && y.j.error) || "Sign in to ask a question.";
                }
              });
            });
          }
          prod.querySelectorAll("[data-answer-q]").forEach(function (af) {
            af.addEventListener("submit", function (ev) {
              ev.preventDefault();
              var st = af.querySelector("[data-answer-status]");
              if (st) st.textContent = "Submitting answer for moderation…";
              api("/api/qa/?action=answer", {
                method: "POST",
                body: JSON.stringify({
                  id: af.getAttribute("data-answer-q"),
                  answer: af.elements.answer.value,
                  hp: af.elements.company_website_hp ? af.elements.company_website_hp.value : "",
                }),
              }).then(function (y) {
                if (y.ok) {
                  if (st) st.textContent = y.j.message || "Answer submitted for review ✓";
                  setTimeout(loadProduct, 600);
                } else if (st) {
                  st.textContent = (y.j && y.j.error) || "Could not submit answer.";
                }
              });
            });
          });
          document.getElementById("upvote").addEventListener("click", function () {
            api("/api/product/?slug=" + encodeURIComponent(slug), { method: "POST", body: JSON.stringify({ action: "upvote" }) }).then(function (y) {
              var outEl = document.getElementById("upvote-result");
              if (y.ok) {
                if (outEl) outEl.textContent = y.j.upvoted ? "Upvote recorded ✓" : "Upvote removed.";
                loadProduct();
              } else if (outEl) {
                outEl.textContent = y.j.error || "Sign in to upvote.";
              }
            });
          });
          document.getElementById("comment-form").addEventListener("submit", function (e) {
            e.preventDefault();
            var cs = document.getElementById("comment-status");
            api("/api/product/?slug=" + encodeURIComponent(slug), {
              method: "POST",
              body: JSON.stringify({
                action: "comment",
                text: e.target.elements.text.value,
                hp: e.target.elements.company_website_hp ? e.target.elements.company_website_hp.value : "",
              }),
            }).then(function (y) {
              if (y.ok) {
                e.target.reset();
                if (cs) cs.textContent = (y.j && y.j.message) || "Comment submitted for moderation.";
                else loadProduct();
              } else {
                if (cs) cs.textContent = (y.j && y.j.error) || "Sign in to comment.";
                else alert((y.j && y.j.error) || "Sign in to comment.");
              }
            });
          });
        })
        .catch(function () { prod.innerHTML = '<p class="form-note">Product API unavailable on this host yet.</p>'; });
    }
    loadProduct();
  }

  /* ------------------------------------------------------------------
     5. Launch Board (/launches/)
     ------------------------------------------------------------------ */
  var board = document.getElementById("launch-board");
  if (board) {
    function loadLaunchBoard() {
      api("/api/board/")
        .then(function (x) {
          var j = x.j || {};
          function winnerCard(label, item, isWeek) {
            var cls = isWeek ? "winner-card is-week" : "winner-card";
            var pillCls = isWeek ? "winner-pill is-week" : "winner-pill";
            var badge = isWeek ? "badge-winner-week.svg" : "badge-winner-day.svg";
            if (!item) {
              return '<article class="' + cls + '"><span class="' + pillCls + '" style="align-self:flex-start">' + label + '</span><p class="form-note" style="margin:0.15rem 0 0">Voting open — no winner yet. Winners appear once real community votes are cast.</p></article>';
            }
            var href = item.isStatic ? item.url : "/p/" + encodeURIComponent(item.slug || "") + "/";
            return '<article class="' + cls + '">' +
              '<div class="rail-card-head" style="margin:0"><span class="' + pillCls + '">' + label + '</span><span class="feed-count">&#9650; ' + Number(item.upvotes || 0) + "</span></div>" +
              '<h3><a href="' + esc(href) + '">' + esc(item.name) + "</a></h3>" +
              '<p style="margin:0;font-size:0.88rem;color:var(--ink-2)">' + esc(item.tagline || "") + "</p>" +
              '<img class="winner-badge-preview" src="/assets/' + badge + '" alt="' + esc(label) + ' badge" width="248" height="52" loading="lazy" />' +
            "</article>";
          }
          function list(title, items) {
            return "<h2>" + title + "</h2>" +
              (items.length
                ? '<div class="grid">' + items.map(function (s) {
                    var href = s.isStatic ? s.url : "/p/" + encodeURIComponent(s.slug || "") + "/";
                    var voteHtml = s.isStatic
                      ? '<span class="feed-count">Scheduled</span>'
                      : '<button type="button" class="vote-btn' + (s.viewerUpvoted ? " is-upvoted" : "") + '" aria-pressed="' + (s.viewerUpvoted ? "true" : "false") + '" data-board-vote="' + esc(s.slug || "") + '">&#9650; ' + Number(s.upvotes || 0) + "</button>";
                    var uBadges =
                      (s.featured || s.sponsored ? ' <span class="pill-featured">Sponsored</span>' : "") +
                      (s.verified ? ' <span class="pill-verified">&#10003; Verified</span>' : "");
                    return '<article class="card">' +
                      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem">' +
                        '<h3><a href="' + esc(href) + '">' + esc(s.name) + "</a>" + uBadges + "</h3>" + voteHtml +
                      "</div>" +
                      "<p>" + esc(s.tagline) + '</p><p class="form-note">Launch ' + esc(s.launchDate) + " &middot; " + esc(s.status) + (s.username ? ' &middot; <a href="/u/' + encodeURIComponent(s.username) + '/">@' + esc(s.username) + "</a>" : "") + "</p></article>";
                  }).join("") + "</div>"
                : '<p class="form-note">Nothing here yet — real launches appear as makers submit. <a href="/submit/">Submit your tool</a>.</p>');
          }
          board.innerHTML =
            '<div class="winner-grid">' +
              winnerCard("Launch of the Day", j.winnerDay, false) +
              winnerCard("Launch of the Week", j.winnerWeek, true) +
            "</div>" +
            '<p id="board-vote-status" class="form-note" role="status" style="margin:0.75rem 0 0"></p>' +
            list("Today's launches", j.today || []) +
            list("This week's queue", j.thisWeek || []) +
            list("Upcoming dated queue", j.upcoming || []);
          board.querySelectorAll("[data-board-vote]").forEach(function (btn) {
            btn.addEventListener("click", function () {
              var vSlug = btn.getAttribute("data-board-vote");
              var stEl = document.getElementById("board-vote-status");
              api("/api/product/?slug=" + encodeURIComponent(vSlug), { method: "POST", body: JSON.stringify({ action: "upvote" }) }).then(function (y) {
                if (y.ok) {
                  if (stEl) stEl.textContent = y.j.upvoted ? "Vote recorded ✓" : "Vote removed.";
                  loadLaunchBoard();
                } else if (stEl) {
                  stEl.textContent = y.j.error || "Sign in to vote.";
                }
              });
            });
          });
        })
        .catch(function () { board.innerHTML = '<p class="form-note">Launch board API unavailable on this host yet. <a href="/submit/">Submit your tool</a>.</p>'; });
    }
    loadLaunchBoard();
  }
})();
