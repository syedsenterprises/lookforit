# LookForIt.xyz — Security, DPDP Compliance & Incident Response

Operated by **Syeds Enterprises**. Covers India's **Digital Personal Data Protection Act, 2023 (DPDP Act)** compliance, breach-notification workflow, firewall configuration checklist, and Upstash Redis backup/recovery.

---

## 1. Security Controls Active in Code
- **Security Headers (`vercel.json`):** Applied across all routes — `Content-Security-Policy` (allows self + GA4 + Google SWG + Adsterra `bauval.org` + YouTube embeds; blocks `object-src 'none'`, `frame-ancestors 'self'`, `base-uri 'self'`, `form-action 'self'`), `Strict-Transport-Security` (`max-age=31536000; includeSubDomains; preload`), `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy`. Auth/API routes also send `Cache-Control: no-store, private`.
- **CSRF Protection (`api/_lib.js`):** Every state-changing request (`POST`/`DELETE`/`PUT`/`PATCH`) validates `Origin` (or fallback `Referer`) against `lookforit.xyz`, the request `Host`, and Vercel preview origins; mismatched origins are rejected with `403`.
- **Cookies & Sessions:** `lfi_session` is `HttpOnly`, `Secure` (HTTPS/Vercel), `SameSite=Lax`, 30-day TTL, stored server-side in Redis. Pre-existing session tokens are destroyed on login/signup (session fixation defense), on logout, and on password change.
- **Password Hashing:** `crypto.scryptSync` with per-user 16-byte random salt, verified via `crypto.timingSafeEqual`. Plaintext passwords are never stored or logged.
- **Rate Limiting & Brute-Force Lockouts:**
  - Auth endpoints: `60/hr` per IP, signup `10/hr` per IP, **5 failed logins in 15 min → 15 min lockout** (per account & per IP).
  - Admin panel: **5 wrong `ADMIN_PASSWORD` attempts in 15 min → 15 min lockout** per IP, constant-time SHA-256 comparison, full audit log (`lfi:audit`, capped at 500 entries, zero secrets logged).
  - Submissions `12/hr` per IP; badge verifier `15/hr` per IP; status check `30/min` per IP; posts `10/hr` per user; community reads `120/min` per IP; community comments `30/hr` per user; product comments/upvotes `40/hr` per user; profile edits `20/hr` per user; data exports `10/hr` per user.
- **Bot / Spam Protection:** Hidden honeypot fields (`company_website_hp`) on signup, login, and submit forms; strict text+code-only moderation blocking `<img>`, `<video>`, `<audio>`, `<iframe>`, `<script>`, `<svg>`, `data:`, and `javascript:` embeds; Redis IP blocklist (`lfi:blocked_ips`) manageable in `/admin/`.
- **XSS & Error Safety:** All user-generated text/code escapes HTML before syntax highlighting (`assets/js/code-render.js`). API catch blocks return generic messages with zero stack traces, Redis URLs, or internal exception strings.
- **SSRF Protection:** `/api/verify-badge` blocks private/loopback/link-local IPs, enforces `http`/`https`, caps size at 512KB, and re-validates every redirect hop.

---

## 2. DPDP Act (India, 2023) Breach-Notification Plan

If unauthorized access, disclosure, alteration, or loss of personal data is detected or suspected:

### Step 1 — Contain (0–2 Hours)
1. Rotate `UPSTASH_REDIS_REST_TOKEN` and `ADMIN_PASSWORD` immediately in **Upstash Console** and **Vercel Environment Variables**, then redeploy.
2. Block offending IPs via `/admin/` → **Blocked IPs** (or Cloudflare WAF).
3. If sessions may be compromised, flush `lfi:sess:*` and `lfi:user_sessions:*` keys so all users re-authenticate.

### Step 2 — Assess & Preserve Evidence (2–24 Hours)
1. Export a snapshot of `lfi:audit` (do **not** delete logs) and save Vercel runtime logs.
2. Determine:
   - What personal data was involved (emails, usernames, display names, submissions, posts — passwords are `scrypt`-hashed and never stored plain).
   - How many Data Principals (users) are affected.
   - Root cause and timestamp window.

