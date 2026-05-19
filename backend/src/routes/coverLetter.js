// ============================================================================
// Cover Letter Routes — Generate tailored cover letters via Mistral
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

// POST /api/cover-letter/generate — generate a cover letter for a job
router.post("/generate", async (req, res) => {
  const { job_id, job_title, company, description, tone, language } = req.body;

  if (!mistralService) {
    return res.status(503).json({ error: "Mistral service not available" });
  }

  try {
    const db = getDb();
    const profile = db.prepare("SELECT * FROM profiles WHERE id = 1").get();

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

    const result = await mistralService.generateCoverLetter({
      profile,
      jobTitle: title,
      company: comp,
      description: jobDesc,
      language: language || "",
      tone: tone || "professional",
    });

    // Get version number
    let version = 1;
    if (job_id) {
      const existing = db.prepare("SELECT MAX(version) as maxV FROM cover_letters WHERE job_id = ?").get(Number(job_id));
      if (existing && existing.maxV) version = existing.maxV + 1;
    }

    // Save to DB
    const ins = db.prepare(`
      INSERT INTO cover_letters (job_id, content, language, tone, version)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      job_id ? Number(job_id) : null,
      result.content || "",
      result.language || "en",
      tone || "professional",
      version
    );

    res.json({
      id: ins.lastInsertRowid,
      content: result.content,
      language: result.language,
      version,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/cover-letter/:jobId — get cover letters for a job
router.get("/:jobId", (req, res) => {
  const letters = getDb()
    .prepare("SELECT * FROM cover_letters WHERE job_id = ? ORDER BY version DESC")
    .all(Number(req.params.jobId));
  res.json({ cover_letters: letters });
});

// GET /api/cover-letter — list all cover letters
router.get("/", (_req, res) => {
  const letters = getDb()
    .prepare(`
      SELECT cl.*, j.title as job_title, j.company
      FROM cover_letters cl
      LEFT JOIN jobs j ON cl.job_id = j.id
      ORDER BY cl.created_at DESC LIMIT 50
    `)
    .all();
  res.json({ cover_letters: letters });
});

// DELETE /api/cover-letter/:id — delete a cover letter
router.delete("/:id", (req, res) => {
  const result = getDb()
    .prepare("DELETE FROM cover_letters WHERE id = ?")
    .run(Number(req.params.id));
  if (result.changes === 0) {
    return res.status(404).json({ error: "Cover letter not found" });
  }
  res.json({ deleted: true });
});

module.exports = router;
