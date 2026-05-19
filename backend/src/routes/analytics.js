// ============================================================================
// Analytics Routes — Rejection pattern analysis, conversion funnel, insights
// career-ops style: meta-analysis of job search outcomes
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

// GET /api/analytics/funnel — conversion funnel analysis
router.get("/funnel", (_req, res) => {
  const db = getDb();

  const totalJobs = db.prepare("SELECT COUNT(*) as count FROM jobs").get().count;
  const evaluated = db.prepare("SELECT COUNT(*) as count FROM evaluations").get().count;
  const cvGenerated = db.prepare("SELECT COUNT(DISTINCT job_id) as count FROM cv_versions").get().count;
  const coverLetters = db.prepare("SELECT COUNT(DISTINCT job_id) as count FROM cover_letters").get().count;
  const applied = db.prepare("SELECT COUNT(*) as count FROM jobs WHERE status IN ('applied', 'interview', 'offer', 'rejected')").get().count;
  const interviews = db.prepare("SELECT COUNT(*) as count FROM jobs WHERE status = 'interview'").get().count;
  const offers = db.prepare("SELECT COUNT(*) as count FROM jobs WHERE status = 'offer'").get().count;
  const rejected = db.prepare("SELECT COUNT(*) as count FROM jobs WHERE status = 'rejected'").get().count;

  const funnel = [
    { stage: "discovered", count: totalJobs, rate: 100 },
    { stage: "evaluated", count: evaluated, rate: totalJobs ? Math.round(evaluated / totalJobs * 100) : 0 },
    { stage: "cv_generated", count: cvGenerated, rate: totalJobs ? Math.round(cvGenerated / totalJobs * 100) : 0 },
    { stage: "cover_letter", count: coverLetters, rate: totalJobs ? Math.round(coverLetters / totalJobs * 100) : 0 },
    { stage: "applied", count: applied, rate: totalJobs ? Math.round(applied / totalJobs * 100) : 0 },
    { stage: "interview", count: interviews, rate: applied ? Math.round(interviews / applied * 100) : 0 },
    { stage: "offer", count: offers, rate: interviews ? Math.round(offers / interviews * 100) : 0 },
    { stage: "rejected", count: rejected, rate: applied ? Math.round(rejected / applied * 100) : 0 },
  ];

  res.json({ funnel });
});

// GET /api/analytics/score-outcomes — correlation between evaluation score and outcome
router.get("/score-outcomes", (_req, res) => {
  const db = getDb();

  const rows = db.prepare(`
    SELECT j.status, e.score_weighted, e.role_archetype,
           e.cv_match_score, j.company, j.title
    FROM evaluations e
    JOIN jobs j ON e.job_id = j.id
    WHERE j.status IN ('applied', 'interview', 'offer', 'rejected', 'expired')
    ORDER BY e.score_weighted DESC
  `).all();

  // Group by outcome
  const buckets = { applied: [], interview: [], offer: [], rejected: [], expired: [] };
  for (const r of rows) {
    if (buckets[r.status]) buckets[r.status].push(r);
  }

  // Calculate avg scores per outcome
  const avgScores = {};
  for (const [status, items] of Object.entries(buckets)) {
    if (items.length === 0) { avgScores[status] = 0; continue; }
    avgScores[status] = Math.round(items.reduce((s, i) => s + (i.score_weighted || 0), 0) / items.length * 100) / 100;
  }

  res.json({
    total: rows.length,
    avg_scores_by_outcome: avgScores,
    distribution: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length])),
    details: rows.slice(0, 100),
  });
});

// GET /api/analytics/archetypes — archetype performance analysis
router.get("/archetypes", (_req, res) => {
  const db = getDb();

  const rows = db.prepare(`
    SELECT e.role_archetype, j.status, e.score_weighted, e.cv_match_score
    FROM evaluations e
    JOIN jobs j ON e.job_id = j.id
  `).all();

  const archetypes = {};
  for (const r of rows) {
    const arch = r.role_archetype || "unknown";
    if (!archetypes[arch]) {
      archetypes[arch] = { total: 0, applied: 0, interview: 0, offer: 0, rejected: 0, scores: [] };
    }
    archetypes[arch].total++;
    if (r.status in archetypes[arch]) archetypes[arch][r.status]++;
    archetypes[arch].scores.push(r.score_weighted || 0);
  }

  // Compute averages
  const result = {};
  for (const [arch, data] of Object.entries(archetypes)) {
    result[arch] = {
      ...data,
      avg_score: data.scores.length ? Math.round(data.scores.reduce((a, b) => a + b, 0) / data.scores.length * 100) / 100 : 0,
      conversion_rate: data.applied ? Math.round(data.interview / data.applied * 100) : 0,
    };
    delete result[arch].scores;
  }

  res.json({ archetypes: result });
});

