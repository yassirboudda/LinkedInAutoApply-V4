// ============================================================================
// Auth Middleware — Clerk verification + legacy JWT fallback + premium gating
// ============================================================================

const jwt = require("jsonwebtoken");
const { createClerkClient, verifyToken } = require("@clerk/express");
const User = require("../models/user");
const { isMongoConnected } = require("../models/mongo");

const clerk = createClerkClient({
  secretKey: process.env.CLERK_SECRET_KEY,
});

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET not configured");
  return secret;
}

// ── Generate Token (legacy — kept for extension token flow) ─────────────────

function generateToken(user) {
  return jwt.sign(
    { userId: user._id.toString(), email: user.email },
    getJwtSecret(),
    { expiresIn: "30d" }
  );
}

// ── Resolve user from Clerk session token or legacy JWT ─────────────────────

async function resolveUser(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);

  // Try Clerk first
  try {
    const { sub: clerkUserId } = await verifyToken(token, {
      secretKey: process.env.CLERK_SECRET_KEY,
    });
    if (clerkUserId) {
      // Find or create user linked to Clerk
      let user = await User.findOne({ clerk_id: clerkUserId });
      if (!user) {
        // Fetch Clerk user details and auto-create
        const clerkUser = await clerk.users.getUser(clerkUserId);
        const email = clerkUser.emailAddresses?.[0]?.emailAddress || "";
        user = await User.findOneAndUpdate(
          { email: email.toLowerCase().trim() },
          {
            $setOnInsert: {
              email: email.toLowerCase().trim(),
              name: [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" "),
              auth_provider: "clerk",
              email_verified: true,
            },
            $set: { clerk_id: clerkUserId },
          },
          { upsert: true, new: true }
        );
      }
      user.last_active = new Date();
      await user.save();
      return user;
    }
  } catch (_) {
    // Not a valid Clerk token — try legacy JWT
  }

  // Fallback: legacy JWT
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    return await User.findById(decoded.userId);
  } catch (_) {
    return null;
  }
}

// ── Verify Token Middleware ─────────────────────────────────────────────────

async function requireAuth(req, res, next) {
  if (!isMongoConnected()) {
    return res.status(503).json({ error: "User service unavailable" });
  }

  const user = await resolveUser(req.headers.authorization);
  if (!user) return res.status(401).json({ error: "Authentication required" });
  req.user = user;
  next();
}

// ── Optional Auth (attach user if token present, but don't require it) ──────

async function optionalAuth(req, res, next) {
  if (!isMongoConnected()) return next();

  const user = await resolveUser(req.headers.authorization);
  if (user) req.user = user;
  next();
}

// ── Premium Gate ────────────────────────────────────────────────────────────

async function requirePremium(req, res, next) {
  // Must be called after requireAuth
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required" });
  }
  if (!req.user.isPremium()) {
    return res.status(403).json({
      error: "Premium subscription required",
      upgrade_url: `${process.env.WEBSITE_URL || "http://localhost:3456"}/pricing`,
    });
  }
  next();
}

module.exports = { generateToken, requireAuth, optionalAuth, requirePremium };
