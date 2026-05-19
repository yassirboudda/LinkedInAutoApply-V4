// ============================================================================
// Auto-Pipeline Route — One-shot: evaluate → CV → cover letter → draft answers
// career-ops style: paste a JD/URL and get everything generated in one action
// ============================================================================

const express = require("express");
const router = express.Router();
const { getDb } = require("../models/database");

let mistralService, cvGenerator;
try { mistralService = require("../services/mistral"); } catch { mistralService = null; }
try { cvGenerator = require("../services/cvGenerator"); } catch { cvGenerator = null; }

// POST /api/auto-pipeline — run the full pipeline for a job
router.post("/", async (req, res) => {
  const { url, job_title, company, description, skip_cv, skip_cover_letter, skip_answers } = req.body;

  if (!description) {
    return res.status(400).json({ error: "Job description is required" });
  }
  if (!mistralService) {
    return res.status(503).json({ error: "Mistral service not available" });
  }

  const results = { steps: [], errors: [] };

  try {
    const db = getDb();
    const profile = db.prepare("SELECT * FROM profiles WHERE id = 1").get();
    if (!profile || !profile.full_name) {
      return res.status(400).json({ error: "Profile must be configured first" });
    }

    const title = job_title || "";
    const comp = company || "";

    // ── Step 1: Create or find job in pipeline ──
    let jobId;
    if (url) {
      const existing = db.prepare("SELECT id FROM jobs WHERE url = ?").get(url);
      if (existing) {
        jobId = existing.id;
      } else {
        const ins = db.prepare(
          "INSERT INTO jobs (url, title, company, description) VALUES (?, ?, ?, ?)"
        ).run(url, title, comp, description);
        jobId = ins.lastInsertRowid;
      }
    } else {
      const fakeUrl = `manual://${comp.replace(/\s+/g, "-")}/${Date.now()}`;
      const ins = db.prepare(
        "INSERT INTO jobs (url, title, company, description, source) VALUES (?, ?, ?, ?, 'manual')"
      ).run(fakeUrl, title, comp, description);
      jobId = ins.lastInsertRowid;
    }
    results.job_id = jobId;
    results.steps.push("job_created");

    // ── Step 2: Evaluate the job ──
    let evaluation;
    try {
      evaluation = await mistralService.evaluateJob({
        jobTitle: title, company: comp, description, profile,
      });
      results.evaluation = {
        weighted_score: evaluation.weighted_score,
        archetype: evaluation.archetype,
        cv_match_score: evaluation.cv_match_score,
        gap_skills: evaluation.gap_skills,
        positioning: evaluation.positioning,
      };
      results.steps.push("evaluated");

      // Store evaluation
      const scores = evaluation.scores || {};
      db.prepare(`
        INSERT INTO evaluations (
          job_id, role_archetype, role_domain, role_seniority, role_summary,
          cv_match_score, matching_skills, gap_skills, gap_mitigation,
          level_strategy, positioning, salary_estimated_range,
          cv_changes, interview_focus,
          score_cv_match, score_north_star, score_level, score_compensation,
          score_growth, score_remote, score_reputation, score_tech_stack,
          score_speed, score_culture, score_weighted, language
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        jobId,
        evaluation.archetype?.id || "", evaluation.role_domain || "",
        evaluation.role_seniority || "", evaluation.role_summary || "",
        evaluation.cv_match_score || 0,
        JSON.stringify(evaluation.matching_skills || []),
        JSON.stringify(evaluation.gap_skills || []),
        evaluation.gap_mitigation || "",
        evaluation.level_strategy || "", evaluation.positioning || "",
        evaluation.salary_estimated_range || "",
        JSON.stringify(evaluation.cv_changes || []),
        evaluation.interview_focus || "",
        scores.cv_match || 0, scores.north_star || 0, scores.level || 0,
        scores.compensation || 0, scores.growth || 0, scores.remote || 0,
        scores.reputation || 0, scores.tech_stack || 0, scores.speed || 0,
        scores.culture || 0, evaluation.weighted_score || 0,
        evaluation.language || "en"
      );

      // Update job
      db.prepare(
        "UPDATE jobs SET status = 'evaluated', score = ?, detected_language = ?, detected_archetype = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(evaluation.weighted_score || 0, evaluation.language || "", evaluation.archetype?.id || "", jobId);

    } catch (err) {
      results.errors.push({ step: "evaluate", error: err.message });
    }

    // ── Step 3: Generate tailored CV ──
    if (!skip_cv && cvGenerator) {
      try {
        const keywords = await mistralService.extractKeywords(description);
        const language = evaluation?.language || await mistralService.detectLanguage(description);
        const archetype = evaluation?.archetype || mistralService.detectArchetype(description);

        const cvResult = await cvGenerator.generate({
          profile, jobTitle: title, company: comp, jobDescription: description,
          keywords, aiRewrite: true, language, archetype,
        });

        db.prepare(
          `INSERT INTO cv_versions (job_id, filename, content_html, keywords, keyword_coverage, language, paper_format)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(jobId, cvResult.filename, cvResult.html, JSON.stringify(keywords), cvResult.coverage, cvResult.language, cvResult.paper_format);

        results.cv = {
          filename: cvResult.filename,
          coverage: cvResult.coverage,
          ai_rewritten: cvResult.ai_rewritten,
          positioning_note: cvResult.positioning_note,
        };
        results.steps.push("cv_generated");
      } catch (err) {
        results.errors.push({ step: "cv", error: err.message });
      }
    }

    // ── Step 4: Generate cover letter ──
    if (!skip_cover_letter) {
      try {
        const clResult = await mistralService.generateCoverLetter({
          profile, jobTitle: title, company: comp, description,
          language: evaluation?.language, tone: "professional",
        });

        db.prepare(
          "INSERT INTO cover_letters (job_id, content, language, tone) VALUES (?, ?, ?, ?)"
        ).run(jobId, clResult.content, clResult.language, "professional");

        results.cover_letter = { language: clResult.language, length: clResult.content?.length || 0 };
        results.steps.push("cover_letter_generated");
      } catch (err) {
        results.errors.push({ step: "cover_letter", error: err.message });
      }
    }

    // ── Step 5: Draft answers (Section G) for high-scoring jobs ──
    const score = evaluation?.weighted_score || 0;
    if (!skip_answers && score >= 3.75) {
      try {
        const commonFields = [
          { name: "why_interested", label: "Why are you interested in this role?", type: "textarea" },
          { name: "relevant_experience", label: "Describe your relevant experience", type: "textarea" },
          { name: "salary_expectations", label: "What are your salary expectations?", type: "text" },
          { name: "start_date", label: "When can you start?", type: "text" },
          { name: "work_authorization", label: "Are you authorized to work in this country?", type: "text" },
        ];

        const answers = await mistralService.generateFormAnswers({
          fields: commonFields, profile, jobDescription: description,
          jobTitle: title, company: comp,
        });

        results.draft_answers = answers;
        results.steps.push("answers_drafted");
      } catch (err) {
        results.errors.push({ step: "answers", error: err.message });
      }
    }

    results.success = results.errors.length === 0;
    res.json(results);

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
