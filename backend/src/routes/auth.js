// ============================================================================
// Auth Routes — Clerk-based auth + legacy register/login fallback
// ============================================================================

const express = require("express");
const crypto = require("crypto");
const router = express.Router();
const User = require("../models/user");
const { generateToken, requireAuth } = require("../middleware/auth");
const { isMongoConnected } = require("../models/mongo");
const { createClerkClient, verifyToken } = require("@clerk/express");

const clerk = createClerkClient({
  secretKey: process.env.CLERK_SECRET_KEY,
});

// Simple password hashing (legacy fallback)
function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

function emailAuthClerkId(email) {
  return `email:${String(email || "").toLowerCase().trim()}`;
}

// ── In-memory auth code store (short-lived, single-use) ─────────────────────
const authCodes = new Map();

function cleanupCodes() {
  const now = Date.now();
  for (const [k, v] of authCodes) {
    if (now - v.created > 300000) authCodes.delete(k);
  }
}

// ── POST /api/auth/create-code — called by Clerk auth page after sign-in ────
router.post("/create-code", async (req, res) => {
  if (!isMongoConnected()) return res.status(503).json({ error: "Service unavailable" });

  const { clerk_token } = req.body;
  if (!clerk_token) return res.status(400).json({ error: "clerk_token required" });

  try {
    // Verify the Clerk token
    const { sub: clerkUserId } = await verifyToken(clerk_token, {
      secretKey: process.env.CLERK_SECRET_KEY,
    });
    const clerkUser = await clerk.users.getUser(clerkUserId);
    const email = clerkUser.emailAddresses?.[0]?.emailAddress || "";

    // Find or create user
    let user = await User.findOneAndUpdate(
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
    user.last_active = new Date();
    await user.save();

    // Generate JWT
    const token = generateToken(user);

    // Generate random code and store
    const code = crypto.randomBytes(20).toString("hex");
    authCodes.set(code, { token, user: { id: user._id, email: user.email, name: user.name, is_premium: user.isPremium() }, created: Date.now() });
    cleanupCodes();

    res.json({ code });
  } catch (err) {
    console.error("[AUTH] create-code error:", err.message);
    res.status(401).json({ error: "Invalid Clerk token" });
  }
});

// ── POST /api/auth/exchange-code — called by extension to get JWT ───────────
router.post("/exchange-code", async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: "code required" });

  const entry = authCodes.get(code);
  if (!entry) return res.status(404).json({ error: "Invalid or expired code" });

  // Single-use: delete immediately
  authCodes.delete(code);

  // Check 5-minute expiry
  if (Date.now() - entry.created > 300000) {
    return res.status(410).json({ error: "Code expired" });
  }

  res.json({ token: entry.token, user: entry.user });
});

// ── POST /api/auth/clerk-sync — sync Clerk user to DB (called after Clerk sign-in) ──
router.post("/clerk-sync", requireAuth, async (req, res) => {
  try {
    // requireAuth already resolved the Clerk token → req.user is populated
    const user = req.user;
    res.json({
      id: user._id,
      email: user.email,
      name: user.name,
      clerk_id: user.clerk_id,
      is_premium: user.isPremium(),
      days_left: user.premiumDaysLeft(),
      subscription: {
        status: user.subscription.status,
        plan: user.subscription.plan,
        current_period_end: user.subscription.current_period_end,
        cancel_at_period_end: user.subscription.cancel_at_period_end,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/auth/register (legacy — kept for backward compat) ─────────────
router.post("/register", async (req, res) => {
  if (!isMongoConnected()) return res.status(503).json({ error: "User service unavailable" });

  try {
    const { email, password, name } = req.body;
    if (!email || !password) return res.status(400).json({ error: "Email and password required" });
    if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters" });

    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) return res.status(409).json({ error: "Email already registered" });

    const user = new User({
      email: email.toLowerCase().trim(),
      clerk_id: emailAuthClerkId(email),
      password_hash: hashPassword(password),
      name: name || "",
      auth_provider: "email",
    });
    await user.save();

    const token = generateToken(user);
    res.status(201).json({
      token,
      user: { id: user._id, email: user.email, name: user.name, is_premium: user.isPremium() },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/auth/login ────────────────────────────────────────────────────
router.post("/login", async (req, res) => {
  if (!isMongoConnected()) return res.status(503).json({ error: "User service unavailable" });

  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: "Email and password required" });

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user || !user.password_hash) return res.status(401).json({ error: "Invalid credentials" });
    if (user.password_hash !== hashPassword(password)) return res.status(401).json({ error: "Invalid credentials" });

    user.last_active = new Date();
    await user.save();

    const token = generateToken(user);
    res.json({
      token,
      user: { id: user._id, email: user.email, name: user.name, is_premium: user.isPremium() },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/auth/me — verify token & get user info ────────────────────────
router.get("/me", requireAuth, async (req, res) => {
  try {
    const user = req.user;
    res.json({
      id: user._id,
      email: user.email,
      name: user.name,
      is_premium: user.isPremium(),
      days_left: user.premiumDaysLeft(),
      subscription: {
        status: user.subscription.status,
        plan: user.subscription.plan,
        current_period_end: user.subscription.current_period_end,
        cancel_at_period_end: user.subscription.cancel_at_period_end,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
