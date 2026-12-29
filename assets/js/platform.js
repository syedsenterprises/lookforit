(function () {
  "use strict";

  // Placeholder URL — replace once the exact Syeds Enterprises Trustpilot URL is confirmed.
  var TRUSTPILOT_URL = "https://www.trustpilot.com/review/syedsenterprises.org";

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
      api("/api/auth?action=signup", {
        method: "POST",
        body: JSON.stringify({
          username: f.username.value,
          name: f.name.value,
          email: f.email.value,
          password: f.password.value,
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
    login.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = login.elements;
      var out = document.getElementById("auth-result");
      var btn = login.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      out.innerHTML = '<p class="form-note">Signing in…</p>';
      api("/api/auth?action=login", {
        method: "POST",
        body: JSON.stringify({ id: f.id.value, password: f.password.value }),
      })
        .then(function (x) {
          if (btn) btn.disabled = false;
          if (x.ok && x.j.user) {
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
    queue: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    notifications: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    settings: '<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  };

  var dash = document.getElementById("dashboard");
  if (dash) {
    var dState = {
      user: null,
      submissions: [],
      stats: { totalTools: 0, inQueue: 0, totalPosts: 0, unreadNotifications: 0 },
      posts: [],
      board: { today: [], thisWeek: [], upcoming: [] },
      notifications: [],
      unreadCount: 0,
      section: (location.hash || "").replace(/^#/, "") || "dashboard",
    };

    var VALID_SECTIONS = ["dashboard", "tools", "posts", "queue", "notifications", "settings"];
    if (VALID_SECTIONS.indexOf(dState.section) === -1) dState.section = "dashboard";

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
                : "Track your submitted AI tools, launch queue dates, maker posts, notifications, and Syeds Enterprises profile.") +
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
        { id: "queue", label: "Launch Queue" },
        { id: "notifications", label: "Notifications", badge: dState.unreadCount || 0, highlight: dState.unreadCount > 0 },
        { id: "settings", label: "Settings" },
      ];

      var sidebarHtml =
        '<aside class="dash-sidebar" aria-label="Dashboard navigation">' +
          '<div class="dash-profile-card">' +
            '<div class="dash-avatar" aria-hidden="true">' + esc(initials(u.name, u.username)) + "</div>" +
            '<div class="dash-profile-meta">' +
              '<span class="dash-profile-name">' + esc(u.name) + "</span>" +
              '<span class="dash-profile-handle">@' + esc(u.username) + "</span>" +
              '<a class="dash-profile-link" href="/u/' + encodeURIComponent(u.username) + '">View public profile &rarr;</a>' +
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
            "<h3>Enjoying LookForIt?</h3>" +
            "<p>Share your honest experience with Syeds Enterprises on Trustpilot.</p>" +
            '<a class="dash-review-btn" href="' + esc(TRUSTPILOT_URL) + '" target="_blank" rel="noopener noreferrer" data-trustpilot-placeholder="true">Leave a Review &#8599;</a>' +
          "</div>" +
          '<button type="button" id="dash-logout" class="dash-signout">Sign out</button>' +
        "</aside>";

      var mainHtml = "";
      if (dState.section === "dashboard") mainHtml = renderOverviewPanel();
      else if (dState.section === "tools") mainHtml = renderToolsPanel();
      else if (dState.section === "posts") mainHtml = renderPostsPanel();
      else if (dState.section === "queue") mainHtml = renderQueuePanel();
      else if (dState.section === "notifications") mainHtml = renderNotificationsPanel();
      else if (dState.section === "settings") mainHtml = renderSettingsPanel();

      dash.innerHTML = '<div class="dash-shell">' + sidebarHtml + '<section class="dash-main">' + mainHtml + "</section></div>";
      bindDashboardEvents();
    }

    function toolRowCard(s) {
      return (
        '<article class="dash-card">' +
          '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:0.5rem">' +
            "<div>" +
              '<h3><a href="/p/' + encodeURIComponent(s.slug || s.ref.toLowerCase()) + '">' + esc(s.name) + "</a></h3>" +
              '<p style="margin:0;font-size:0.9rem;color:var(--ink-2)">' + esc(s.tagline) + "</p>" +
            "</div>" +
            '<span class="dash-status-pill ' + statusClass(s.status) + '">' + esc(s.status) + "</span>" +
          "</div>" +
          '<p class="form-note" style="margin:0.7rem 0 0.55rem">' +
            "Ref: <code>" + esc(s.ref) + "</code> &middot; " +
            "Est. launch: <strong>" + esc(s.launchDate || "TBD") + "</strong>" +
            (s.queuePosition ? " &middot; Queue #" + s.queuePosition : "") +
            " &middot; Plan: " + esc(s.pathLabel || s.path) +
          "</p>" +
          '<div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.84rem;font-weight:600">' +
            '<a href="/badge/">Get launch badge</a>' +
            '<a href="/queue/">Check queue</a>' +
            '<a href="mailto:founder@syedsenterprises.org?subject=' + encodeURIComponent("Upgrade " + s.ref + " — skip queue / featured") + '">Upgrade (+$29 skip / $49/mo Featured / $9/mo Verified)</a>' +
          "</div>" +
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
        '<div class="dash-stats-grid">' +
          '<div class="dash-stat"><strong>' + dState.stats.totalTools + "</strong><span>My Tools</span></div>" +
          '<div class="dash-stat"><strong>' + dState.stats.inQueue + "</strong><span>In Launch Queue</span></div>" +
          '<div class="dash-stat"><strong>' + dState.stats.totalPosts + "</strong><span>My Posts</span></div>" +
          '<div class="dash-stat"><strong>' + dState.unreadCount + "</strong><span>Unread Alerts</span></div>" +
        "</div>" +
        '<div class="dash-card">' +
          '<div class="rail-card-head"><h2>Recent submissions</h2><button type="button" class="feed-link" style="border:0;background:none;cursor:pointer;font-size:0.82rem" data-dash-nav="tools">View all &rarr;</button></div>' +
          (recentSubs.length
            ? '<div style="display:flex;flex-direction:column;gap:0.75rem;margin-top:0.5rem">' + recentSubs.map(toolRowCard).join("") + "</div>"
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
          '<div><p class="eyebrow">Submissions</p><h1>My Tools (' + dState.submissions.length + ")</h1></div>" +
          '<a class="button primary" href="/submit/">+ Submit new tool</a>' +
        "</div>" +
        (dState.submissions.length
          ? dState.submissions.map(toolRowCard).join("")
          : '<div class="dash-card"><h3>No tools submitted yet</h3><p class="form-note">Submit your product to join the Monday launch queue — $0 with the LookForIt badge, $19 without badge, +$29 to skip the queue, $49/mo Featured, or $9/mo Verified.</p><p><a class="button primary" href="/submit/">Submit your first tool &rarr;</a></p></div>')
      );
    }

    function renderPostsPanel() {
      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Updates</p><h1>My Posts (' + dState.posts.length + ")</h1></div>" +
        "</div>" +
        '<form id="post-form" class="dash-card">' +
          "<h3>Write a maker post or launch update</h3>" +
          '<div class="row">' +
            '<label>Title<input type="text" name="title" required maxlength="140" placeholder="e.g. Introducing v2.0 with faster exports" /></label>' +
            '<label>Content<textarea name="body" rows="4" required maxlength="4000" placeholder="Share what shipped, lessons learned, or a link to your update…"></textarea></label>' +
            '<label>External link (optional)<input type="url" name="url" placeholder="https://yourtool.com/blog/update" /></label>' +
            '<label>Status<select name="status"><option value="published">Published</option><option value="draft">Draft</option></select></label>' +
          "</div>" +
          '<p style="margin:0.9rem 0 0"><button class="button primary" type="submit">Save post</button></p>' +
          '<p id="post-result" class="form-note" role="status"></p>' +
        "</form>" +
        (dState.posts.length
          ? dState.posts.map(function (p) {
              return '<article class="dash-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap">' +
                  "<div><h3>" + esc(p.title) + '</h3><p class="form-note" style="margin:0">' + esc((p.updatedAt || p.createdAt || "").slice(0, 10)) + "</p></div>" +
                  '<span class="dash-status-pill ' + (p.status === "published" ? "is-ok" : "is-warn") + '">' + esc(p.status) + "</span>" +
                "</div>" +
                '<p style="margin:0.65rem 0;white-space:pre-wrap;font-size:0.92rem">' + esc(p.body) + "</p>" +
                '<div style="display:flex;gap:0.85rem;align-items:center;font-size:0.84rem">' +
                  (p.url ? '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">Open link &#8599;</a>' : "") +
                  '<button type="button" class="button ghost" style="padding:0.32rem 0.85rem;font-size:0.78rem" data-delete-post="' + esc(p.id) + '">Delete</button>' +
                "</div>" +
              "</article>";
            }).join("")
          : '<div class="dash-card"><p class="form-note" style="margin:0">No posts saved yet. Drafts and published updates are stored in Upstash Redis under your account.</p></div>')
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
        '<div class="dash-card"><p class="form-note" style="margin:0">Free badge launches run on Mondays. Add <strong>+$29</strong> fast-track to launch within 48 hours after approval and payment. Featured slots are <strong>$49/month</strong> (Sponsored) and Verified add-on is <strong>$9/month</strong>.</p></div>' +
        groups.map(function (g) {
          return '<div class="dash-card"><h3>' + g.title + "</h3>" +
            (g.items.length
              ? '<div style="display:flex;flex-direction:column;gap:0.65rem;margin-top:0.65rem">' + g.items.map(function (s) {
                  var href = s.isStatic ? s.url : "/p/" + encodeURIComponent(s.slug || "");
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

    function renderSettingsPanel() {
      var u = dState.user;
      var emailUpdates = !u.prefs || u.prefs.emailUpdates !== false;
      return (
        '<div class="dash-panel-head">' +
          '<div><p class="eyebrow">Account</p><h1>Settings</h1></div>' +
          '<a class="button ghost" href="/u/' + encodeURIComponent(u.username) + '">View public profile</a>' +
        "</div>" +
        '<form id="profile-form" class="dash-card">' +
          "<h3>Maker Profile</h3>" +
          '<div class="row">' +
            '<label>Display name<input type="text" name="name" maxlength="60" value="' + esc(u.name) + '" /></label>' +
            '<label>Bio<textarea name="bio" rows="3" maxlength="500">' + esc(u.bio || "") + "</textarea></label>" +
            '<label>Website<input type="url" name="website" placeholder="https://" value="' + esc(u.website || "") + '" /></label>' +
            '<label>X handle<input type="text" name="x" placeholder="@handle" value="' + esc((u.socials || {}).x || "") + '" /></label>' +
            '<label>GitHub<input type="text" name="github" placeholder="username" value="' + esc((u.socials || {}).github || "") + '" /></label>' +
            '<label style="display:flex;align-items:center;gap:0.5rem;font-weight:500"><input type="checkbox" name="emailUpdates"' + (emailUpdates ? " checked" : "") + " /> Receive launch queue email updates</label>" +
          "</div>" +
          '<p style="margin:0.9rem 0 0"><button class="button primary" type="submit">Save profile</button></p>' +
          '<p id="profile-result" class="form-note" role="status"></p>' +
        "</form>" +
        '<form id="password-form" class="dash-card">' +
          "<h3>Change Password</h3>" +
          '<p class="form-note" style="margin:0 0 0.7rem">Passwords are salted and scrypt-hashed server-side. Updating signs out other sessions.</p>' +
          '<div class="row">' +
            '<label>Current password<input type="password" name="currentPassword" required autocomplete="current-password" /></label>' +
            '<label>New password (min 8 chars)<input type="password" name="newPassword" required minlength="8" autocomplete="new-password" /></label>' +
          "</div>" +
          '<p style="margin:0.9rem 0 0"><button class="button primary" type="submit">Update password</button></p>' +
          '<p id="password-result" class="form-note" role="status"></p>' +
        "</form>" +
        '<form id="delete-account-form" class="dash-card dash-danger">' +
          "<h3>Delete Account</h3>" +
          '<p class="form-note" style="margin:0 0 0.7rem">Permanently removes your maker profile, sessions, and notifications. Enter your password to confirm.</p>' +
          '<div class="row">' +
            '<label>Confirm password<input type="password" name="password" required autocomplete="current-password" /></label>' +
          "</div>" +
          '<p style="margin:0.9rem 0 0"><button class="button ghost" style="border-color:#b91c1c;color:#b91c1c" type="submit">Delete my account</button></p>' +
          '<p id="delete-result" class="form-note" role="status"></p>' +
        "</form>"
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

      var lo = document.getElementById("dash-logout");
      if (lo) {
        lo.addEventListener("click", function () {
          api("/api/auth?action=logout", { method: "POST", body: "{}" }).finally(function () {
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
          api("/api/profile", {
            method: "POST",
            body: JSON.stringify({
              name: f.name.value,
              bio: f.bio.value,
              website: f.website.value,
              emailUpdates: f.emailUpdates.checked,
              socials: { x: f.x.value, github: f.github.value },
            }),
          }).then(function (x) {
            if (x.ok && x.j.user) {
              dState.user = x.j.user;
              out.textContent = "Profile saved ✓";
              setTimeout(renderDashboard, 350);
            } else {
              out.textContent = x.j.error || "Save failed.";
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
          api("/api/auth?action=change_password", {
            method: "POST",
            body: JSON.stringify({ currentPassword: f.currentPassword.value, newPassword: f.newPassword.value }),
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
          api("/api/auth?action=delete_account", {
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
        postForm.addEventListener("submit", function (e) {
          e.preventDefault();
          var f = postForm.elements;
          var out = document.getElementById("post-result");
          out.textContent = "Saving post…";
          api("/api/posts", {
            method: "POST",
            body: JSON.stringify({
              title: f.title.value,
              body: f.body.value,
              url: f.url.value,
              status: f.status.value,
            }),
          }).then(function (x) {
            if (x.ok && x.j.post) {
              out.textContent = "Post saved ✓";
              loadDashboardData();
            } else {
              out.textContent = x.j.error || "Save failed.";
            }
          });
        });
      }

      dash.querySelectorAll("[data-delete-post]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = btn.getAttribute("data-delete-post");
          api("/api/posts?id=" + encodeURIComponent(id), { method: "DELETE" }).then(function (x) {
            if (x.ok) loadDashboardData();
          });
        });
      });

      var markAll = document.getElementById("mark-all-read");
      if (markAll) {
        markAll.addEventListener("click", function () {
          api("/api/notifications", { method: "POST", body: JSON.stringify({ id: "all" }) }).then(function (x) {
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
          api("/api/notifications", { method: "POST", body: JSON.stringify({ id: id }) }).then(function (x) {
            if (x.ok) {
              dState.notifications = x.j.notifications || [];
              dState.unreadCount = x.j.unreadCount || 0;
              dState.stats.unreadNotifications = dState.unreadCount;
              renderDashboard();
            }
          });
        });
      });
    }

    function loadDashboardData() {
      return Promise.all([
        api("/api/my"),
        api("/api/posts"),
        api("/api/board"),
        api("/api/notifications"),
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
        renderDashboard();
      });
    }

    api("/api/auth?action=me")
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
        loadDashboardData();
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
    api("/api/profile?username=" + encodeURIComponent(username))
      .then(function (x) {
        if (!x.ok) {
          prof.innerHTML = '<p class="form-note">' + esc(x.j.error || "Profile not found.") + "</p>";
          return;
        }
        var p = x.j.profile;
        prof.innerHTML =
          '<div class="dash-card" style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap">' +
            '<div class="dash-avatar" style="width:60px;height:60px;font-size:1.3rem">' + esc(initials(p.name, p.username)) + "</div>" +
            '<div><h1 style="margin:0">' + esc(p.name) + '</h1><p class="form-note" style="margin:0.15rem 0 0">@' + esc(p.username) + " &middot; Maker since " + esc((p.createdAt || "").slice(0, 10)) + "</p>" +
            (p.bio ? '<p style="margin:0.5rem 0 0">' + esc(p.bio) + "</p>" : "") +
            '<p class="form-note" style="margin:0.4rem 0 0">' +
              (p.website ? '<a href="' + esc(p.website) + '" rel="noopener" target="_blank">' + esc(p.website) + "</a> " : "") +
              ((p.socials || {}).x ? "&middot; X: " + esc(p.socials.x) + " " : "") +
              ((p.socials || {}).github ? "&middot; GitHub: " + esc(p.socials.github) : "") +
            "</p></div>" +
          "</div>" +
          "<h2>Launched products</h2>" +
          (x.j.products.length
            ? '<div class="grid">' + x.j.products.map(function (s) {
                return '<article class="card"><h3><a href="/p/' + encodeURIComponent(s.slug) + '">' + esc(s.name) + "</a></h3><p>" + esc(s.tagline) + '</p><p class="form-note">' + esc(s.status) + " &middot; Launch " + esc(s.launchDate) + "</p></article>";
              }).join("") + "</div>"
            : '<p class="form-note">No launches yet.</p>');
      })
      .catch(function () { prof.innerHTML = '<p class="form-note">Profiles API unavailable on this host yet.</p>'; });
  }

  /* ------------------------------------------------------------------
     4. Product Page (/p/:slug)
     ------------------------------------------------------------------ */
  var prod = document.getElementById("product-page");
  if (prod) {
    var slug = (location.pathname.match(/\/p\/([a-z0-9-]+)/i) || [])[1] || new URLSearchParams(location.search).get("slug") || "";
    function loadProduct() {
      api("/api/product?slug=" + encodeURIComponent(slug))
        .then(function (x) {
          if (!x.ok) {
            prod.innerHTML = '<p class="form-note">' + esc(x.j.error || "Product not found.") + ' Browse the <a href="/tools/">catalog</a>.</p>';
            return;
          }
          var s = x.j.product;
          prod.innerHTML =
            (s.logo ? '<p><img src="' + esc(s.logo) + '" alt="' + esc(s.name) + ' logo" style="max-height:72px;border-radius:12px"></p>' : "") +
            "<h1>" + esc(s.name) + '</h1><p class="lede">' + esc(s.tagline) + "</p><p>" + esc(s.description) + "</p>" +
            '<p class="form-note">' + esc(s.category) + " &middot; " + esc(s.pricing) + " &middot; Launch " + esc(s.launchDate) + " &middot; " + esc(s.status) +
            (/whitelist|badge verified/i.test(s.status) ? " &middot; &#10003; Badge verified" : "") +
            (s.username ? ' &middot; Maker: <a href="/u/' + encodeURIComponent(s.username) + '">@' + esc(s.username) + "</a>" : "") + "</p>" +
            '<p><a class="button primary" href="' + esc(s.url) + '" rel="noopener" target="_blank">Visit product &#8599;</a> ' +
            '<button class="button ghost" id="upvote">&#9650; Upvote (' + x.j.upvotes + ')</button></p><p id="upvote-result" class="form-note"></p>' +
            "<h2>Comments</h2><div>" +
            (x.j.comments.length
              ? x.j.comments.map(function (c) {
                  return '<div class="search-result"><p><strong>@' + esc(c.user) + "</strong> &middot; " + esc((c.at || "").slice(0, 10)) + "</p><p>" + esc(c.text) + "</p></div>";
                }).join("")
              : '<p class="form-note">No comments yet.</p>') +
            '</div><form id="comment-form" class="tool-panel"><div class="row"><label>Comment (sign-in required)<textarea name="text" rows="3" maxlength="1000"></textarea></label></div><p><button class="button primary" type="submit">Post comment</button></p></form>';
          document.getElementById("upvote").addEventListener("click", function () {
            api("/api/product?slug=" + encodeURIComponent(slug), { method: "POST", body: JSON.stringify({ action: "upvote" }) }).then(function (y) {
              document.getElementById("upvote-result").textContent = y.ok ? (y.j.already ? "You already upvoted." : "Thanks for the upvote ✓") : (y.j.error || "Sign in to upvote.");
              if (y.ok && !y.j.already) loadProduct();
            });
          });
          document.getElementById("comment-form").addEventListener("submit", function (e) {
            e.preventDefault();
            api("/api/product?slug=" + encodeURIComponent(slug), { method: "POST", body: JSON.stringify({ action: "comment", text: e.target.elements.text.value }) }).then(function (y) {
              if (y.ok) loadProduct();
              else alert(y.j.error || "Sign in to comment.");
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
    api("/api/board")
      .then(function (x) {
        function list(title, items) {
          return "<h2>" + title + "</h2>" +
            (items.length
              ? '<div class="grid">' + items.map(function (s) {
                  var href = s.isStatic ? s.url : "/p/" + encodeURIComponent(s.slug || "");
                  return '<article class="card"><h3><a href="' + esc(href) + '">' + esc(s.name) + "</a></h3><p>" + esc(s.tagline) + '</p><p class="form-note">Launch ' + esc(s.launchDate) + " &middot; " + esc(s.status) + (s.username ? ' &middot; <a href="/u/' + encodeURIComponent(s.username) + '">@' + esc(s.username) + "</a>" : "") + "</p></article>";
                }).join("") + "</div>"
              : '<p class="form-note">Nothing here yet — real launches appear as makers submit. <a href="/submit/">Submit your tool</a>.</p>');
        }
        board.innerHTML = list("Today's launches", x.j.today || []) + list("This week's queue", x.j.thisWeek || []) + list("Upcoming dated queue", x.j.upcoming || []);
      })
      .catch(function () { board.innerHTML = '<p class="form-note">Launch board API unavailable on this host yet. <a href="/submit/">Submit your tool</a>.</p>'; });
  }
})();
