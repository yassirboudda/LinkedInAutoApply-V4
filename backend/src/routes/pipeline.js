// ============================================================================
// Pipeline Routes — Job URL inbox management
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

// GET /api/pipeline — list jobs with optional filters
router.get("/", (req, res) => {
  const { status, source, company, limit = 100, offset = 0 } = req.query;
  let sql = "SELECT * FROM jobs WHERE 1=1";
  const params = [];

  if (status) {
    sql += " AND status = ?";
    params.push(status);
  }
  if (source) {
    sql += " AND source = ?";
    params.push(source);
  }
  if (company) {
    sql += " AND company LIKE ?";
    params.push(`%${company}%`);
  }

  sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
  params.push(Number(limit), Number(offset));

  const jobs = getDb().prepare(sql).all(...params);
  const total = getDb()
    .prepare("SELECT COUNT(*) as count FROM jobs")
    .get().count;

  res.json({ jobs, total, limit: Number(limit), offset: Number(offset) });
});

// GET /api/pipeline/stats — pipeline summary
router.get("/stats", (_req, res) => {
  const db = getDb();
  const stats = db
    .prepare(
      `SELECT status, COUNT(*) as count FROM jobs GROUP BY status ORDER BY count DESC`
    )
    .all();
  const total = db.prepare("SELECT COUNT(*) as count FROM jobs").get().count;
  const today = db
    .prepare(
      "SELECT COUNT(*) as count FROM jobs WHERE date(created_at) = date('now')"
    )
    .get().count;
  res.json({ stats, total, today });
});

// POST /api/pipeline — add one or many job URLs
router.post("/", (req, res) => {
  const { urls, url, title, company, source, is_easy_apply } = req.body;
  const db = getDb();

  const insert = db.prepare(`
    INSERT OR IGNORE INTO jobs (url, title, company, source, is_easy_apply)
    VALUES (?, ?, ?, ?, ?)
  `);

  const inserted = [];
  const urlList = urls || (url ? [url] : []);

  const transaction = db.transaction(() => {
    for (const u of urlList) {
      const urlStr = typeof u === "string" ? u : u.url;
      const t = typeof u === "object" ? u.title || title || "" : title || "";
      const c =
        typeof u === "object" ? u.company || company || "" : company || "";
      const s =
        typeof u === "object" ? u.source || source || "linkedin" : source || "linkedin";
      const ea =
        typeof u === "object"
          ? u.is_easy_apply ? 1 : 0
          : is_easy_apply ? 1 : 0;

      const result = insert.run(urlStr, t, c, s, ea);
      if (result.changes > 0) {
        inserted.push({ id: result.lastInsertRowid, url: urlStr });
      }
    }
  });

  transaction();
  res.json({ inserted: inserted.length, jobs: inserted });
});

// PUT /api/pipeline/:id — update a job
router.put("/:id", (req, res) => {
  const { id } = req.params;
  const allowedFields = [
    "title", "company", "location", "job_type", "source",
    "description", "salary_range", "is_easy_apply", "status",
    "score", "tags", "notes",
  ];

  const updates = [];
  const values = [];

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates.push(`${field} = ?`);
      values.push(
        typeof req.body[field] === "object"
          ? JSON.stringify(req.body[field])
          : req.body[field]
      );
    }
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: "No valid fields to update" });
  }

  updates.push("updated_at = datetime('now')");
  values.push(Number(id));

  const result = getDb()
    .prepare(`UPDATE jobs SET ${updates.join(", ")} WHERE id = ?`)
    .run(...values);

  if (result.changes === 0) {
    return res.status(404).json({ error: "Job not found" });
  }

  const job = getDb().prepare("SELECT * FROM jobs WHERE id = ?").get(Number(id));
  res.json(job);
});

// DELETE /api/pipeline/:id — remove a job
router.delete("/:id", (req, res) => {
  const result = getDb()
    .prepare("DELETE FROM jobs WHERE id = ?")
    .run(Number(req.params.id));
  if (result.changes === 0) {
    return res.status(404).json({ error: "Job not found" });
  }
  res.json({ deleted: true });
});

// POST /api/pipeline/bulk-status — update status for multiple jobs
router.post("/bulk-status", (req, res) => {
  const { ids, status } = req.body;
  if (!Array.isArray(ids) || !status) {
    return res.status(400).json({ error: "ids (array) and status required" });
  }

  const db = getDb();
  const placeholders = ids.map(() => "?").join(",");
  const result = db
    .prepare(
      `UPDATE jobs SET status = ?, updated_at = datetime('now') WHERE id IN (${placeholders})`
    )
    .run(status, ...ids.map(Number));

  res.json({ updated: result.changes });
});

