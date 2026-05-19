// ============================================================================
// Apply Routes — External job application via Puppeteer
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

let applyService;
try {
  applyService = require("../services/scraper");
} catch {
  applyService = null;
}

let mistralService;
try {
  mistralService = require("../services/mistral");
} catch {
  mistralService = null;
}

// POST /api/apply/detect — detect form fields on an external page
router.post("/detect", async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: "url is required" });

  if (!applyService) {
    return res.status(503).json({ error: "Scraper service not available" });
  }

  try {
    // Check cache first
    const domain = new URL(url).hostname;
    const cached = getDb()
      .prepare(
        "SELECT * FROM form_cache WHERE domain = ? AND cached_at > datetime('now', '-7 days') ORDER BY cached_at DESC LIMIT 1"
      )
      .get(domain);

    if (cached) {
      return res.json({ fields: JSON.parse(cached.fields), cached: true });
    }

    const fields = await applyService.detectFormFields(url);

    // Cache the result
    getDb()
      .prepare(
        "INSERT INTO form_cache (domain, url, fields) VALUES (?, ?, ?)"
      )
      .run(domain, url, JSON.stringify(fields));

    res.json({ fields, cached: false });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/apply/generate-answers — generate answers for form fields using Mistral
router.post("/generate-answers", async (req, res) => {
  const { fields, job_description, job_title, company } = req.body;

  if (!fields || !Array.isArray(fields)) {
    return res.status(400).json({ error: "fields array is required" });
  }

  if (!mistralService) {
    return res.status(503).json({ error: "Mistral service not available" });
  }

  try {
    const profile = getDb()
      .prepare("SELECT * FROM profiles WHERE id = 1")
      .get();
    const answers = await mistralService.generateFormAnswers({
      fields,
      profile,
      jobDescription: job_description || "",
      jobTitle: job_title || "",
      company: company || "",
    });
    res.json({ answers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/apply/submit — fill and submit external application
router.post("/submit", async (req, res) => {
  const { url, answers, job_id } = req.body;

  if (!url || !answers) {
    return res.status(400).json({ error: "url and answers are required" });
  }

  if (!applyService) {
    return res.status(503).json({ error: "Scraper service not available" });
  }

  try {
    const result = await applyService.submitApplication(url, answers);

    // Record the application
    if (job_id) {
      getDb()
        .prepare(
          `INSERT INTO applications (job_id, method, status, answers)
           VALUES (?, 'external', ?, ?)`
        )
        .run(
          Number(job_id),
          result.success ? "success" : "failed",
          JSON.stringify(answers)
        );

      getDb()
        .prepare(
          "UPDATE jobs SET status = ?, updated_at = datetime('now') WHERE id = ?"
        )
        .run(result.success ? "applied" : "pending", Number(job_id));
    }

    res.json(result);
  } catch (err) {
    // Record failure
    if (job_id) {
      getDb()
        .prepare(
          `INSERT INTO applications (job_id, method, status, error_reason)
           VALUES (?, 'external', 'failed', ?)`
        )
        .run(Number(job_id), err.message);
    }
    res.status(500).json({ error: err.message });
  }
});

// GET /api/apply/portals — list known portals/ATS systems
router.get("/portals", (_req, res) => {
  const portals = getDb()
    .prepare(
      "SELECT domain, COUNT(*) as job_count FROM form_cache GROUP BY domain ORDER BY job_count DESC"
    )
    .all();
  res.json({ portals });
});

module.exports = router;
