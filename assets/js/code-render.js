/* ==========================================================================
   LookForIt.xyz — Safe Text + Code Renderer with Syntax Highlighting & Copy
   Strictly escapes all HTML first. Zero external dependencies. Text+code only.
   ========================================================================== */
(function () {
  "use strict";

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var LANG_KW = {
    js: /\b(const|let|var|function|return|if|else|for|while|switch|case|break|continue|async|await|try|catch|finally|throw|new|class|extends|import|export|from|default|true|false|null|undefined|typeof|instanceof|in|of)\b/g,
    py: /\b(def|class|return|if|elif|else|for|while|try|except|finally|raise|import|from|as|with|lambda|yield|pass|break|continue|True|False|None|and|or|not|in|is|async|await)\b/g,
    sh: /\b(if|then|else|elif|fi|for|do|done|while|case|esac|function|export|local|return|exit|echo|cd|ls|git|npm|npx|node|python3?|curl|cat|grep|rg)\b/g,
    sql: /\b(SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|JOIN|LEFT|RIGHT|INNER|ON|GROUP|BY|ORDER|LIMIT|AND|OR|NOT|NULL|AS|DISTINCT|COUNT)\b/gi,
  };

  function normLang(raw) {
    var l = String(raw || "").toLowerCase().trim();
    if (l === "javascript" || l === "ts" || l === "typescript" || l === "mjs" || l === "jsx" || l === "tsx") return { label: l.toUpperCase(), kind: "js" };
    if (l === "js") return { label: "JS", kind: "js" };
    if (l === "python" || l === "py") return { label: "PYTHON", kind: "py" };
    if (l === "bash" || l === "sh" || l === "shell" || l === "zsh") return { label: "SHELL", kind: "sh" };
    if (l === "json") return { label: "JSON", kind: "json" };
    if (l === "html" || l === "xml" || l === "svg") return { label: l.toUpperCase(), kind: "html" };
    if (l === "css" || l === "scss") return { label: l.toUpperCase(), kind: "css" };
    if (l === "sql") return { label: "SQL", kind: "sql" };
    return { label: l ? l.toUpperCase().slice(0, 12) : "CODE", kind: "js" };
  }

  // Single-pass tokenizer on raw code -> emits safe escaped spans (never corrupts tags!)
  function highlightCode(rawCode, kind) {
    var s = String(rawCode || "");
    if (kind === "json") {
      return esc(s).replace(/(&quot;(?:\\.|[^&]|&(?!quot;))*&quot;)(\s*:)?|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?)\b/g, function (m, str, colon, kw, num) {
        if (str && colon) return '<span class="tok-prop">' + str + "</span>" + colon;
        if (str) return '<span class="tok-str">' + str + "</span>";
        if (kw) return '<span class="tok-kw">' + kw + "</span>";
        if (num) return '<span class="tok-num">' + num + "</span>";
        return m;
      });
    }
    if (kind === "html") {
      return esc(s).replace(/(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?[a-zA-Z0-9-]+)|([a-zA-Z-:]+=)(&quot;[^&]*&quot;|&#39;[^&]*&#39;)|(\/?&gt;)/g, function (m, cmt, tag, attr, val, close) {
        if (cmt) return '<span class="tok-cmt">' + cmt + "</span>";
        if (tag) return '<span class="tok-kw">' + tag + "</span>";
        if (attr) return '<span class="tok-prop">' + attr + '</span><span class="tok-str">' + val + "</span>";
        if (close) return '<span class="tok-kw">' + close + "</span>";
        return m;
      });
    }
    if (kind === "css") {
      return esc(s).replace(/(\/\*[\s\S]*?\*\/)|([a-z-]+(?=\s*:))|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|ms|s)\b)/g, function (m, cmt, prop, val) {
        if (cmt) return '<span class="tok-cmt">' + cmt + "</span>";
        if (prop) return '<span class="tok-prop">' + prop + "</span>";
        if (val) return '<span class="tok-num">' + val + "</span>";
        return m;
      });
    }

    // Generic JS / Python / Shell / SQL tokenizer
    var tokenRe = kind === "py" || kind === "sh"
      ? /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)/g
      : kind === "sql"
        ? /(--[^\n]*)|('(?:''|[^'])*')|(\b\d+(?:\.\d+)?\b)/g
        : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)/g;

    var kwRe = LANG_KW[kind] || LANG_KW.js;
    var out = "";
    var last = 0;
    var match;
    while ((match = tokenRe.exec(s)) !== null) {
      if (match.index > last) {
        var plain = esc(s.slice(last, match.index));
        out += plain.replace(kwRe, '<span class="tok-kw">$1</span>');
      }
      if (match[1]) out += '<span class="tok-cmt">' + esc(match[1]) + "</span>";
      else if (match[2]) out += '<span class="tok-str">' + esc(match[2]) + "</span>";
      else if (match[3]) out += '<span class="tok-num">' + esc(match[3]) + "</span>";
      last = match.index + match[0].length;
    }
    if (last < s.length) {
      out += esc(s.slice(last)).replace(kwRe, '<span class="tok-kw">$1</span>');
    }
    return out;
  }

  function renderInline(text) {
    // Extract inline `code` segments first so formatting never touches code content
    var parts = String(text || "").split(/(`[^`\n]+`)/g);
    return parts.map(function (part) {
      if (part.length >= 2 && part[0] === "`" && part[part.length - 1] === "`") {
        return '<code class="comm-inline-code">' + esc(part.slice(1, -1)) + "</code>";
      }
      var safe = esc(part);
      safe = safe.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      safe = safe.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer nofollow">$1</a>');
      return safe;
    }).join("");
  }

  function renderProse(text) {
    var trimmed = String(text || "").trim();
    if (!trimmed) return "";
    return trimmed.split(/\n{2,}/).map(function (para) {
      return "<p>" + renderInline(para).replace(/\n/g, "<br>") + "</p>";
    }).join("");
  }

  function renderBody(raw) {
    var s = String(raw || "").replace(/\r\n/g, "\n");
    var fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    var html = "";
    var last = 0;
    var m;
    while ((m = fenceRe.exec(s)) !== null) {
      if (m.index > last) html += renderProse(s.slice(last, m.index));
      var meta = normLang(m[1]);
      var codeRaw = m[2].replace(/\n$/, "");
      html +=
        '<div class="comm-code-block">' +
          '<div class="comm-code-head">' +
            '<span class="comm-code-lang">' + esc(meta.label) + "</span>" +
            '<button type="button" class="comm-copy-btn" aria-label="Copy code">Copy</button>' +
          "</div>" +
          '<pre><code class="lang-' + esc(meta.kind) + '">' + highlightCode(codeRaw, meta.kind) + "</code></pre>" +
        "</div>";
      last = m.index + m[0].length;
    }
    if (last < s.length) html += renderProse(s.slice(last));
    return html || "";
  }

  // Event delegation so Copy buttons work everywhere (community feed, dashboard, admin, profile)
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest(".comm-copy-btn");
    if (!btn) return;
    var block = btn.closest(".comm-code-block");
    var code = block && block.querySelector("pre code");
    if (!code) return;
    var text = code.textContent || "";
    function done() {
      var orig = btn.textContent;
      btn.textContent = "Copied \u2713";
      btn.classList.add("is-copied");
      setTimeout(function () {
        btn.textContent = orig;
        btn.classList.remove("is-copied");
      }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (err) {}
      ta.remove();
      done();
    }
  });

  window.LookForItCode = { esc: esc, renderBody: renderBody };
})();
