// ============================================================================
// Compare Routes — Multi-offer comparison with 10-dimension weighted scoring
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

// POST /api/compare — compare multiple evaluated jobs
router.post("/", (req, res) => {
  const { job_ids } = req.body;

  if (!Array.isArray(job_ids) || job_ids.length < 2) {
    return res.status(400).json({ error: "Provide at least 2 job_ids to compare" });
  }

  const db = getDb();
  const placeholders = job_ids.map(() => "?").join(",");

  const evaluations = db.prepare(`
    SELECT e.*, j.title as job_title, j.company, j.url, j.location, j.salary_range
    FROM evaluations e
    JOIN jobs j ON e.job_id = j.id
    WHERE e.job_id IN (${placeholders})
    AND e.id IN (
      SELECT MAX(id) FROM evaluations WHERE job_id IN (${placeholders}) GROUP BY job_id
    )
    ORDER BY e.score_weighted DESC
  `).all(...job_ids.map(Number), ...job_ids.map(Number));

  if (evaluations.length === 0) {
    return res.status(404).json({ error: "No evaluations found for the provided job IDs. Evaluate jobs first." });
  }

  // Build comparison matrix
  const dimensions = [
    { key: "cv_match", label: "CV Match", weight: 0.15 },
    { key: "north_star", label: "North Star Alignment", weight: 0.25 },
    { key: "level", label: "Level/Seniority", weight: 0.15 },
    { key: "compensation", label: "Compensation", weight: 0.10 },
    { key: "growth", label: "Growth Trajectory", weight: 0.10 },
    { key: "remote", label: "Remote Quality", weight: 0.05 },
    { key: "reputation", label: "Company Reputation", weight: 0.05 },
    { key: "tech_stack", label: "Tech Stack Modernity", weight: 0.05 },
    { key: "speed", label: "Speed to Offer", weight: 0.05 },
    { key: "culture", label: "Cultural Signals", weight: 0.05 },
  ];

  const comparison = evaluations.map(e => ({
    job_id: e.job_id,
    job_title: e.job_title,
    company: e.company,
    url: e.url,
    location: e.location,
    salary_range: e.salary_range || e.salary_estimated_range,
    archetype: e.role_archetype,
    seniority: e.role_seniority,
    cv_match_pct: e.cv_match_score,
    weighted_score: e.score_weighted,
    scores: Object.fromEntries(dimensions.map(d => [d.key, e[`score_${d.key}`] || 0])),
    positioning: e.positioning,
    gap_skills: JSON.parse(e.gap_skills || "[]"),
  }));

  // Rank by weighted score
  comparison.sort((a, b) => b.weighted_score - a.weighted_score);
  comparison.forEach((c, i) => { c.rank = i + 1; });

  // Best per dimension
  const bestPerDimension = {};
  for (const dim of dimensions) {
    let best = comparison[0];
    for (const c of comparison) {
      if (c.scores[dim.key] > best.scores[dim.key]) best = c;
    }
    bestPerDimension[dim.key] = { company: best.company, job_title: best.job_title, score: best.scores[dim.key] };
  }

  // Recommendation
  const top = comparison[0];
  let recommendation = `Top pick: ${top.job_title} at ${top.company} (score: ${top.weighted_score.toFixed(2)}/5.00)`;
  if (comparison.length >= 2) {
    const runner = comparison[1];
    const diff = top.weighted_score - runner.weighted_score;
    if (diff < 0.3) {
      recommendation += `. Close second: ${runner.job_title} at ${runner.company} (${runner.weighted_score.toFixed(2)}).`;
    }
  }

  res.json({
    comparison,
    dimensions,
    best_per_dimension: bestPerDimension,
    recommendation,
  });
});

// GET /api/compare/rankable — list all evaluated jobs that can be compared
router.get("/rankable", (_req, res) => {
  const jobs = getDb().prepare(`
    SELECT j.id, j.title, j.company, j.url, j.score, j.status, j.detected_archetype,
           e.score_weighted, e.cv_match_score, e.role_seniority
    FROM jobs j
    JOIN evaluations e ON e.job_id = j.id
    WHERE e.id IN (SELECT MAX(id) FROM evaluations GROUP BY job_id)
    ORDER BY e.score_weighted DESC
  `).all();

  res.json({ jobs });
});

module.exports = router;
