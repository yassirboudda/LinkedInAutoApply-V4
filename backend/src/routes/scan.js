// ============================================================================
// Scan Routes — Portal scanning & job discovery
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

let scanService;
try {
  scanService = require("../services/scanner");
} catch {
  scanService = null;
}

// POST /api/scan/run — scan configured portals for new jobs
router.post("/run", async (req, res) => {
  const { portal_ids, keywords } = req.body;

  if (!scanService) {
    return res.status(503).json({ error: "Scanner service not available" });
  }

  try {
    const db = getDb();
    let portals;
    if (portal_ids && Array.isArray(portal_ids)) {
      const placeholders = portal_ids.map(() => "?").join(",");
      portals = db.prepare(`SELECT * FROM portals WHERE id IN (${placeholders}) AND enabled = 1`).all(...portal_ids.map(Number));
    } else {
      portals = db.prepare("SELECT * FROM portals WHERE enabled = 1").all();
    }

    if (portals.length === 0) {
      return res.status(400).json({ error: "No enabled portals to scan. Add portals first." });
    }

    const results = await scanService.scanPortals(portals, keywords || []);

    // Deduplicate against existing jobs and scan history
    const newJobs = [];
    for (const job of results) {
      const existsJob = db.prepare("SELECT id FROM jobs WHERE url = ?").get(job.url);
      const existsScan = db.prepare("SELECT id FROM scan_history WHERE url = ?").get(job.url);

      if (!existsJob && !existsScan) {
        // Add to pipeline
        const ins = db.prepare("INSERT OR IGNORE INTO jobs (url, title, company, source) VALUES (?, ?, ?, ?)").run(job.url, job.title || "", job.company || "", job.source || "scan");
        if (ins.changes > 0) newJobs.push({ id: ins.lastInsertRowid, ...job });

        // Record in scan history
        db.prepare("INSERT INTO scan_history (portal_id, url, title) VALUES (?, ?, ?)").run(job.portal_id || null, job.url, job.title || "");
      }
    }

    // Update last_scanned for processed portals
    for (const portal of portals) {
      db.prepare("UPDATE portals SET last_scanned = datetime('now') WHERE id = ?").run(portal.id);
    }

    res.json({
      scanned_portals: portals.length,
      total_found: results.length,
      new_jobs: newJobs.length,
      duplicates_skipped: results.length - newJobs.length,
      jobs: newJobs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Portal CRUD ──────────────────────────────────────────────────────────────

// GET /api/scan/portals — list all portals
router.get("/portals", (_req, res) => {
  const portals = getDb().prepare("SELECT * FROM portals ORDER BY company").all();
  res.json({ portals });
});

// POST /api/scan/portals — add a new portal
router.post("/portals", (req, res) => {
  const { company, careers_url, api_type, api_url, keywords, title_filters } = req.body;
  if (!company) return res.status(400).json({ error: "company is required" });

  const result = getDb().prepare(`
    INSERT INTO portals (company, careers_url, api_type, api_url, keywords, title_filters)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    company,
    careers_url || "",
    api_type || "",
    api_url || "",
    JSON.stringify(keywords || []),
    JSON.stringify(title_filters || [])
  );

  res.json({ id: result.lastInsertRowid });
});

// POST /api/scan/portals/bulk — add multiple portals at once
router.post("/portals/bulk", (req, res) => {
  const { portals } = req.body;
  if (!Array.isArray(portals)) return res.status(400).json({ error: "portals array required" });

  const db = getDb();
  const ins = db.prepare(`
    INSERT OR IGNORE INTO portals (company, careers_url, api_type, api_url, keywords, title_filters)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  let added = 0;
  const transaction = db.transaction(() => {
    for (const p of portals) {
      const result = ins.run(
        p.company || "", p.careers_url || "", p.api_type || "", p.api_url || "",
        JSON.stringify(p.keywords || []), JSON.stringify(p.title_filters || [])
      );
      if (result.changes > 0) added++;
    }
  });

  transaction();
  res.json({ added, total: portals.length });
});

// PUT /api/scan/portals/:id — update a portal
router.put("/portals/:id", (req, res) => {
  const allowedFields = ["company", "careers_url", "api_type", "api_url", "keywords", "title_filters", "enabled"];
  const updates = [];
  const values = [];

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates.push(`${field} = ?`);
      values.push(typeof req.body[field] === "object" ? JSON.stringify(req.body[field]) : req.body[field]);
    }
  }

  if (updates.length === 0) return res.status(400).json({ error: "Nothing to update" });

  values.push(Number(req.params.id));
  const result = getDb().prepare(`UPDATE portals SET ${updates.join(", ")} WHERE id = ?`).run(...values);

  if (result.changes === 0) return res.status(404).json({ error: "Portal not found" });

  const portal = getDb().prepare("SELECT * FROM portals WHERE id = ?").get(Number(req.params.id));
  res.json(portal);
});

// DELETE /api/scan/portals/:id — delete a portal
router.delete("/portals/:id", (req, res) => {
  const result = getDb().prepare("DELETE FROM portals WHERE id = ?").run(Number(req.params.id));
  if (result.changes === 0) return res.status(404).json({ error: "Portal not found" });
  res.json({ deleted: true });
});

// GET /api/scan/history — scan history
router.get("/history", (req, res) => {
  const { limit = 100 } = req.query;
  const history = getDb().prepare(`
    SELECT sh.*, p.company as portal_company
    FROM scan_history sh
    LEFT JOIN portals p ON sh.portal_id = p.id
    ORDER BY sh.found_at DESC LIMIT ?
  `).all(Number(limit));

  res.json({ history });
});

// POST /api/scan/liveness — check if URLs are still live
// Set deep=true in body for Puppeteer-based content analysis
router.post("/liveness", async (req, res) => {
  const { urls, deep } = req.body;
  if (!Array.isArray(urls)) return res.status(400).json({ error: "urls array required" });

  if (!scanService) {
    return res.status(503).json({ error: "Scanner service not available" });
  }

  try {
    const results = await scanService.checkLiveness(urls, { deep: !!deep });

    // Also update status in jobs table if a job is dead
    const db = getDb();
    for (const r of results) {
      if (!r.live) {
        db.prepare("UPDATE jobs SET status = 'expired', updated_at = datetime('now') WHERE url = ? AND status != 'expired'").run(r.url);
      }
    }

    res.json({
      checked: results.length,
      live: results.filter(r => r.live).length,
      dead: results.filter(r => !r.live).length,
      results,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/scan/seed — seed portals from the default portals.json config
router.post("/seed", (_req, res) => {
  const path = require("path");
  const fs = require("fs");
  const configPath = path.join(__dirname, "../../portals.json");

  if (!fs.existsSync(configPath)) {
    return res.status(404).json({ error: "portals.json config not found" });
  }

  try {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const portals = config.portals || [];
    const db = getDb();
    const ins = db.prepare(`
      INSERT OR IGNORE INTO portals (company, careers_url, api_type, api_url, title_filters)
      VALUES (?, ?, ?, ?, ?)
    `);
    let added = 0;
    const transaction = db.transaction(() => {
      for (const p of portals) {
        const result = ins.run(p.company, p.careers_url || "", p.api_type || "", p.api_url || "", p.title_filters || "");
        if (result.changes > 0) added++;
      }
    });
    transaction();
    res.json({ added, total: portals.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
