// ============================================================================
// Batch Processing Routes — Parallel evaluation of multiple job URLs/descriptions
// Supports: evaluate + generate artifacts (CV, cover letter) for each job
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");
const mistral = require("../services/mistral");

// POST /api/batch/process — process multiple jobs in parallel
router.post("/process", async (req, res) => {
  const { jobs, actions = ["evaluate"] } = req.body;

  if (!Array.isArray(jobs) || jobs.length === 0) {
    return res.status(400).json({ error: "jobs array is required (each with title, company, description)" });
  }
  if (jobs.length > 20) {
    return res.status(400).json({ error: "Maximum 20 jobs per batch" });
  }

  const db = getDb();
  const apiKey = await mistral.getApiKey();
  const profile = db.prepare("SELECT * FROM profiles WHERE id = 1").get() || {};

  const results = [];
  // Process sequentially to avoid API rate limits
  for (const job of jobs) {
    const result = { title: job.title, company: job.company, status: "pending", errors: [] };
    try {
      // Evaluate
      if (actions.includes("evaluate") && job.description) {
        const evalResult = await mistral.evaluateJob(apiKey, job.description, profile);
        result.evaluation = evalResult;
        result.score = evalResult.overall_score;

        // Save to pipeline
        const existing = db.prepare(
          "SELECT id FROM jobs WHERE title = ? AND company = ?"
        ).get(job.title, job.company);

        if (existing) {
          db.prepare("UPDATE jobs SET score = ?, status = 'Evaluated' WHERE id = ?")
            .run(evalResult.overall_score, existing.id);
          result.job_id = existing.id;
        } else {
          const info = db.prepare(
            "INSERT INTO jobs (title, company, description, score, status, added_at) VALUES (?, ?, ?, ?, 'Evaluated', datetime('now'))"
          ).run(job.title, job.company, job.description, evalResult.overall_score);
          result.job_id = info.lastInsertRowid;
        }
      }

      // Cover letter
      if (actions.includes("cover_letter") && job.description) {
        const cl = await mistral.generateCoverLetter(apiKey, job.description, profile);
        result.cover_letter = cl;
      }

      // Interview prep
      if (actions.includes("interview_prep") && job.description) {
        const prep = await mistral.generateInterviewPrep(apiKey, job.description, profile);
        result.interview_prep = prep;
      }

      result.status = "completed";
    } catch (e) {
      result.status = "failed";
      result.errors.push(e.message);
    }
    results.push(result);
  }

  const summary = {
    total: results.length,
    completed: results.filter(r => r.status === "completed").length,
    failed: results.filter(r => r.status === "failed").length,
  };

  res.json({ summary, results });
});

// POST /api/batch/evaluate-pipeline — evaluate all unevaluated jobs in pipeline
router.post("/evaluate-pipeline", async (req, res) => {
  const db = getDb();
  const apiKey = await mistral.getApiKey();
  const profile = db.prepare("SELECT * FROM profiles WHERE id = 1").get() || {};

  const unevaluated = db.prepare(
    "SELECT * FROM jobs WHERE (score IS NULL OR score = 0) AND description IS NOT NULL AND description != '' LIMIT 20"
  ).all();

  if (unevaluated.length === 0) {
    return res.json({ summary: { total: 0, completed: 0, failed: 0 }, results: [], message: "No unevaluated jobs with descriptions found" });
  }

  const results = [];
  for (const job of unevaluated) {
    try {
      const evalResult = await mistral.evaluateJob(apiKey, job.description, profile);
      db.prepare("UPDATE jobs SET score = ?, status = 'Evaluated' WHERE id = ?")
        .run(evalResult.overall_score, job.id);
      results.push({ job_id: job.id, title: job.title, company: job.company, score: evalResult.overall_score, status: "completed" });
    } catch (e) {
      results.push({ job_id: job.id, title: job.title, company: job.company, status: "failed", error: e.message });
    }
  }

  res.json({
    summary: {
      total: results.length,
      completed: results.filter(r => r.status === "completed").length,
      failed: results.filter(r => r.status === "failed").length,
    },
    results,
  });
});

module.exports = router;
