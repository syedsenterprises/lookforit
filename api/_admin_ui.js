// Protected admin UI HTML served exclusively by api/admin.js when ADMIN_PATH matches.
// Kept out of public static directory so /admin/ returns a plain 404.
const ADMIN_UI_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<script>(function(){document.documentElement.classList.add("js");try{var t=localStorage.getItem("lookforit-theme");if(t==="dark"){document.documentElement.setAttribute("data-theme","dark");}}catch(e){}})();</script>
<title>Launch Admin — LookForIt</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
<link rel="manifest" href="/site.webmanifest" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet" />
<meta name="theme-color" content="#f6f4f0" />
<meta name="description" content="Protected LookForIt launch review queue." />
<link rel="stylesheet" href="/assets/css/style.css?v=15" />
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="header-inner">
    <a class="logo" href="/" aria-label="LookForIt.xyz Home"><span class="logo-mark" aria-hidden="true">L</span><span>LookForIt<span class="logo-tld">.xyz</span></span></a>
    <nav class="site-nav" aria-label="Main">
      <a href="/tools/">AI Tools</a>
      <a href="/free-tools/">Free Tools</a>
      <a href="/articles/">Articles</a>
      <a href="/community/">Community</a>
      <a href="/faq.html">FAQ</a>
    </nav>
    <div class="header-actions">
      <button type="button" id="open-search-btn" class="header-search-trigger" aria-label="Search tools and articles">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <span class="search-label">Search</span>
        <kbd>&#8984;K</kbd>
      </button>
      <button type="button" id="theme-toggle" class="theme-toggle" aria-label="Switch to dark mode" aria-pressed="false"></button>
      <a class="header-submit" href="/submit/">Submit Tool</a>
      <button type="button" id="nav-toggle" class="nav-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="nav-drawer">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      </button>
    </div>
  </div>
</header>
<div id="nav-drawer-backdrop" class="nav-drawer-backdrop"></div>
<aside id="nav-drawer" class="nav-drawer" aria-hidden="true" aria-label="Mobile menu">
  <div class="nav-drawer-head">
    <span class="logo"><span class="logo-mark" aria-hidden="true">L</span><span>LookForIt<span class="logo-tld">.xyz</span></span></span>
    <button type="button" id="nav-drawer-close" class="nav-drawer-close" aria-label="Close menu">&times;</button>
  </div>
  <a href="/">Home</a>
  <a href="/tools/">AI Tools (91)</a>
  <a href="/free-tools/">Free Browser Tools (20)</a>
  <a href="/articles/">Articles &amp; Guides</a>
  <a href="/community/">Community</a>
  <a href="/search.html">Search</a>
  <a href="/queue/">Launch Queue</a>
  <a href="/faq.html">FAQ</a>
  <a href="/about.html">About</a>
  <a href="/contact.html">Contact</a>
  <a class="drawer-cta" href="/submit/">Submit Your Tool — $0+</a>
  <div class="nav-drawer-foot">A publication of <strong>Syeds Enterprises</strong></div>
</aside>
<main id="main" class="page-wrap">
<h1>Launch admin</h1>
<p class="lede">Protected review queue. Requires the admin password <strong>and</strong> a 6-digit authenticator (TOTP) code. Sessions expire after 2 hours.</p>
<div id="admin-session-bar" class="dash-card" style="display:none;margin-bottom:1rem;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.75rem">
  <span id="admin-session-meta" class="form-note" style="margin:0">Signed in.</span>
  <button type="button" id="admin-logout-btn" class="button ghost" style="padding:0.4rem 0.95rem;font-size:0.84rem">Sign out</button>
</div>
<form class="tool-panel" id="admin-form">
  <div class="row"><label>Admin password<input type="password" id="admin-pass" autocomplete="current-password" required /></label></div>
  <div class="row"><label>6-digit authenticator code (TOTP)<input type="text" id="admin-totp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" placeholder="000000" required /></label></div>
  <p><button type="submit" id="admin-login-btn" class="button primary">Sign in with 2FA</button></p>
  <p class="form-note" style="margin:0">5 failed password or 2FA attempts lock this IP for 15 minutes. If <code>ADMIN_TOTP_SECRET</code> is not configured, login fails closed.</p>
</form>
<div id="admin-result" role="status" style="margin-top:1rem"></div>
</main>
<footer class="site-footer">
  <div class="footer-inner">
    <div>
      <div class="footer-brand">LookForIt<span>.xyz</span></div>
      <p>Discover manually reviewed AI tools, 20 private browser utilities, and practical guides — curated for real work by <strong style="color:#fff;">Syeds Enterprises</strong>.</p>
      <p><a href="mailto:founder@syedsenterprises.org">founder@syedsenterprises.org</a></p>
    </div>
    <div>
      <h3>Explore</h3>
      <ul>
        <li><a href="/tools/">AI Tools</a></li>
        <li><a href="/free-tools/">Free Tools</a></li>
        <li><a href="/articles/">Articles</a></li>
        <li><a href="/search.html">Search</a></li>
        <li><a href="/earn-online.html">Earn Online</a></li>
        <li><a href="/resources.html">Resources</a></li>
      </ul>
    </div>
    <div>
      <h3>Makers &amp; Company</h3>
      <ul>
        <li><a href="/submit/">Submit Tool</a></li>
        <li><a href="/queue/">Launch Queue</a></li>
        <li><a href="/badge/">Launch Badge</a></li>
        <li><a href="/launches/">Launch Board</a></li>
        <li><a href="/signup/">Maker Profile</a></li>
        <li><a href="/guest-post/">Guest Post</a></li>
        <li><a href="/about.html">About</a></li>
        <li><a href="/contact.html">Contact</a></li>
        <li><a href="/faq.html">FAQ</a></li>
      </ul>
    </div>
    <div>
      <h3>Legal &amp; Ventures</h3>
      <ul>
        <li><a href="/privacy-policy.html">Privacy Policy</a></li>
        <li><a href="/terms.html">Terms</a></li>
        <li><a href="/refund.html">Refund Policy</a></li>
        <li><a href="/disclaimer.html">Disclaimer</a></li>
        <li><a href="/dmca.html">DMCA</a></li>
      </ul>
      <div class="footer-ventures">
        <strong>Syeds Enterprises</strong>
        <a href="https://syedsenterprises.org">Syeds Enterprises</a> &middot;
        <a href="https://www.estatepath.online">Estate Path</a> &middot;
        <a href="https://seoforge.syedsenterprises.org/">SEOForge</a> &middot;
        <a href="https://www.letusassume.in">Let Us Assume</a> &middot;
        <a href="https://github.com/syedsenterprises">GitHub</a> &middot;
        <a href="https://www.trustpilot.com/review/syedsenterprises.org" target="_blank" rel="noopener noreferrer">Trustpilot</a>
      </div>
    </div>
  </div>
  <div class="footer-bottom">
    <span>&copy; 2026 LookForIt.xyz &middot; Syeds Enterprises. All rights reserved.</span>
    <span>Updated December 2026</span>
  </div>
</footer>
<button id="to-top" aria-label="Back to top">↑</button>
<script src="/assets/js/main.js?v=13" defer></script>
<script src="/assets/js/code-render.js?v=13" defer></script>
<script src="/assets/js/launch.js?v=15" defer></script>
</body>
</html>
`;

module.exports = { ADMIN_UI_HTML };
