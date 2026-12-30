(function () {
  "use strict";

  var feedEl = document.getElementById("community-feed");
  if (!feedEl) return;

  var L = window.LookForItCode || { esc: function (s) { return String(s || ""); }, renderBody: function (s) { return String(s || ""); } };
  var esc = L.esc;

  function initials(name, username) {
    var src = String(name || username || "M").trim();
    var parts = src.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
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

  var state = {
    sort: "latest",
    q: "",
    posts: [],
    openComments: {},
    commentsByPost: {},
    viewer: null,
  };

  function renderBadgeChips(badges, isFounder) {
    if (window.LookForItBadges && window.LookForItBadges.renderChips) {
      return window.LookForItBadges.renderChips(badges, isFounder, { compact: true });
    }
    return isFounder ? ' <span class="badge-founder" title="LookForIt.xyz platform founder">Founder</span>' : "";
  }

  function formatDate(iso) {
    if (!iso) return "";
    return String(iso).slice(0, 10);
  }

  function renderCommentsHtml(postId) {
    var list = state.commentsByPost[postId] || [];
    var items = list.length
      ? list.map(function (c) {
          return (
            '<div class="comm-comment-item">' +
              '<div class="comm-comment-meta"><strong><a href="/u/' + encodeURIComponent(c.user) + '/" style="color:inherit;text-decoration:none">' + esc(c.authorName || c.user) + "</a></strong>" + renderBadgeChips(c.authorBadges, c.authorIsFounder) + " &middot; @" + esc(c.user) + " &middot; " + esc(formatDate(c.at)) + "</div>" +
              '<div class="comm-body">' + L.renderBody(c.text) + "</div>" +
            "</div>"
          );
        }).join("")
      : '<p class="form-note" style="margin:0">No comments yet. Share feedback or a snippet below.</p>';

    var form = state.viewer
      ? '<form class="comm-comment-form" data-comment-form="' + esc(postId) + '" style="display:flex;flex-direction:column;gap:0.5rem">' +
          '<textarea name="text" rows="3" maxlength="2000" required placeholder="Add a text or ```code``` comment (no images/videos)…"></textarea>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap">' +
            '<span class="form-note" style="margin:0;font-size:0.76rem">Signed in as @' + esc(state.viewer) + "</span>" +
            '<button type="submit" class="button primary" style="padding:0.4rem 1rem;font-size:0.82rem">Post comment</button>' +
          "</div>" +
          '<p class="form-note comm-comment-status" role="status" style="margin:0"></p>' +
        "</form>"
      : '<p class="form-note" style="margin:0"><a href="/login/">Sign in</a> to upvote or comment on community posts.</p>';

    return '<div class="comm-comments-wrap">' + items + form + "</div>";
  }

  function renderPostCard(p) {
    var date = formatDate(p.approvedAt || p.createdAt);
    var isOpen = Boolean(state.openComments[p.id]);
    return (
      '<article class="comm-post-card" id="post-' + esc(p.id) + '">' +
        '<div class="comm-post-head">' +
          '<a class="comm-author" href="/u/' + encodeURIComponent(p.username) + '/">' +
            '<span class="comm-avatar" aria-hidden="true">' + esc(initials(p.authorName, p.username)) + "</span>" +
            "<span>" +
              '<span class="comm-author-name">' + esc(p.authorName || p.username) + renderBadgeChips(p.authorBadges, p.authorIsFounder) + "</span>" +
              '<span class="comm-author-meta">@' + esc(p.username) + " &middot; " + esc(date) + "</span>" +
            "</span>" +
          "</a>" +
          '<span class="comm-tag">Community</span>' +
        "</div>" +
        '<h2 class="comm-post-title">' + esc(p.title) + "</h2>" +
        '<div class="comm-body">' + L.renderBody(p.body) + "</div>" +
        (p.url ? '<p style="margin:0;font-size:0.84rem"><a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer nofollow">Reference link &#8599;</a></p>' : "") +
        '<div class="comm-post-actions">' +
          '<button type="button" class="comm-act-btn' + (p.viewerUpvoted ? " is-upvoted" : "") + '" data-upvote-post="' + esc(p.id) + '" aria-pressed="' + (p.viewerUpvoted ? "true" : "false") + '">' +
            "&#9650; Upvote <span class=\"lfi-mono\">" + (p.upvotes || 0) + "</span>" +
          "</button>" +
          '<button type="button" class="comm-act-btn" data-toggle-comments="' + esc(p.id) + '" aria-expanded="' + (isOpen ? "true" : "false") + '">' +
            "&#128172; <span class=\"lfi-mono\">" + (p.commentCount || 0) + "</span> " + ((p.commentCount || 0) === 1 ? "comment" : "comments") +
          "</button>" +
          '<span class="form-note comm-action-msg" data-msg-post="' + esc(p.id) + '" role="status" style="margin:0"></span>' +
        "</div>" +
        (isOpen ? renderCommentsHtml(p.id) : "") +
      "</article>"
    );
  }

  function render() {
    if (!state.posts.length) {
      feedEl.innerHTML =
        '<div class="dash-card" style="text-align:center;padding:2rem 1.25rem">' +
          "<h3>No approved community posts yet</h3>" +
          '<p class="form-note" style="max-width:30rem;margin:0.4rem auto 1rem">Posts appear here after manual review by Syeds Enterprises. Be the first to share a practical text note or code snippet.</p>' +
          '<a class="button primary" href="/dashboard/#posts">Write a post &rarr;</a>' +
        "</div>";
      return;
    }
    feedEl.innerHTML = state.posts.map(renderPostCard).join("");
    bindCardEvents();
  }

  function bindCardEvents() {
    feedEl.querySelectorAll("[data-upvote-post]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-upvote-post");
        var msg = feedEl.querySelector('[data-msg-post="' + id + '"]');
        api("/api/community/", { method: "POST", body: JSON.stringify({ action: "upvote", id: id }) }).then(function (r) {
          if (r.status === 401) {
            if (msg) msg.innerHTML = '<a href="/login/">Sign in</a> to upvote.';
            return;
          }
          if (!r.ok) {
            if (msg) msg.textContent = r.j.error || "Could not upvote.";
            return;
          }
          state.posts = state.posts.map(function (p) {
            return p.id === id ? Object.assign({}, p, { upvotes: r.j.upvotes, viewerUpvoted: r.j.upvoted }) : p;
          });
          render();
        });
      });
    });

    feedEl.querySelectorAll("[data-toggle-comments]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-toggle-comments");
        if (state.openComments[id]) {
          delete state.openComments[id];
          render();
          return;
        }
        state.openComments[id] = true;
        api("/api/community/?id=" + encodeURIComponent(id)).then(function (r) {
          if (r.ok && r.j.comments) state.commentsByPost[id] = r.j.comments;
          render();
        });
      });
    });

    feedEl.querySelectorAll("[data-comment-form]").forEach(function (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var id = form.getAttribute("data-comment-form");
        var text = form.elements.text.value.trim();
        var status = form.querySelector(".comm-comment-status");
        if (!text) return;
        status.textContent = "Posting…";
        api("/api/community/", { method: "POST", body: JSON.stringify({ action: "comment", id: id, text: text }) }).then(function (r) {
          if (!r.ok) {
            status.textContent = r.j.error || "Failed to post comment.";
            return;
          }
          state.commentsByPost[id] = r.j.comments || [];
          state.posts = state.posts.map(function (p) {
            return p.id === id ? Object.assign({}, p, { commentCount: r.j.commentCount }) : p;
          });
          render();
        });
      });
    });
  }

  function load() {
    var params = "?sort=" + encodeURIComponent(state.sort) + (state.q ? "&q=" + encodeURIComponent(state.q) : "");
    api("/api/community/" + params)
      .then(function (r) {
        if (!r.ok || r.j.configured === false) {
          feedEl.innerHTML = '<div class="dash-card"><p class="form-note" style="margin:0">Community database is not configured on this host yet.</p></div>';
          return;
        }
        state.posts = r.j.posts || [];
        state.viewer = r.j.viewer || null;
        render();
        // Auto-expand hash-targeted post comments if linked from notification or profile
        var hm = (location.hash || "").match(/^#post-(p_[a-z0-9]+)$/i);
        if (hm && !state.openComments[hm[1]]) {
          var targetId = hm[1];
          state.openComments[targetId] = true;
          api("/api/community/?id=" + encodeURIComponent(targetId)).then(function (cr) {
            if (cr.ok && cr.j.comments) state.commentsByPost[targetId] = cr.j.comments;
            render();
            var el = document.getElementById("post-" + targetId);
            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        }
      })
      .catch(function () {
        feedEl.innerHTML = '<div class="dash-card"><p class="form-note" style="margin:0">Could not load community feed right now.</p></div>';
      });
  }

  document.querySelectorAll("[data-comm-sort]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.sort = btn.getAttribute("data-comm-sort");
      document.querySelectorAll("[data-comm-sort]").forEach(function (b) {
        b.setAttribute("aria-pressed", b === btn ? "true" : "false");
      });
      load();
    });
  });

  var searchEl = document.getElementById("comm-search");
  var timer = null;
  if (searchEl) {
    searchEl.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        state.q = searchEl.value.trim();
        load();
      }, 220);
    });
  }

  load();
})();
