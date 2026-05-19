// ============================================================================
// CV Routes — Generate tailored CVs (HTML → PDF via Puppeteer)
// ============================================================================

const express = require("express");
const router = express.Router();
const path = require("path");
const { getDb } = require("../models/database");

let cvGenerator;
try {
  cvGenerator = require("../services/cvGenerator");
} catch {
  cvGenerator = null;
}

let mistralService;
try {
  mistralService = require("../services/mistral");
} catch {
  mistralService = null;
}

// POST /api/cv/generate — generate a tailored CV for a job
router.post("/generate", async (req, res) => {
  const { job_id, job_description, job_title, company, keywords, ai_rewrite } = req.body;

  if (!cvGenerator) {
    return res.status(503).json({ error: "CV generator service not available" });
  }

  try {
    const profile = getDb()
      .prepare("SELECT * FROM profiles WHERE id = 1")
      .get();

    if (!profile || !profile.full_name) {
      return res.status(400).json({ error: "Profile must be configured first" });
    }

    // Extract keywords from job description if not provided
    let kws = keywords;
    if (!kws && job_description && mistralService) {
      kws = await mistralService.extractKeywords(job_description);
    }

    // Detect language and archetype for AI rewrite
    let language = "en";
    let archetype = null;
    if (job_description && mistralService) {
      language = await mistralService.detectLanguage(job_description);
      archetype = mistralService.detectArchetype(job_description);
    }

    const result = await cvGenerator.generate({
      profile,
      jobTitle: job_title || "",
      company: company || "",
      jobDescription: job_description || "",
      keywords: kws || [],
      aiRewrite: ai_rewrite !== false, // default true if job_description provided
      language,
      archetype,
    });

    // Save version
    if (job_id) {
      getDb()
        .prepare(
          `INSERT INTO cv_versions (job_id, filename, content_html, keywords, keyword_coverage, language, paper_format)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          Number(job_id),
          result.filename,
          result.html,
          JSON.stringify(kws || []),
          result.coverage || 0,
          result.language || "en",
          result.paper_format || "A4"
        );
    }

    res.json({
      filename: result.filename,
      pdf_path: result.pdfPath,
      keyword_coverage: result.coverage,
      ai_rewritten: result.ai_rewritten,
      language: result.language,
      paper_format: result.paper_format,
      keyword_injections: result.keyword_injections,
      positioning_note: result.positioning_note,
      competency_grid: result.competency_grid,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/cv/versions — list generated CV versions
router.get("/versions", (req, res) => {
  const { job_id } = req.query;
  let sql = `
    SELECT cv.*, j.title as job_title, j.company
    FROM cv_versions cv
    LEFT JOIN jobs j ON cv.job_id = j.id
  `;
  const params = [];

  if (job_id) {
    sql += " WHERE cv.job_id = ?";
    params.push(Number(job_id));
  }

  sql += " ORDER BY cv.created_at DESC LIMIT 50";
  const versions = getDb().prepare(sql).all(...params);
  res.json({ versions });
});

// GET /api/cv/download/:id — download a generated CV PDF
router.get("/download/:id", (req, res) => {
  const version = getDb()
    .prepare("SELECT * FROM cv_versions WHERE id = ?")
    .get(Number(req.params.id));

  if (!version) {
    return res.status(404).json({ error: "CV version not found" });
  }

  const pdfPath = path.join(
    __dirname, "..", "..", "data", "cvs", version.filename
  );

  res.download(pdfPath, version.filename, (err) => {
    if (err) {
      res.status(404).json({ error: "PDF file not found" });
    }
  });
});

// DELETE /api/cv/versions/:id — delete a CV version
router.delete("/versions/:id", (req, res) => {
  const result = getDb()
    .prepare("DELETE FROM cv_versions WHERE id = ?")
    .run(Number(req.params.id));
  if (result.changes === 0) {
    return res.status(404).json({ error: "CV version not found" });
  }
  res.json({ deleted: true });
});

module.exports = router;
