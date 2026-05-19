// ============================================================================
// Story Bank Routes — Persistent STAR+Reflection stories for interviews
// career-ops style: build a repertoire of stories mapped to competencies
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

// GET /api/stories — list all stories
router.get("/", (req, res) => {
  const { competency, limit = 50 } = req.query;
  const db = getDb();

  let rows;
  if (competency) {
    rows = db.prepare(
      `SELECT * FROM story_bank WHERE competencies LIKE ? ORDER BY updated_at DESC LIMIT ?`
    ).all(`%${competency}%`, Number(limit));
  } else {
    rows = db.prepare("SELECT * FROM story_bank ORDER BY updated_at DESC LIMIT ?").all(Number(limit));
  }

  // Parse JSON fields
  const stories = rows.map(r => ({
    ...r,
    competencies: JSON.parse(r.competencies || "[]"),
    tags: JSON.parse(r.tags || "[]"),
  }));

  res.json({ stories, count: stories.length });
});

// GET /api/stories/:id — get a single story
router.get("/:id", (req, res) => {
  const story = getDb().prepare("SELECT * FROM story_bank WHERE id = ?").get(Number(req.params.id));
  if (!story) return res.status(404).json({ error: "Story not found" });

  story.competencies = JSON.parse(story.competencies || "[]");
  story.tags = JSON.parse(story.tags || "[]");
  res.json(story);
});

// POST /api/stories — create a new story
router.post("/", (req, res) => {
  const { title, situation, task, action, result, reflection, competencies, tags } = req.body;

  if (!title) return res.status(400).json({ error: "title is required" });
  if (!situation || !action || !result) {
    return res.status(400).json({ error: "situation, action, and result are required (STAR format)" });
  }

  const db = getDb();
  const ins = db.prepare(`
    INSERT INTO story_bank (title, situation, task, action, result, reflection, competencies, tags)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    title,
    situation,
    task || "",
    action,
    result,
    reflection || "",
    JSON.stringify(competencies || []),
    JSON.stringify(tags || [])
  );

  res.json({ id: ins.lastInsertRowid });
});

// PUT /api/stories/:id — update a story
router.put("/:id", (req, res) => {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM story_bank WHERE id = ?").get(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: "Story not found" });

  const fields = ["title", "situation", "task", "action", "result", "reflection", "competencies", "tags"];
  const updates = [];
  const values = [];

  for (const field of fields) {
    if (req.body[field] !== undefined) {
      updates.push(`${field} = ?`);
      values.push(Array.isArray(req.body[field]) ? JSON.stringify(req.body[field]) : req.body[field]);
    }
  }

  if (updates.length === 0) return res.status(400).json({ error: "Nothing to update" });

  updates.push("updated_at = datetime('now')");
  values.push(Number(req.params.id));

  db.prepare(`UPDATE story_bank SET ${updates.join(", ")} WHERE id = ?`).run(...values);

  const updated = db.prepare("SELECT * FROM story_bank WHERE id = ?").get(Number(req.params.id));
  updated.competencies = JSON.parse(updated.competencies || "[]");
  updated.tags = JSON.parse(updated.tags || "[]");
  res.json(updated);
});

// DELETE /api/stories/:id
router.delete("/:id", (req, res) => {
  const result = getDb().prepare("DELETE FROM story_bank WHERE id = ?").run(Number(req.params.id));
  if (result.changes === 0) return res.status(404).json({ error: "Story not found" });
  res.json({ deleted: true });
});

// POST /api/stories/match — find stories matching a job evaluation
router.post("/match", (req, res) => {
  const { competencies, keywords } = req.body;
  if (!competencies && !keywords) return res.status(400).json({ error: "competencies or keywords required" });

  const db = getDb();
  const allStories = db.prepare("SELECT * FROM story_bank").all();

  const searchTerms = [
    ...(competencies || []).map(c => c.toLowerCase()),
    ...(keywords || []).map(k => k.toLowerCase()),
  ];

  // Score each story by relevance
  const scored = allStories.map(story => {
    const storyComp = JSON.parse(story.competencies || "[]").map(c => c.toLowerCase());
    const storyTags = JSON.parse(story.tags || "[]").map(t => t.toLowerCase());
    const storyText = `${story.title} ${story.situation} ${story.action} ${story.result}`.toLowerCase();

    let score = 0;
    for (const term of searchTerms) {
      if (storyComp.includes(term)) score += 3;
      if (storyTags.includes(term)) score += 2;
      if (storyText.includes(term)) score += 1;
    }

    return { ...story, relevance_score: score, competencies: JSON.parse(story.competencies || "[]"), tags: JSON.parse(story.tags || "[]") };
  });

  const matches = scored.filter(s => s.relevance_score > 0).sort((a, b) => b.relevance_score - a.relevance_score);

  res.json({ matches, count: matches.length });
});

module.exports = router;
