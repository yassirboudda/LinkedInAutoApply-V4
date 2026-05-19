// ============================================================================
// AutoApply V2 — Backend Server v4.0.0
// Express server: evaluation, scanning, cover letters, interview prep,
// job pipeline, tracker, external apply, CV generation, offer comparison,
// auto-pipeline, outreach, story bank, analytics, company research,
// subscription management, auth, premium gating
// ============================================================================

require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const { initDatabase } = require("./models/database");
const { connectMongo } = require("./models/mongo");
const { optionalAuth, requireAuth, requirePremium } = require("./middleware/auth");

const pipelineRoutes = require("./routes/pipeline");
const trackerRoutes = require("./routes/tracker");
const profileRoutes = require("./routes/profile");
const applyRoutes = require("./routes/apply");
const cvRoutes = require("./routes/cv");
const evaluateRoutes = require("./routes/evaluate");
const coverLetterRoutes = require("./routes/coverLetter");
const interviewPrepRoutes = require("./routes/interviewPrep");
const compareRoutes = require("./routes/compare");
const scanRoutes = require("./routes/scan");
const autoPipelineRoutes = require("./routes/autoPipeline");
const outreachRoutes = require("./routes/outreach");
const storyBankRoutes = require("./routes/storyBank");
const analyticsRoutes = require("./routes/analytics");
const researchRoutes = require("./routes/research");
const trainingRoutes = require("./routes/training");
const projectRoutes = require("./routes/project");
const negotiationRoutes = require("./routes/negotiation");
const batchRoutes = require("./routes/batch");
const subscriptionRoutes = require("./routes/subscription");
const authRoutes = require("./routes/auth");

const app = express();
const PORT = process.env.PORT || 3456;

// ── Middleware ───────────────────────────────────────────────────────────────
app.use(cors({ origin: true, credentials: true }));

// Stripe webhook needs raw body — must be before express.json()
app.use("/api/subscription/webhook", express.raw({ type: "application/json" }));

// Parse JSON for all other routes
app.use(express.json({ limit: "5mb" }));

// ── Health check ────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.json({ status: "ok", version: "4.0.0", uptime: process.uptime() });
});
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", version: "4.0.0", uptime: process.uptime() });
});

// ── Routes ──────────────────────────────────────────────────────────────────
// Auth & subscription (public — no premium gate)
app.use("/api/auth", authRoutes);
app.use("/api/subscription", subscriptionRoutes);

// Free-tier routes (core pipeline management)
app.use("/api/pipeline", pipelineRoutes);
app.use("/api/tracker", trackerRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/apply", applyRoutes);
app.use("/api/scan", scanRoutes);
app.use("/api/analytics", analyticsRoutes);

// Premium-gated routes (AI-heavy features) — gate only when auth is available
app.use("/api/cv", optionalAuth, cvRoutes);
app.use("/api/evaluate", optionalAuth, evaluateRoutes);
app.use("/api/cover-letter", optionalAuth, coverLetterRoutes);
app.use("/api/interview-prep", optionalAuth, interviewPrepRoutes);
app.use("/api/compare", optionalAuth, compareRoutes);
app.use("/api/auto-pipeline", optionalAuth, autoPipelineRoutes);
app.use("/api/outreach", optionalAuth, outreachRoutes);
app.use("/api/stories", optionalAuth, storyBankRoutes);
app.use("/api/research", optionalAuth, researchRoutes);
app.use("/api/training", optionalAuth, trainingRoutes);
app.use("/api/project", optionalAuth, projectRoutes);
app.use("/api/negotiation", optionalAuth, negotiationRoutes);
app.use("/api/batch", optionalAuth, batchRoutes);

// ── Static files (generated CVs) ────────────────────────────────────────────
app.use("/output", express.static(path.join(__dirname, "..", "data", "output")));

// ── Clerk auth page (served as static HTML for extension sign-in) ───────────
app.use("/auth", express.static(path.join(__dirname, "..", "public", "auth")));
app.get("/auth", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "auth", "index.html"));
});
app.get("/auth/callback", (_req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "auth", "callback.html"));
});

// ── Error handler ───────────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  console.error("[SERVER ERROR]", err.message);
  res.status(500).json({ error: "Internal server error" });
});

// ── Start ───────────────────────────────────────────────────────────────────
initDatabase();
connectMongo().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🚀 AutoApply V2 Backend v4.0.0`);
    console.log(`   Running on http://localhost:${PORT}`);
    console.log(`   API docs: http://localhost:${PORT}/api/health\n`);
  });
});
