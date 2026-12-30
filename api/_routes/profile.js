const {
  kv, kvConfig, sessionUser, listUserSubmissions, listUserPosts, enrichPosts,
  getFollowCounts, securityGuard, rateLimit, safeUrl, stripPrivateUser,
  isFounder, createEmailVerifyToken, pushNotification,
  safeParseJson, json, readJson
} = require("../_lib");
const { sendVerificationEmail } = require("../_email");
const { resolveBadgesForUser } = require("../_badges");
const { isUserTwoFactorEnabled, verifyUserSecondFactor } = require("../_user_2fa");
const { isSeededFounderAccount, mergeFounderHouseTools } = require("../_house");

module.exports = async (req, res) => {
  const guard = await securityGuard(req, res, { rateKey: "profile-ip", max: 60, windowSec: 60 });
  if (!guard.ok) return;
  if (!kvConfig()) return json(res, 503, { error: "Profiles are not configured on this server." });

  try {
    if (req.method === "POST") {
      const u = await sessionUser(req);
      if (!u) return json(res, 401, { error: "Sign in first." });
      const user = safeParseJson(await kv(["GET", "lfi:user:" + u]), null);
      if (!user) return json(res, 404, { error: "User not found." });
      if (!isFounder(user) && !(await rateLimit("profile-edit:" + u, 20, 3600))) {
        return json(res, 429, { error: "Too many profile updates. Try again later." });
      }
      let b;
      try { b = await readJson(req); } catch (e) { return json(res, 400, { error: "Invalid JSON." }); }

      // Security: NEVER allow clients to modify role, isFounder, emailVerified, twoFactor, or badges via profile edit!
      user.name = String(b.name || user.name).trim().slice(0, 60) || user.username;
      user.bio = String(b.bio || "").trim().slice(0, 500);
      user.website = safeUrl(b.website, 200);
      user.socials = {
        x: String((b.socials || {}).x || "").trim().slice(0, 100),
        github: String((b.socials || {}).github || "").trim().slice(0, 100),
      };
      if (typeof b.emailUpdates === "boolean") {
        user.prefs = Object.assign({}, user.prefs || {}, { emailUpdates: b.emailUpdates });
      }

      // Email change requires verifying the NEW email before replacing the old one
      let emailChangeRequested = false;
      let pendingEmailSent = false;
      if (b.email !== undefined && b.email !== null) {
        const nextEmail = String(b.email).toLowerCase().trim();
        const curEmail = String(user.email || "").toLowerCase().trim();
        if (nextEmail && nextEmail !== curEmail) {
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nextEmail)) {
            return json(res, 400, { error: "Please enter a valid email address." });
          }
          const existingOwner = await kv(["GET", "lfi:email:" + nextEmail]);
          if (existingOwner && existingOwner !== u) {
            return json(res, 409, { error: "That email address is already registered to another account." });
          }
          // Milestone 15: changing email requires TOTP or backup code when 2FA is enabled
          if (isUserTwoFactorEnabled(user)) {
            const v2 = await verifyUserSecondFactor(u, user, b.totp || b.code || "");
            if (!v2.ok) {
              return json(res, 401, {
                error: v2.reason === "missing_code"
                  ? "Enter your 6-digit authenticator code (or backup code) to change your email address."
                  : "Invalid or expired authenticator code.",
                twoFactorRequired: true,
              });
            }
          }
          user.pendingEmail = nextEmail;
          emailChangeRequested = true;
          // Rate limit verification email sends to max 3/hour/account (exempt for founder)
          if (!isFounder(user) && !(await rateLimit("verify-resend:" + u, 3, 3600))) {
            return json(res, 429, { error: "Email verification resend limit reached (max 3 per hour). Try again later." });
          }
          try {
            const verifyTok = await createEmailVerifyToken(u, nextEmail, "email_change");
            if (verifyTok) {
              const mailRes = await sendVerificationEmail(req, {
                to: nextEmail,
                name: user.name,
                token: verifyTok,
                purpose: "email_change",
              });
              pendingEmailSent = Boolean(mailRes && mailRes.ok);
            }
          } catch (e) {
            pendingEmailSent = false;
          }
          await pushNotification(u, {
            title: "Confirm your new email address",
            body: pendingEmailSent
              ? "We sent a 24-hour verification link to " + nextEmail + ". Your current email remains active until verified."
              : "Your email change to " + nextEmail + " is pending verification. Use Resend in Settings once email sending is available.",
            type: "security",
            link: "/dashboard/#settings",
          });
        } else if (nextEmail === curEmail && user.pendingEmail) {
          // User reverted back to current email — cancel pending change
          user.pendingEmail = "";
        }
      }

      user.updatedAt = new Date().toISOString();
      await kv(["SET", "lfi:user:" + u, JSON.stringify(user)]);
      const outUser = stripPrivateUser(user);
      outUser.badges = await resolveBadgesForUser(u);
      return json(res, 200, {
        ok: true,
        user: outUser,
        emailChangeRequested,
        pendingEmailSent,
      });
    }

    const username = String(new URL(req.url, "http://x").searchParams.get("username") || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
    const user = username ? safeParseJson(await kv(["GET", "lfi:user:" + username]), null) : null;
    if (!user) return json(res, 404, { error: "Profile not found." });
    const { email, pendingEmail, ...pub } = stripPrivateUser(user);
    const viewer = await sessionUser(req);
    const [rawProducts, allUserPosts, followCounts, badges] = await Promise.all([
      listUserSubmissions(username),
      listUserPosts(username),
      getFollowCounts(username, viewer),
      resolveBadgesForUser(username),
    ]);
    const products = isSeededFounderAccount(username, user)
      ? mergeFounderHouseTools(rawProducts)
      : rawProducts;
    pub.badges = badges;
    const approvedPosts = allUserPosts.filter((p) => p && p.status === "approved");
    const enrichedPosts = await enrichPosts(approvedPosts, viewer);
    const posts = enrichedPosts.map((p) => Object.assign({}, p, { authorBadges: badges }));
    return json(res, 200, {
      profile: pub,
      followerCount: followCounts.followerCount,
      followingCount: followCounts.followingCount,
      viewerFollowing: followCounts.viewerFollowing,
      viewerIsSelf: Boolean(viewer && viewer === username),
      products: products.map(({ email, description, ...p }) => p),
      posts,
    });
  } catch (e) {
    return json(res, 500, { error: "Internal server error." });
  }
};
