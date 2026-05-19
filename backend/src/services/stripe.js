// ============================================================================
// Stripe Integration Service — AutoApply V2
// ============================================================================

const User = require("../models/user");

let stripe = null;

function getStripe() {
  if (!stripe) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error("STRIPE_SECRET_KEY not configured");
    stripe = require("stripe")(key);
  }
  return stripe;
}

// ── Discount Codes ──────────────────────────────────────────────────────────
const DISCOUNT_CODES = {
  ami: { days: 30, description: "30-day premium trial — friends & family" },
};

// ── Customer Management ─────────────────────────────────────────────────────

async function getOrCreateCustomer(user) {
  const s = getStripe();
  if (user.subscription.stripe_customer_id) {
    return user.subscription.stripe_customer_id;
  }
  const customer = await s.customers.create({
    email: user.email,
    metadata: { userId: user._id.toString() },
  });
  user.subscription.stripe_customer_id = customer.id;
  await user.save();
  return customer.id;
}

// ── Checkout Session (for website or extension) ─────────────────────────────

async function createCheckoutSession(user, plan, successUrl, cancelUrl) {
  const s = getStripe();
  const customerId = await getOrCreateCustomer(user);

  const priceId =
    plan === "yearly"
      ? process.env.STRIPE_PRICE_YEARLY
      : process.env.STRIPE_PRICE_MONTHLY;

  if (!priceId) throw new Error(`Stripe price ID not configured for plan: ${plan}`);

  const session = await s.checkout.sessions.create({
    customer: customerId,
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl || `${process.env.WEBSITE_URL || "http://localhost:3456"}/subscription/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl || `${process.env.WEBSITE_URL || "http://localhost:3456"}/subscription/cancel`,
    metadata: { userId: user._id.toString() },
  });

  return session;
}

// ── Customer Portal (manage / cancel) ───────────────────────────────────────

async function createPortalSession(user, returnUrl) {
  const s = getStripe();
  const customerId = await getOrCreateCustomer(user);

  const session = await s.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl || `${process.env.WEBSITE_URL || "http://localhost:3456"}/dashboard`,
  });

  return session;
}

// ── Discount Code Activation ────────────────────────────────────────────────

async function activateDiscountCode(user, code) {
  const normalizedCode = code.trim().toLowerCase();
  const discount = DISCOUNT_CODES[normalizedCode];
  if (!discount) return { success: false, error: "Invalid discount code" };

  // Check if already used
  const alreadyUsed = user.applied_discount_codes.some(
    (d) => d.code === normalizedCode
  );
  if (alreadyUsed) return { success: false, error: "Discount code already used" };

  // Grant premium days
  const now = new Date();
  const currentEnd = user.subscription.current_period_end;
  const startFrom = currentEnd && new Date(currentEnd) > now ? new Date(currentEnd) : now;
  const newEnd = new Date(startFrom.getTime() + discount.days * 86400000);

  user.subscription.status = "trial";
  user.subscription.plan = "monthly"; // treat discount as monthly equivalent
  user.subscription.current_period_start = now;
  user.subscription.current_period_end = newEnd;
  user.subscription.trial_end = newEnd;
  user.applied_discount_codes.push({
    code: normalizedCode,
    applied_at: now,
    days_granted: discount.days,
  });
  await user.save();

  return {
    success: true,
    message: discount.description,
    premium_until: newEnd,
    days_granted: discount.days,
  };
}

// ── Webhook Handlers ────────────────────────────────────────────────────────

async function handleWebhookEvent(event) {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      const userId = session.metadata?.userId;
      if (!userId) break;
      const user = await User.findById(userId);
      if (!user) break;
      user.subscription.stripe_subscription_id = session.subscription;
      user.subscription.status = "active";
      await user.save();
      break;
    }

    case "invoice.paid": {
      const invoice = event.data.object;
      const customerId = invoice.customer;
      const user = await User.findOne({ "subscription.stripe_customer_id": customerId });
      if (!user) break;
      user.subscription.status = "active";
      user.subscription.current_period_start = new Date(invoice.period_start * 1000);
      user.subscription.current_period_end = new Date(invoice.period_end * 1000);
      await user.save();
      break;
    }

    case "customer.subscription.updated": {
      const sub = event.data.object;
      const customerId = sub.customer;
      const user = await User.findOne({ "subscription.stripe_customer_id": customerId });
      if (!user) break;
      user.subscription.stripe_subscription_id = sub.id;
      user.subscription.status = sub.status === "active" ? "active" : sub.status === "past_due" ? "past_due" : user.subscription.status;
      user.subscription.cancel_at_period_end = sub.cancel_at_period_end;
      user.subscription.plan = sub.items?.data?.[0]?.price?.recurring?.interval === "year" ? "yearly" : "monthly";
      user.subscription.current_period_start = new Date(sub.current_period_start * 1000);
      user.subscription.current_period_end = new Date(sub.current_period_end * 1000);
      await user.save();
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object;
      const customerId = sub.customer;
      const user = await User.findOne({ "subscription.stripe_customer_id": customerId });
      if (!user) break;
      user.subscription.status = "canceled";
      user.subscription.cancel_at_period_end = false;
      await user.save();
      break;
    }

    default:
      break;
  }
}

module.exports = {
  getStripe,
  getOrCreateCustomer,
  createCheckoutSession,
  createPortalSession,
  activateDiscountCode,
  handleWebhookEvent,
  DISCOUNT_CODES,
};
