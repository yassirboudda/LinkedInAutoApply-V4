// ============================================================================
// Outreach Routes — LinkedIn connection request message generation
// career-ops style: 3 message variants per target role (manager/recruiter/peer)
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

let mistralService;
try { mistralService = require("../services/mistral"); } catch { mistralService = null; }

// POST /api/outreach/generate — generate outreach messages for a job
router.post("/generate", async (req, res) => {
  const { job_id, job_title, company, job_description, target_role } = req.body;

  if (!mistralService) {
    return res.status(503).json({ error: "Mistral service not available" });
  }
  if (!job_title && !job_id) {
    return res.status(400).json({ error: "job_title or job_id required" });
  }

  try {
    const db = getDb();
    const profile = db.prepare("SELECT * FROM profiles WHERE id = 1").get();
    if (!profile) return res.status(400).json({ error: "Profile required" });

    let title = job_title || "";
    let comp = company || "";
    let desc = job_description || "";

    // Load from job if job_id provided
    if (job_id) {
      const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(Number(job_id));
      if (job) {
        title = title || job.title;
        comp = comp || job.company;
        desc = desc || job.description;
      }
    }

    const messages = await mistralService.generateLinkedInOutreach({
      profile, jobTitle: title, company: comp,
      jobDescription: desc, targetRole: target_role,
    });

    // Save to outreach_messages table
    const ins = db.prepare(
      `INSERT INTO outreach_messages (job_id, target_role, message_variant, message_text)
       VALUES (?, ?, ?, ?)`
    );

    const saved = [];
    if (Array.isArray(messages)) {
      for (const msg of messages) {
        const result = ins.run(
          job_id ? Number(job_id) : null,
          msg.target || "general",
          msg.variant || "default",
          msg.text || msg.message || ""
        );
        saved.push({ id: result.lastInsertRowid, ...msg });
      }
    }

    res.json({ messages: saved, count: saved.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/outreach — list saved outreach messages
router.get("/", (req, res) => {
  const { job_id, limit = 50 } = req.query;
  const db = getDb();

  let rows;
  if (job_id) {
    rows = db.prepare(
      `SELECT om.*, j.title as job_title, j.company
       FROM outreach_messages om LEFT JOIN jobs j ON om.job_id = j.id
       WHERE om.job_id = ? ORDER BY om.created_at DESC LIMIT ?`
    ).all(Number(job_id), Number(limit));
  } else {
    rows = db.prepare(
      `SELECT om.*, j.title as job_title, j.company
       FROM outreach_messages om LEFT JOIN jobs j ON om.job_id = j.id
       ORDER BY om.created_at DESC LIMIT ?`
    ).all(Number(limit));
  }

  res.json({ messages: rows });
});

// DELETE /api/outreach/:id
router.delete("/:id", (req, res) => {
  const result = getDb().prepare("DELETE FROM outreach_messages WHERE id = ?").run(Number(req.params.id));
  if (result.changes === 0) return res.status(404).json({ error: "Not found" });
  res.json({ deleted: true });
});

module.exports = router;
