// ============================================================================
// MongoDB User Model — Subscription & auth management
// ============================================================================

const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  // ── Identity ──────────────────────────────────────────
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  clerk_id: { type: String, default: null, sparse: true, unique: true },
  auth_provider: { type: String, enum: ["email", "google", "apple", "clerk"], default: "email" },
  auth_provider_id: { type: String, default: null },
  password_hash: { type: String, default: null }, // only for email login
  email_verified: { type: Boolean, default: false },
  verification_token: { type: String, default: null },

  // ── Profile ───────────────────────────────────────────
  name: { type: String, default: "" },
  avatar_url: { type: String, default: "" },

  // ── Subscription ──────────────────────────────────────
  subscription: {
    status: {
      type: String,
      enum: ["free", "trial", "active", "past_due", "canceled", "expired"],
      default: "free",
    },
    plan: { type: String, enum: ["free", "monthly", "yearly"], default: "free" },
    stripe_customer_id: { type: String, default: null },
    stripe_subscription_id: { type: String, default: null },
    current_period_start: { type: Date, default: null },
    current_period_end: { type: Date, default: null },
    cancel_at_period_end: { type: Boolean, default: false },
    trial_end: { type: Date, default: null },
  },

  // ── Discount Codes ────────────────────────────────────
  applied_discount_codes: [
    {
      code: { type: String },
      applied_at: { type: Date, default: Date.now },
      days_granted: { type: Number },
    },
  ],

  // ── Extension Link ────────────────────────────────────
  extension_token: { type: String, default: null }, // token to link extension ↔ user
  last_active: { type: Date, default: Date.now },

  // ── Metadata ──────────────────────────────────────────
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now },
});

// Index for fast lookups
userSchema.index({ "subscription.stripe_customer_id": 1 });
userSchema.index({ extension_token: 1 });
userSchema.index({ verification_token: 1 });

// Update timestamp on save
userSchema.pre("save", function (next) {
  this.updated_at = new Date();
  next();
});

// Helper: check if user has premium access
userSchema.methods.isPremium = function () {
  const s = this.subscription;
  if (s.status === "active" || s.status === "trial") return true;
  // Check if discount-granted period is still active
  if (s.current_period_end && new Date(s.current_period_end) > new Date()) return true;
  return false;
};

// Helper: remaining premium days
userSchema.methods.premiumDaysLeft = function () {
  if (!this.isPremium()) return 0;
  const end = this.subscription.current_period_end;
  if (!end) return 0;
  return Math.max(0, Math.ceil((new Date(end) - new Date()) / 86400000));
};

const User = mongoose.model("User", userSchema);

module.exports = User;