// ─── Pipeline Health Check ──────────────────────────────────────────
const CANONICAL_STATUSES = [
  "Evaluated", "Applied", "Responded", "Interview",
  "Offer", "Rejected", "Discarded", "SKIP", "pending",
];

// GET /api/pipeline/health — comprehensive pipeline health report
router.get("/health", (req, res) => {
  const db = getDb();
  const jobs = db.prepare("SELECT * FROM jobs").all();

  // 1. Duplicates (same title + company)
  const dupeMap = new Map();
  for (const j of jobs) {
    const key = `${(j.title || "").toLowerCase().trim()}|${(j.company || "").toLowerCase().trim()}`;
    if (!dupeMap.has(key)) dupeMap.set(key, []);
    dupeMap.get(key).push(j.id);
  }
  const duplicates = [...dupeMap.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([key, ids]) => ({ key, ids, count: ids.length }));

  // 2. Non-canonical statuses
  const statusCounts = {};
  const nonCanonical = [];
  for (const j of jobs) {
    const s = j.status || "pending";
    statusCounts[s] = (statusCounts[s] || 0) + 1;
    if (!CANONICAL_STATUSES.includes(s)) {
      nonCanonical.push({ id: j.id, title: j.title, status: s });
    }
  }

  // 3. Orphan evaluations (evaluation without a matching job)
  const evalJobIds = db.prepare("SELECT DISTINCT job_id FROM evaluations WHERE job_id IS NOT NULL").all().map(r => r.job_id);
  const jobIds = new Set(jobs.map(j => j.id));
  const orphanEvals = evalJobIds.filter(id => !jobIds.has(id));

  // 4. Stale jobs (no update in 30+ days)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString();
  const stale = jobs.filter(j => {
    const updated = j.updated_at || j.added_at || j.created_at;
    return updated && updated < thirtyDaysAgo && !["Rejected", "Discarded", "SKIP", "Offer"].includes(j.status);
  });

  // 5. Missing data
  const missingDescription = jobs.filter(j => !j.description || !j.description.trim()).length;
  const missingScore = jobs.filter(j => j.description && (!j.score || j.score === 0)).length;

  const issues = [];
  if (duplicates.length) issues.push(`${duplicates.length} duplicate job groups found`);
  if (nonCanonical.length) issues.push(`${nonCanonical.length} jobs with non-standard status`);
  if (orphanEvals.length) issues.push(`${orphanEvals.length} orphan evaluations`);
  if (stale.length) issues.push(`${stale.length} stale jobs (30+ days without update)`);
  if (missingDescription > 0) issues.push(`${missingDescription} jobs without descriptions`);
  if (missingScore > 0) issues.push(`${missingScore} jobs with descriptions but no score`);

  const health = issues.length === 0 ? "healthy" : issues.length <= 2 ? "fair" : "needs attention";

  res.json({
    health,
    total_jobs: jobs.length,
    status_distribution: statusCounts,
    issues,
    duplicates,
    non_canonical_statuses: nonCanonical,
    orphan_evaluations: orphanEvals,
    stale_jobs: stale.map(j => ({ id: j.id, title: j.title, company: j.company, status: j.status })),
    missing_description: missingDescription,
    missing_score: missingScore,
  });
});

// POST /api/pipeline/deduplicate — remove duplicate jobs (keep newest)
router.post("/deduplicate", (req, res) => {
  const db = getDb();
  const jobs = db.prepare("SELECT * FROM jobs ORDER BY id DESC").all();

  const seen = new Map();
  const toDelete = [];
  for (const j of jobs) {
    const key = `${(j.title || "").toLowerCase().trim()}|${(j.company || "").toLowerCase().trim()}`;
    if (seen.has(key)) {
      toDelete.push(j.id);
    } else {
      seen.set(key, j.id);
    }
  }

  if (toDelete.length > 0) {
    const placeholders = toDelete.map(() => "?").join(",");
    db.prepare(`DELETE FROM jobs WHERE id IN (${placeholders})`).run(...toDelete);
  }

  res.json({ removed: toDelete.length, remaining: jobs.length - toDelete.length });
});

// POST /api/pipeline/normalize-statuses — fix non-canonical statuses
router.post("/normalize-statuses", (req, res) => {
  const db = getDb();
  const statusMap = {
    "evaluated": "Evaluated",
    "applied": "Applied",
    "responded": "Responded",
    "interview": "Interview",
    "offer": "Offer",
    "rejected": "Rejected",
    "discarded": "Discarded",
    "skip": "SKIP",
    "skipped": "SKIP",
  };

  let fixed = 0;
  const jobs = db.prepare("SELECT id, status FROM jobs").all();
  for (const j of jobs) {
    const normalized = statusMap[(j.status || "").toLowerCase()];
    if (normalized && normalized !== j.status) {
      db.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(normalized, j.id);
      fixed++;
    }
  }

  res.json({ fixed });
});

module.exports = router;
