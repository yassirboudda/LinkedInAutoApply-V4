// ============================================================================
// Evaluate Routes — Job evaluation with A-F blocks + 10-dimension scoring
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

let mistralService;
try {
  mistralService = require("../services/mistral");
} catch {
  mistralService = null;
}

// POST /api/evaluate — evaluate a job against the candidate profile
router.post("/", async (req, res) => {
  const { job_id, job_title, company, description, url } = req.body;

  if (!mistralService) {
    return res.status(503).json({ error: "Mistral service not available" });
  }

  if (!description && !job_id) {
    return res.status(400).json({ error: "description or job_id is required" });
  }

  try {
    const db = getDb();
    const profile = db.prepare("SELECT * FROM profiles WHERE id = 1").get();

    // If job_id provided, get job info from DB
    let jobDesc = description || "";
    let title = job_title || "";
    let comp = company || "";

    if (job_id) {
      const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(Number(job_id));
      if (job) {
        jobDesc = jobDesc || job.description;
        title = title || job.title;
        comp = comp || job.company;
      }
    }

    // Run evaluation
    const result = await mistralService.evaluateJob({
      jobTitle: title,
      company: comp,
      description: jobDesc,
      profile,
    });

    // Store evaluation in DB
    const evalInsert = db.prepare(`
      INSERT INTO evaluations (
        job_id, role_archetype, role_domain, role_seniority, role_summary,
        cv_match_score, matching_skills, gap_skills, gap_mitigation,
        level_strategy, positioning, salary_research, salary_estimated_range,
        cv_changes, interview_focus,
        score_cv_match, score_north_star, score_level, score_compensation,
        score_growth, score_remote, score_reputation, score_tech_stack,
        score_speed, score_culture, score_weighted, language
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Ensure job exists in pipeline if URL provided
    let resolvedJobId = job_id;
    if (!resolvedJobId && url) {
      const existing = db.prepare("SELECT id FROM jobs WHERE url = ?").get(url);
      if (existing) {
        resolvedJobId = existing.id;
      } else {
        const ins = db.prepare("INSERT OR IGNORE INTO jobs (url, title, company, description) VALUES (?, ?, ?, ?)").run(url, title, comp, jobDesc);
        resolvedJobId = ins.lastInsertRowid;
      }
    }

    if (resolvedJobId) {
      evalInsert.run(
        Number(resolvedJobId),
        result.archetype?.id || "",
        result.role_domain || "",
        result.role_seniority || "",
        result.role_summary || "",
        result.cv_match_score || 0,
        JSON.stringify(result.matching_skills || []),
        JSON.stringify(result.gap_skills || []),
        result.gap_mitigation || "",
        result.level_strategy || "",
        result.positioning || "",
        result.salary_research || "",
        result.salary_estimated_range || "",
        JSON.stringify(result.cv_changes || []),
        result.interview_focus || "",
        result.scores?.cv_match || 0,
        result.scores?.north_star || 0,
        result.scores?.level || 0,
        result.scores?.compensation || 0,
        result.scores?.growth || 0,
        result.scores?.remote || 0,
        result.scores?.reputation || 0,
        result.scores?.tech_stack || 0,
        result.scores?.speed || 0,
        result.scores?.culture || 0,
        result.weighted_score || 0,
        result.language || "en"
      );

      // Update job status and score
      db.prepare("UPDATE jobs SET status = 'evaluated', score = ?, detected_language = ?, detected_archetype = ?, updated_at = datetime('now') WHERE id = ?")
        .run(result.weighted_score || 0, result.language || "", result.archetype?.id || "", Number(resolvedJobId));
    }

    res.json({
      evaluation: result,
      job_id: resolvedJobId,
      weighted_score: result.weighted_score,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/evaluate/:jobId — get evaluation for a job
router.get("/:jobId", (req, res) => {
  const evals = getDb()
    .prepare("SELECT * FROM evaluations WHERE job_id = ? ORDER BY created_at DESC")
    .all(Number(req.params.jobId));
  res.json({ evaluations: evals });
});

// GET /api/evaluate — list all evaluations
router.get("/", (req, res) => {
  const { limit = 50, min_score } = req.query;
  let sql = `
    SELECT e.*, j.title as job_title, j.company, j.url
    FROM evaluations e
    LEFT JOIN jobs j ON e.job_id = j.id
  `;
  const params = [];

  if (min_score) {
    sql += " WHERE e.score_weighted >= ?";
    params.push(Number(min_score));
  }

  sql += " ORDER BY e.score_weighted DESC LIMIT ?";
  params.push(Number(limit));

  const evaluations = getDb().prepare(sql).all(...params);
  res.json({ evaluations });
});

// DELETE /api/evaluate/:id — delete an evaluation
router.delete("/:id", (req, res) => {
  const result = getDb()
    .prepare("DELETE FROM evaluations WHERE id = ?")
    .run(Number(req.params.id));
  if (result.changes === 0) {
    return res.status(404).json({ error: "Evaluation not found" });
  }
  res.json({ deleted: true });
});

module.exports = router;
