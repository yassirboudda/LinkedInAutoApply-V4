// ============================================================================
// Profile Routes — Extended candidate profile management
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

// GET /api/profile — get current profile
router.get("/", (_req, res) => {
  const profile = getDb().prepare("SELECT * FROM profiles WHERE id = 1").get();
  if (profile) {
    // Parse JSON fields
    try { profile.superpowers = JSON.parse(profile.superpowers || "[]"); } catch { profile.superpowers = []; }
    try { profile.proof_points = JSON.parse(profile.proof_points || "[]"); } catch { profile.proof_points = []; }
    try { profile.target_roles = JSON.parse(profile.target_roles || "[]"); } catch { profile.target_roles = []; }
    try { profile.archetypes = JSON.parse(profile.archetypes || "[]"); } catch { profile.archetypes = []; }
    try { profile.negotiation_scripts = JSON.parse(profile.negotiation_scripts || "{}"); } catch { profile.negotiation_scripts = {}; }
  }
  res.json(profile || {});
});

// PUT /api/profile — update profile
router.put("/", (req, res) => {
  const allowedFields = [
    "full_name", "email", "phone", "linkedin", "location", "title",
    "experience", "skills", "education", "languages", "availability",
    "salary_expectation", "salary_min", "salary_currency",
    "cv_text", "cover_letter_template", "mistral_api_key",
    // Extended fields
    "portfolio", "github", "headline", "exit_narrative",
    "superpowers", "proof_points", "target_roles", "archetypes",
    "location_flexibility", "visa_status", "negotiation_scripts",
  ];

  const updates = [];
  const values = [];

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates.push(`${field} = ?`);
      const val = req.body[field];
      values.push(typeof val === "object" ? JSON.stringify(val) : val);
    }
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: "No valid fields to update" });
  }

  updates.push("updated_at = datetime('now')");

  getDb()
    .prepare(`UPDATE profiles SET ${updates.join(", ")} WHERE id = 1`)
    .run(...values);

  const profile = getDb().prepare("SELECT * FROM profiles WHERE id = 1").get();
  res.json(profile);
});

// POST /api/profile/sync — sync profile from extension settings
router.post("/sync", (req, res) => {
  const { settings } = req.body;
  if (!settings) {
    return res.status(400).json({ error: "settings object required" });
  }

  const db = getDb();
  db.prepare(
    `UPDATE profiles SET
      full_name = ?, email = ?, phone = ?, linkedin = ?,
      location = ?, title = ?, experience = ?, skills = ?,
      education = ?, languages = ?, mistral_api_key = ?,
      headline = ?, portfolio = ?, github = ?,
      salary_expectation = ?, availability = ?,
      updated_at = datetime('now')
    WHERE id = 1`
  ).run(
    settings.full_name || settings.firstName + " " + (settings.lastName || ""),
    settings.email || "",
    settings.phone || "",
    settings.linkedin || "",
    settings.city || settings.location || "",
    settings.title || "",
    settings.experience || "",
    settings.skills || settings.stack || "",
    settings.education || "",
    settings.languages || "",
    settings.apiKey || "",
    settings.headline || "",
    settings.portfolio || "",
    settings.github || "",
    settings.salaryExpectation || settings.salary_expectation || "",
    settings.availability || ""
  );

  res.json({ synced: true });
});

// GET /api/profile/archetypes — get available archetypes
router.get("/archetypes", (_req, res) => {
  try {
    const { ARCHETYPES } = require("../services/mistral");
    res.json({ archetypes: ARCHETYPES });
  } catch {
    res.json({ archetypes: [] });
  }
});

module.exports = router;
