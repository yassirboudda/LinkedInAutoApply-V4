// ============================================================================
// Subscription Routes — AutoApply V2
// Checkout, portal, status, discount codes, webhook
// ============================================================================

const express = require("express");
const router = express.Router();
const { requireAuth } = require("../middleware/auth");
const stripeService = require("../services/stripe");

// ── GET /api/subscription/status — current plan info ────────────────────────
router.get("/status", requireAuth, async (req, res) => {
  try {
    const user = req.user;
    res.json({
      email: user.email,
      is_premium: user.isPremium(),
      days_left: user.premiumDaysLeft(),
      subscription: {
        status: user.subscription.status,
        plan: user.subscription.plan,
        current_period_start: user.subscription.current_period_start,
        current_period_end: user.subscription.current_period_end,
        cancel_at_period_end: user.subscription.cancel_at_period_end,
      },
      applied_codes: user.applied_discount_codes.map((c) => ({
        code: c.code,
        applied_at: c.applied_at,
        days_granted: c.days_granted,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/subscription/checkout — create Stripe checkout session ────────
router.post("/checkout", requireAuth, async (req, res) => {
  try {
    const { plan, success_url, cancel_url } = req.body;
    if (!plan || !["monthly", "yearly"].includes(plan)) {
      return res.status(400).json({ error: "Plan must be 'monthly' or 'yearly'" });
    }
    const session = await stripeService.createCheckoutSession(
      req.user,
      plan,
      success_url,
      cancel_url
    );
    res.json({ checkout_url: session.url, session_id: session.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/subscription/portal — Stripe customer portal ─────────────────
router.post("/portal", requireAuth, async (req, res) => {
  try {
    const { return_url } = req.body;
    const session = await stripeService.createPortalSession(req.user, return_url);
    res.json({ portal_url: session.url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/subscription/activate-code — apply discount code ──────────────
router.post("/activate-code", requireAuth, async (req, res) => {
  try {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: "Code is required" });
    const result = await stripeService.activateDiscountCode(req.user, code);
    if (!result.success) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/subscription/webhook — Stripe webhook (raw body handled at app level) ──
router.post("/webhook", async (req, res) => {
  try {
    const sig = req.headers["stripe-signature"];
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!webhookSecret) {
      return res.status(500).json({ error: "Webhook secret not configured" });
    }

    const s = stripeService.getStripe();
    const event = s.webhooks.constructEvent(req.body, sig, webhookSecret);
    await stripeService.handleWebhookEvent(event);
    res.json({ received: true });
  } catch (err) {
    console.error("[Webhook] Error:", err.message);
    res.status(400).json({ error: "Webhook verification failed" });
  }
});

module.exports = router;
