// ============================================================================
// Tracker Routes — Application tracking & history
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

// GET /api/tracker — list all applications with job info
router.get("/", (req, res) => {
  const { status, method, limit = 100, offset = 0 } = req.query;
  let sql = `
    SELECT a.*, j.url, j.title, j.company, j.location, j.job_type, j.source
    FROM applications a
    JOIN jobs j ON a.job_id = j.id
    WHERE 1=1
  `;
  const params = [];

  if (status) {
    sql += " AND a.status = ?";
    params.push(status);
  }
  if (method) {
    sql += " AND a.method = ?";
    params.push(method);
  }

  sql += " ORDER BY a.applied_at DESC LIMIT ? OFFSET ?";
  params.push(Number(limit), Number(offset));

  const applications = getDb().prepare(sql).all(...params);
  res.json({ applications });
});

// GET /api/tracker/stats — application stats
router.get("/stats", (_req, res) => {
  const db = getDb();
  const total = db
    .prepare("SELECT COUNT(*) as count FROM applications")
    .get().count;
  const byStatus = db
    .prepare(
      "SELECT status, COUNT(*) as count FROM applications GROUP BY status"
    )
    .all();
  const byMethod = db
    .prepare(
      "SELECT method, COUNT(*) as count FROM applications GROUP BY method"
    )
    .all();
  const today = db
    .prepare(
      "SELECT COUNT(*) as count FROM applications WHERE date(applied_at) = date('now')"
    )
    .get().count;
  const thisWeek = db
    .prepare(
      "SELECT COUNT(*) as count FROM applications WHERE applied_at >= datetime('now', '-7 days')"
    )
    .get().count;

  res.json({ total, today, thisWeek, byStatus, byMethod });
});

// POST /api/tracker — record new application
router.post("/", (req, res) => {
  const { job_id, method, status, answers, cv_used, cover_letter } = req.body;

  if (!job_id) {
    return res.status(400).json({ error: "job_id is required" });
  }

  // Verify job exists
  const job = getDb().prepare("SELECT id FROM jobs WHERE id = ?").get(Number(job_id));
  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  const result = getDb()
    .prepare(
      `INSERT INTO applications (job_id, method, status, answers, cv_used, cover_letter)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(job_id),
      method || "easy_apply",
      status || "submitted",
      answers ? JSON.stringify(answers) : "{}",
      cv_used || "",
      cover_letter || ""
    );

  // Update job status to "applied"
  getDb()
    .prepare("UPDATE jobs SET status = 'applied', updated_at = datetime('now') WHERE id = ?")
    .run(Number(job_id));

  res.json({ id: result.lastInsertRowid });
});

// PUT /api/tracker/:id — update application status
router.put("/:id", (req, res) => {
  const { id } = req.params;
  const { status, error_reason } = req.body;
  const updates = [];
  const values = [];

  if (status) {
    updates.push("status = ?");
    values.push(status);
  }
  if (error_reason !== undefined) {
    updates.push("error_reason = ?");
    values.push(error_reason);
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: "Nothing to update" });
  }

  values.push(Number(id));
  const result = getDb()
    .prepare(`UPDATE applications SET ${updates.join(", ")} WHERE id = ?`)
    .run(...values);

  if (result.changes === 0) {
    return res.status(404).json({ error: "Application not found" });
  }

  const app = getDb()
    .prepare("SELECT * FROM applications WHERE id = ?")
    .get(Number(id));
  res.json(app);
});

// GET /api/tracker/history/:jobId — application history for a job
router.get("/history/:jobId", (req, res) => {
  const applications = getDb()
    .prepare(
      "SELECT * FROM applications WHERE job_id = ? ORDER BY applied_at DESC"
    )
    .all(Number(req.params.jobId));
  res.json({ applications });
});

// POST /api/tracker/session — start a new session
router.post("/session", (req, res) => {
  const { keywords, location } = req.body;
  const result = getDb()
    .prepare("INSERT INTO sessions (keywords, location) VALUES (?, ?)")
    .run(keywords || "", location || "");
  res.json({ session_id: result.lastInsertRowid });
});

// PUT /api/tracker/session/:id — end a session with stats
router.put("/session/:id", (req, res) => {
  const { jobs_found, jobs_applied, jobs_skipped, jobs_failed } = req.body;
  getDb()
    .prepare(
      `UPDATE sessions SET ended_at = datetime('now'),
       jobs_found = ?, jobs_applied = ?, jobs_skipped = ?, jobs_failed = ?
       WHERE id = ?`
    )
    .run(
      jobs_found || 0,
      jobs_applied || 0,
      jobs_skipped || 0,
      jobs_failed || 0,
      Number(req.params.id)
    );
  res.json({ updated: true });
});

// GET /api/tracker/sessions — list sessions
router.get("/sessions", (_req, res) => {
  const sessions = getDb()
    .prepare("SELECT * FROM sessions ORDER BY started_at DESC LIMIT 50")
    .all();
  res.json({ sessions });
});

module.exports = router;
