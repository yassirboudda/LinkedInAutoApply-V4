// ============================================================================
// Negotiation Toolkit Routes — Salary negotiation scripts, counter-offer
// strategies, locale-aware compensation (FR: RTT/13e mois, DE: bAV/Probezeit)
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");
const mistral = require("../services/mistral");

// GET /api/negotiation — list saved scripts
router.get("/", (req, res) => {
  const db = getDb();
  const rows = db.prepare(
    "SELECT * FROM negotiation_scripts ORDER BY created_at DESC LIMIT 50"
  ).all();
  res.json({ scripts: rows, count: rows.length });
});

// GET /api/negotiation/:id — single script
router.get("/:id", (req, res) => {
  const row = getDb()
    .prepare("SELECT * FROM negotiation_scripts WHERE id = ?")
    .get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

// POST /api/negotiation/generate — generate negotiation script
router.post("/generate", async (req, res) => {
  const { company, title, their_offer, your_target, locale, scenario, context } = req.body;
  if (!company || !title) return res.status(400).json({ error: "company and title are required" });

  try {
    const db = getDb();
    const apiKey = await mistral.getApiKey();
    const profile = db.prepare("SELECT salary_expectation, salary_min, experience, skills FROM profiles WHERE id = 1").get() || {};

    const result = await mistral.generateNegotiationScript(apiKey, {
      company, title, their_offer, your_target, locale: locale || "en",
      scenario: scenario || "initial", context,
      candidate_experience: profile.experience,
      candidate_skills: profile.skills,
      salary_expectation: profile.salary_expectation,
      salary_min: profile.salary_min,
    });

    const stmt = db.prepare(`INSERT INTO negotiation_scripts
      (company, title, their_offer, your_target, locale, scenario, context,
       market_insights, script, counter_arguments, locale_benefits, walkaway_signals)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const info = stmt.run(
      company, title, their_offer || null, your_target || null,
      locale || "en", scenario || "initial", context || null,
      result.market_insights || null,
      result.script || null,
      result.counter_arguments || null,
      result.locale_benefits || null,
      result.walkaway_signals || null
    );

    res.json({ id: info.lastInsertRowid, company, title, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
