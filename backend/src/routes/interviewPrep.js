// ============================================================================
// Interview Prep Routes — Generate interview preparation materials via Mistral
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

// POST /api/interview-prep/generate — generate interview prep for a job
router.post("/generate", async (req, res) => {
  const { job_id, job_title, company, description } = req.body;

  if (!mistralService) {
    return res.status(503).json({ error: "Mistral service not available" });
  }

  try {
    const db = getDb();
    const profile = db.prepare("SELECT * FROM profiles WHERE id = 1").get();

    let jobDesc = description || "";
    let title = job_title || "";
    let comp = company || "";
    let evaluation = null;

    if (job_id) {
      const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(Number(job_id));
      if (job) {
        jobDesc = jobDesc || job.description;
        title = title || job.title;
        comp = comp || job.company;
      }

      // Load evaluation if exists
      evaluation = db.prepare("SELECT * FROM evaluations WHERE job_id = ? ORDER BY created_at DESC LIMIT 1").get(Number(job_id));
    }

    const result = await mistralService.generateInterviewPrep({
      profile,
      jobTitle: title,
      company: comp,
      description: jobDesc,
      evaluation,
    });

    // Save to DB
    const ins = db.prepare(`
      INSERT INTO interview_prep (
        job_id, company_research, process_overview, rounds,
        technical_questions, behavioral_questions, role_specific_questions,
        red_flag_questions, tech_prep_checklist
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      job_id ? Number(job_id) : null,
      result.company_research || "",
      result.process_overview || "",
      JSON.stringify(result.rounds || []),
      JSON.stringify(result.technical_questions || []),
      JSON.stringify(result.behavioral_questions || []),
      JSON.stringify(result.role_specific_questions || []),
      JSON.stringify(result.red_flag_questions || []),
      JSON.stringify(result.tech_prep_checklist || [])
    );

    res.json({ id: ins.lastInsertRowid, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/interview-prep/:jobId — get interview prep for a job
router.get("/:jobId", (req, res) => {
  const preps = getDb()
    .prepare("SELECT * FROM interview_prep WHERE job_id = ? ORDER BY created_at DESC")
    .all(Number(req.params.jobId));

  // Parse JSON fields
  const parsed = preps.map(p => ({
    ...p,
    rounds: JSON.parse(p.rounds || "[]"),
    technical_questions: JSON.parse(p.technical_questions || "[]"),
    behavioral_questions: JSON.parse(p.behavioral_questions || "[]"),
    role_specific_questions: JSON.parse(p.role_specific_questions || "[]"),
    red_flag_questions: JSON.parse(p.red_flag_questions || "[]"),
    tech_prep_checklist: JSON.parse(p.tech_prep_checklist || "[]"),
  }));

  res.json({ interview_preps: parsed });
});

// DELETE /api/interview-prep/:id — delete interview prep
router.delete("/:id", (req, res) => {
  const result = getDb()
    .prepare("DELETE FROM interview_prep WHERE id = ?")
    .run(Number(req.params.id));
  if (result.changes === 0) {
    return res.status(404).json({ error: "Interview prep not found" });
  }
  res.json({ deleted: true });
});

module.exports = router;