### Step 3 — Notify (Target: Within 72 Hours of Confirmation)
1. **Data Protection Board of India (DPB):** File breach notice in the prescribed format containing nature, extent, timing, likely impact, containment actions, and Grievance Officer contact.
2. **Affected Users:** Send clear email notice explaining what happened, what data was involved, steps taken, and recommended user actions (e.g., change password if reused elsewhere).
3. **Contact:** Grievance Officer — **Syed Shahed, Syeds Enterprises** (`syedsinterprises@gmail.com` / `founder@syedsenterprises.org`).

### Step 4 — Remediate & Review (Days 3–14)
1. Patch the root cause via PR with a regression attack test.
2. Review Upstash, Vercel, and Cloudflare access permissions and rotate API tokens.
3. Record post-incident notes (no secrets in git).

---

## 3. Data Retention Schedule
| Data | Retention |
| :--- | :--- |
| Session tokens (`lfi:sess:*`) | 30 days TTL (deleted immediately on logout / password change) |
| Rate-limit counters (`lfi:rl:*`) | 1 minute – 1 hour TTL |
| Lockout keys (`lfi:lock:*`, `lfi:fail:*`) | 15 minutes TTL |
| Notifications (`lfi:notif:*`) | Latest 50 items per user |
| Admin audit log (`lfi:audit`) | Latest 500 events |
| Profile, posts & submissions | Active until user clicks **Delete Account & All Data** or requests erasure |

---

## 4. Upstash Redis Backup & Recovery

### Automated Backups (Recommended)
1. Enable **Daily Backups / Point-in-Time Recovery** inside **Upstash Console → Database → Backups** (available on paid plans; free plan can run scheduled exports below).

### Manual / Scheduled Export & Restore (Works on Free Plan!)
Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in your local shell environment (never commit tokens or backup files to git!):

```bash
# Export all lfi:* keys to a local chmod-600 JSON snapshot
node scripts/backup-redis.js ./backups/lookforit-backup-$(date +%F).json

# Restore from a snapshot (dry-run first!)
node scripts/restore-redis.js ./backups/lookforit-backup-2026-12-29.json --dry-run
node scripts/restore-redis.js ./backups/lookforit-backup-2026-12-29.json
```

> **Warning:** Backup files contain user emails and `scrypt` password hashes. Encrypt backups (e.g. `gpg -c` / private encrypted cloud bucket) and delete old plaintext snapshots after retention expires. **Never commit backup JSON files to GitHub.**

---

## 5. Firewall Settings to Turn On Yourself (Vercel & Cloudflare)

### Cloudflare (DNS / Proxy / WAF)
1. **SSL/TLS → Overview:** Set mode to **Full (strict)**.
2. **SSL/TLS → Edge Certificates:** Enable **Always Use HTTPS** and **Automatic HTTPS Rewrites**.
3. **Security → Bots:** Turn on **Bot Fight Mode** (free plan).
4. **Security → Settings:** Set Security Level to **Medium** (or **High** during an attack), enable **Browser Integrity Check**.
5. **Security → WAF → Rate limiting rules** (free tier includes 1 rule):
   - Match: `URI Path starts with /api/`
   - Action: **Block** (or **Managed Challenge**) if `> 60 requests / 1 minute` per IP.
6. **Security → WAF → Custom rules:** Challenge requests to `/api/auth` or `/api/admin` from suspicious empty user agents if spam spikes.

### Vercel (Hosting & Serverless)
1. **Settings → Environment Variables:** Keep `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and a strong unique `ADMIN_PASSWORD` (20+ random chars) in Production only (separate database/password for Preview if possible).
2. **Firewall (Attack Challenge Mode):** Enable Vercel Firewall / Bot Protection if available on your plan, and add an IP deny rule for abusive networks spotted in `/admin/` → **Audit Log**.
3. **Deployment Protection:** Enable Vercel Authentication on **Preview** deployments if you don't want preview URLs publicly accessible.
4. **Log Drains / Monitoring:** Check **Logs** weekly for unusual `401` / `429` spikes on `/api/auth` and `/api/admin`.
