// ============================================================================
// Project Evaluation Routes — Portfolio project scoring + 80/20 MVP plan
// Dimensions: portfolio_impact, technical_depth, role_alignment,
//             learning_value, demo_potential, time_efficiency
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");
const mistral = require("../services/mistral");

// GET /api/project — list all evaluations
router.get("/", (req, res) => {
  const db = getDb();
  const rows = db.prepare(
    "SELECT * FROM project_evaluations ORDER BY created_at DESC LIMIT 50"
  ).all();

  const evaluations = rows.map(r => ({
    ...r,
    dimensions: JSON.parse(r.dimensions || "{}"),
  }));

  res.json({ evaluations, count: evaluations.length });
});

// GET /api/project/:id — single evaluation
router.get("/:id", (req, res) => {
  const row = getDb()
    .prepare("SELECT * FROM project_evaluations WHERE id = ?")
    .get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "Not found" });
  row.dimensions = JSON.parse(row.dimensions || "{}");
  res.json(row);
});

// POST /api/project/evaluate — evaluate a portfolio project
router.post("/evaluate", async (req, res) => {
  const { name, tech_stack, status, time_budget, description, target_role } = req.body;
  if (!name) return res.status(400).json({ error: "name is required" });

  try {
    const db = getDb();
    const apiKey = await mistral.getApiKey();
    const profile = db.prepare("SELECT skills, experience, target_roles FROM profiles WHERE id = 1").get() || {};

    const result = await mistral.evaluateProject(apiKey, {
      name, tech_stack, status, time_budget, description, target_role,
      current_skills: profile.skills,
      target_roles: profile.target_roles,
    });

    const stmt = db.prepare(`INSERT INTO project_evaluations
      (name, tech_stack, status, time_budget, description, target_role, overall_score, dimensions, mvp_plan, talking_points)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const info = stmt.run(
      name, tech_stack || null, status || null, time_budget || null,
      description || null, target_role || null,
      result.overall_score || 0,
      JSON.stringify(result.dimensions || {}),
      result.mvp_plan || null,
      result.talking_points || null
    );

    res.json({ id: info.lastInsertRowid, name, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