// GET /api/analytics/blockers — top rejection/gap patterns
router.get("/blockers", (_req, res) => {
  const db = getDb();

  const rows = db.prepare(`
    SELECT e.gap_skills, e.matching_skills, e.role_archetype, j.status
    FROM evaluations e
    JOIN jobs j ON e.job_id = j.id
  `).all();

  // Count gap skill frequency
  const gapCounts = {};
  const matchCounts = {};

  for (const r of rows) {
    const gaps = JSON.parse(r.gap_skills || "[]");
    const matches = JSON.parse(r.matching_skills || "[]");
    const isRejected = r.status === "rejected";

    for (const g of gaps) {
      const key = (typeof g === "string" ? g : g.skill || g).toLowerCase().trim();
      if (!key) continue;
      if (!gapCounts[key]) gapCounts[key] = { total: 0, rejected: 0 };
      gapCounts[key].total++;
      if (isRejected) gapCounts[key].rejected++;
    }

    for (const m of matches) {
      const key = (typeof m === "string" ? m : m.skill || m).toLowerCase().trim();
      if (!key) continue;
      matchCounts[key] = (matchCounts[key] || 0) + 1;
    }
  }

  // Sort by frequency
  const topGaps = Object.entries(gapCounts)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 20)
    .map(([skill, data]) => ({ skill, ...data }));

  const topStrengths = Object.entries(matchCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([skill, count]) => ({ skill, count }));

  res.json({
    top_gap_skills: topGaps,
    top_strengths: topStrengths,
    total_evaluations: rows.length,
  });
});

// GET /api/analytics/tech-stacks — tech stack analysis
router.get("/tech-stacks", (_req, res) => {
  const db = getDb();

  const rows = db.prepare(`
    SELECT e.matching_skills, e.gap_skills, e.score_weighted, j.status
    FROM evaluations e
    JOIN jobs j ON e.job_id = j.id
  `).all();

  const techFreq = {};
  for (const r of rows) {
    const allSkills = [
      ...JSON.parse(r.matching_skills || "[]"),
      ...JSON.parse(r.gap_skills || "[]"),
    ];

    for (const s of allSkills) {
      const key = (typeof s === "string" ? s : s.skill || s).toLowerCase().trim();
      if (!key) continue;
      if (!techFreq[key]) techFreq[key] = { demand: 0, have: 0, gap: 0 };
      techFreq[key].demand++;
    }

    for (const m of JSON.parse(r.matching_skills || "[]")) {
      const key = (typeof m === "string" ? m : m.skill || m).toLowerCase().trim();
      if (key && techFreq[key]) techFreq[key].have++;
    }

    for (const g of JSON.parse(r.gap_skills || "[]")) {
      const key = (typeof g === "string" ? g : g.skill || g).toLowerCase().trim();
      if (key && techFreq[key]) techFreq[key].gap++;
    }
  }

  const stacks = Object.entries(techFreq)
    .sort((a, b) => b[1].demand - a[1].demand)
    .slice(0, 30)
    .map(([tech, data]) => ({
      tech,
      ...data,
      coverage: data.demand ? Math.round(data.have / data.demand * 100) : 0,
    }));

  res.json({ tech_stacks: stacks });
});

// GET /api/analytics/timeline — application activity over time
router.get("/timeline", (req, res) => {
  const { days = 30 } = req.query;
  const db = getDb();

  const rows = db.prepare(`
    SELECT date(created_at) as date, status, COUNT(*) as count
    FROM jobs
    WHERE created_at >= datetime('now', '-' || ? || ' days')
    GROUP BY date(created_at), status
    ORDER BY date(created_at)
  `).all(Number(days));

  // Pivot into daily summaries
  const timeline = {};
  for (const r of rows) {
    if (!timeline[r.date]) timeline[r.date] = { date: r.date, total: 0 };
    timeline[r.date][r.status] = r.count;
    timeline[r.date].total += r.count;
  }

  res.json({ timeline: Object.values(timeline), days: Number(days) });
});

module.exports = router;
