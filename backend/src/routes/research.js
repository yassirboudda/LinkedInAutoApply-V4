// ============================================================================
// Research Routes — Deep company research using AI
// career-ops style: 6-axis company analysis for interview preparation
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

let mistralService;
try { mistralService = require("../services/mistral"); } catch { mistralService = null; }

// POST /api/research/company — run deep company research
router.post("/company", async (req, res) => {
  const { company, job_title, job_description, job_id } = req.body;

  if (!company) return res.status(400).json({ error: "company is required" });
  if (!mistralService) return res.status(503).json({ error: "Mistral service not available" });

  try {
    const db = getDb();

    // Check cache (reuse if <7 days old)
    const cached = db.prepare(
      `SELECT * FROM company_research WHERE company = ? AND created_at > datetime('now', '-7 days') ORDER BY created_at DESC LIMIT 1`
    ).get(company);

    if (cached) {
      return res.json({
        ...JSON.parse(cached.research_data),
        cached: true,
        research_id: cached.id,
        cached_at: cached.created_at,
      });
    }

    // Get job context
    let title = job_title || "";
    let desc = job_description || "";
    if (job_id) {
      const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(Number(job_id));
      if (job) {
        title = title || job.title;
        desc = desc || job.description;
      }
    }

    const research = await mistralService.deepCompanyResearch({
      company, jobTitle: title, jobDescription: desc,
    });

    // Cache result
    const ins = db.prepare(
      `INSERT INTO company_research (company, job_id, research_data) VALUES (?, ?, ?)`
    ).run(company, job_id ? Number(job_id) : null, JSON.stringify(research));

    res.json({ ...research, cached: false, research_id: ins.lastInsertRowid });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/research — list all cached research
router.get("/", (req, res) => {
  const { limit = 20 } = req.query;
  const db = getDb();

  const rows = db.prepare(
    `SELECT id, company, job_id, created_at FROM company_research ORDER BY created_at DESC LIMIT ?`
  ).all(Number(limit));

  res.json({ research: rows });
});

// GET /api/research/:id — get specific research
router.get("/:id", (req, res) => {
  const row = getDb().prepare("SELECT * FROM company_research WHERE id = ?").get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "Research not found" });

  res.json({ ...JSON.parse(row.research_data), research_id: row.id, created_at: row.created_at });
});

// DELETE /api/research/:id
router.delete("/:id", (req, res) => {
  const result = getDb().prepare("DELETE FROM company_research WHERE id = ?").run(Number(req.params.id));
  if (result.changes === 0) return res.status(404).json({ error: "Not found" });
  res.json({ deleted: true });
});

module.exports = router;
