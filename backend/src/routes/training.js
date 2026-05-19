// ============================================================================
// Training Evaluation Routes — 6-dimension analysis of courses/certifications
// Dimensions: career_relevance, time_investment, market_value,
//             credential_recognition, skill_gap_coverage, roi
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");
const mistral = require("../services/mistral");

// GET /api/training — list all evaluations
router.get("/", (req, res) => {
  const db = getDb();
  const rows = db.prepare(
    "SELECT * FROM training_evaluations ORDER BY created_at DESC LIMIT 50"
  ).all();

  const evaluations = rows.map(r => ({
    ...r,
    dimensions: JSON.parse(r.dimensions || "{}"),
  }));

  res.json({ evaluations, count: evaluations.length });
});

// GET /api/training/:id — get a single evaluation
router.get("/:id", (req, res) => {
  const row = getDb()
    .prepare("SELECT * FROM training_evaluations WHERE id = ?")
    .get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "Not found" });
  row.dimensions = JSON.parse(row.dimensions || "{}");
  res.json(row);
});

// POST /api/training/evaluate — evaluate a training/certification
router.post("/evaluate", async (req, res) => {
  const { name, provider, duration, cost, description, target_role } = req.body;
  if (!name) return res.status(400).json({ error: "name is required" });

  try {
    const db = getDb();
    const apiKey = await mistral.getApiKey();
    const profile = db.prepare("SELECT skills, experience, target_roles FROM profiles WHERE id = 1").get() || {};

    const result = await mistral.evaluateTraining(apiKey, {
      name, provider, duration, cost, description, target_role,
      current_skills: profile.skills,
      current_experience: profile.experience,
      target_roles: profile.target_roles,
    });

    // Persist
    const stmt = db.prepare(`INSERT INTO training_evaluations
      (name, provider, duration, cost, description, target_role, overall_score, dimensions, verdict, alternatives)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const info = stmt.run(
      name, provider || null, duration || null, cost || null,
      description || null, target_role || null,
      result.overall_score || 0,
      JSON.stringify(result.dimensions || {}),
      result.verdict || null,
      result.alternatives || null
    );

    res.json({ id: info.lastInsertRowid, name, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
