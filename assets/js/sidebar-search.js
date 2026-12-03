/* Sidebar live search for the five Editorial-template article pages.
   Fetches /search-index.json (the same index search.html uses) and
   filters as you type. The form still submits to /tools/?query=, so
   search works even if the index fails to load. No dependencies. */
(function () {
  'use strict';

  var input = document.getElementById('query');
  if (!input) return;

  var box = null;
  var entries = null;
  var loading = false;

  function closeBox() {
    if (box && box.parentNode) box.parentNode.removeChild(box);
    box = null;
  }

  function render(q) {
    closeBox();
    if (!q || !entries) return;
    var needle = q.toLowerCase();
    var matches = [];
    for (var i = 0; i < entries.length && matches.length < 8; i++) {
      var e = entries[i];
      var hay = ((e.title || '') + ' ' + (e.keywords || []).join(' ') + ' ' +
                 (e.description || '') + ' ' + (e.category || '')).toLowerCase();
      if (hay.indexOf(needle) !== -1) matches.push(e);
    }
    box = document.createElement('div');
    box.setAttribute('role', 'listbox');
    box.style.cssText = 'margin-top:6px;border:1px solid var(--line,#e6e1d8);' +
      'border-radius:8px;background:var(--bg,#fff);overflow:hidden';
    if (!matches.length) {
      var none = document.createElement('div');
      none.textContent = 'No direct match — press Enter to search all tools.';
      none.style.cssText = 'padding:8px 10px;font-size:0.9rem;color:var(--muted,#5b6675)';
      box.appendChild(none);
    } else {
      matches.forEach(function (e) {
        var a = document.createElement('a');
        a.href = e.url;
        a.textContent = e.title;
        a.style.cssText = 'display:block;padding:8px 10px;font-size:0.9rem;' +
          'color:var(--text,#1c2430);text-decoration:none;border-bottom:1px solid var(--line,#e6e1d8)';
        box.appendChild(a);
      });
    }
    input.parentNode.insertBefore(box, input.nextSibling);
  }

  function ensureIndex(done) {
    if (entries) { done(); return; }
    if (loading) return;
    loading = true;
    fetch('/search-index.json')
      .then(function (r) { return r.json(); })
      .then(function (data) { entries = data; loading = false; done(); })
      .catch(function () { loading = false; });
  }

  input.addEventListener('input', function () {
    var q = input.value.trim();
    if (!q) { closeBox(); return; }
    ensureIndex(function () { render(q); });
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeBox();
  });
  document.addEventListener('click', function (e) {
    if (box && e.target !== input && !box.contains(e.target)) closeBox();
  });
})();
