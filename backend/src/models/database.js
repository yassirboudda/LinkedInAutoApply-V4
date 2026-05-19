// ============================================================================
// Database — SQLite via better-sqlite3
// Tables: jobs, applications, profiles, evaluations, cover_letters,
//         interview_prep, portals, form_cache, cv_versions, sessions, scan_history
// ============================================================================

const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const DB_PATH = path.join(__dirname, "..", "..", "data", "autoapply.db");

let db;

function getDb() {
  if (!db) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
  }
  return db;
}

function initDatabase() {
  const conn = getDb();

  conn.exec(`
    -- Profile: user's candidate info (single row, extended with archetypes & narrative)
    CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      full_name TEXT DEFAULT '',
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      linkedin TEXT DEFAULT '',
      location TEXT DEFAULT '',
      title TEXT DEFAULT '',
      experience TEXT DEFAULT '',
      skills TEXT DEFAULT '',
      education TEXT DEFAULT '',
      languages TEXT DEFAULT '',
      availability TEXT DEFAULT '',
      salary_expectation TEXT DEFAULT '',
      salary_min TEXT DEFAULT '',
      salary_currency TEXT DEFAULT 'EUR',
      cv_text TEXT DEFAULT '',
      cover_letter_template TEXT DEFAULT '',
      mistral_api_key TEXT DEFAULT '',
      -- Extended fields (career-ops style)
      portfolio TEXT DEFAULT '',
      github TEXT DEFAULT '',
      headline TEXT DEFAULT '',
      exit_narrative TEXT DEFAULT '',
      superpowers TEXT DEFAULT '[]',
      proof_points TEXT DEFAULT '[]',
      target_roles TEXT DEFAULT '[]',
      archetypes TEXT DEFAULT '[]',
      location_flexibility TEXT DEFAULT '',
      visa_status TEXT DEFAULT '',
      negotiation_scripts TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    -- Jobs: discovered job postings (pipeline inbox)
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT UNIQUE NOT NULL,
      title TEXT DEFAULT '',
      company TEXT DEFAULT '',
      location TEXT DEFAULT '',
      job_type TEXT DEFAULT '',
      source TEXT DEFAULT 'linkedin',
      description TEXT DEFAULT '',
      salary_range TEXT DEFAULT '',
      is_easy_apply INTEGER DEFAULT 0,
      status TEXT DEFAULT 'pending' CHECK (status IN (
        'pending', 'evaluated', 'applied', 'responded',
        'interview', 'offer', 'rejected', 'discarded', 'skipped'
      )),
      score REAL DEFAULT 0,
      detected_language TEXT DEFAULT '',
      detected_archetype TEXT DEFAULT '',
      tags TEXT DEFAULT '[]',
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    -- Applications: tracks each apply attempt
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      method TEXT DEFAULT 'easy_apply' CHECK (method IN ('easy_apply', 'external', 'email', 'manual')),
      status TEXT DEFAULT 'submitted' CHECK (status IN (
        'submitted', 'in_progress', 'failed', 'success'
      )),
      answers TEXT DEFAULT '{}',
      cv_used TEXT DEFAULT '',
      cover_letter TEXT DEFAULT '',
      error_reason TEXT DEFAULT '',
      error_category TEXT DEFAULT '',
      screenshot_path TEXT DEFAULT '',
      applied_at TEXT DEFAULT (datetime('now'))
    );

    -- Evaluations: structured A-F block evaluations for jobs
    CREATE TABLE IF NOT EXISTS evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      -- Block A: Role Summary
      role_archetype TEXT DEFAULT '',
      role_domain TEXT DEFAULT '',
      role_seniority TEXT DEFAULT '',
      role_summary TEXT DEFAULT '',
      -- Block B: CV Match
      cv_match_score REAL DEFAULT 0,
      matching_skills TEXT DEFAULT '[]',
      gap_skills TEXT DEFAULT '[]',
      gap_mitigation TEXT DEFAULT '',
      -- Block C: Level Strategy
      level_strategy TEXT DEFAULT '',
      positioning TEXT DEFAULT '',
      -- Block D: Compensation
      salary_research TEXT DEFAULT '',
      salary_estimated_range TEXT DEFAULT '',
      -- Block E: Personalization Plan
      cv_changes TEXT DEFAULT '[]',
      linkedin_changes TEXT DEFAULT '[]',
      -- Block F: Interview Prep
      star_stories TEXT DEFAULT '[]',
      interview_focus TEXT DEFAULT '',
      -- Scoring (10 dimensions, 1-5 each)
      score_cv_match REAL DEFAULT 0,
      score_north_star REAL DEFAULT 0,
      score_level REAL DEFAULT 0,
      score_compensation REAL DEFAULT 0,
      score_growth REAL DEFAULT 0,
      score_remote REAL DEFAULT 0,
      score_reputation REAL DEFAULT 0,
      score_tech_stack REAL DEFAULT 0,
      score_speed REAL DEFAULT 0,
      score_culture REAL DEFAULT 0,
      score_weighted REAL DEFAULT 0,
      -- Full report markdown
      report_markdown TEXT DEFAULT '',
      language TEXT DEFAULT 'en',
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Cover Letters: generated cover letters for jobs
    CREATE TABLE IF NOT EXISTS cover_letters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
      content TEXT NOT NULL DEFAULT '',
      language TEXT DEFAULT 'en',
      tone TEXT DEFAULT 'professional',
      version INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Interview Prep: generated interview preparation materials
    CREATE TABLE IF NOT EXISTS interview_prep (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      company_research TEXT DEFAULT '',
      process_overview TEXT DEFAULT '',
      rounds TEXT DEFAULT '[]',
      technical_questions TEXT DEFAULT '[]',
      behavioral_questions TEXT DEFAULT '[]',
      role_specific_questions TEXT DEFAULT '[]',
      red_flag_questions TEXT DEFAULT '[]',
      story_bank TEXT DEFAULT '[]',
      tech_prep_checklist TEXT DEFAULT '[]',
      language TEXT DEFAULT 'en',
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Portals: tracked company career pages for scanning
    CREATE TABLE IF NOT EXISTS portals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company TEXT NOT NULL,
      careers_url TEXT DEFAULT '',
      api_type TEXT DEFAULT '' CHECK (api_type IN ('', 'greenhouse', 'ashby', 'lever', 'workday', 'other')),
      api_url TEXT DEFAULT '',
      keywords TEXT DEFAULT '[]',
      title_filters TEXT DEFAULT '[]',
      last_scanned TEXT,
      enabled INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Scan History: deduplication tracking for portal scans
    CREATE TABLE IF NOT EXISTS scan_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portal_id INTEGER REFERENCES portals(id) ON DELETE SET NULL,
      url TEXT NOT NULL,
      title TEXT DEFAULT '',
      found_at TEXT DEFAULT (datetime('now')),
      processed INTEGER DEFAULT 0
    );

    -- External form fields: cached form structures for external portals
    CREATE TABLE IF NOT EXISTS form_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      domain TEXT NOT NULL,
      url TEXT NOT NULL,
      fields TEXT NOT NULL DEFAULT '[]',
      cached_at TEXT DEFAULT (datetime('now'))
    );

    -- CV versions: generated tailored CVs
    CREATE TABLE IF NOT EXISTS cv_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
      filename TEXT NOT NULL,
      content_html TEXT DEFAULT '',
      keywords TEXT DEFAULT '[]',
      keyword_coverage REAL DEFAULT 0,
      language TEXT DEFAULT 'en',
      paper_format TEXT DEFAULT 'A4',
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Session stats
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT DEFAULT (datetime('now')),
      ended_at TEXT,
      keywords TEXT DEFAULT '',
      location TEXT DEFAULT '',
      jobs_found INTEGER DEFAULT 0,
      jobs_applied INTEGER DEFAULT 0,
      jobs_skipped INTEGER DEFAULT 0,
      jobs_failed INTEGER DEFAULT 0
    );

    -- Create indexes
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_company ON jobs(company);
    CREATE INDEX IF NOT EXISTS idx_jobs_source ON jobs(source);
    CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id);
    CREATE INDEX IF NOT EXISTS idx_evaluations_job ON evaluations(job_id);
    CREATE INDEX IF NOT EXISTS idx_cover_letters_job ON cover_letters(job_id);
    CREATE INDEX IF NOT EXISTS idx_interview_prep_job ON interview_prep(job_id);
    CREATE INDEX IF NOT EXISTS idx_portals_company ON portals(company);
    CREATE INDEX IF NOT EXISTS idx_scan_history_url ON scan_history(url);
    CREATE INDEX IF NOT EXISTS idx_form_cache_domain ON form_cache(domain);

    -- Story Bank: persistent STAR+Reflection stories for interviews
    CREATE TABLE IF NOT EXISTS story_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      situation TEXT NOT NULL,
      task TEXT DEFAULT '',
      action TEXT NOT NULL,
      result TEXT NOT NULL,
      reflection TEXT DEFAULT '',
      competencies TEXT DEFAULT '[]',
      tags TEXT DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    -- Outreach Messages: LinkedIn connection request messages
    CREATE TABLE IF NOT EXISTS outreach_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
      target_role TEXT DEFAULT 'general',
      message_variant TEXT DEFAULT 'default',
      message_text TEXT NOT NULL,
      used INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Company Research: cached deep company analysis
    CREATE TABLE IF NOT EXISTS company_research (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company TEXT NOT NULL,
      job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
      research_data TEXT NOT NULL DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_story_bank_competencies ON story_bank(competencies);
    CREATE INDEX IF NOT EXISTS idx_outreach_job ON outreach_messages(job_id);
    CREATE INDEX IF NOT EXISTS idx_research_company ON company_research(company);

    -- Training Evaluations: course/certification analysis
    CREATE TABLE IF NOT EXISTS training_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      provider TEXT,
      duration TEXT,
      cost TEXT,
      description TEXT,
      target_role TEXT,
      overall_score INTEGER DEFAULT 0,
      dimensions TEXT NOT NULL DEFAULT '{}',
      verdict TEXT,
      alternatives TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Project Evaluations: portfolio project analysis + 80/20 MVP plan
    CREATE TABLE IF NOT EXISTS project_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tech_stack TEXT,
      status TEXT,
      time_budget TEXT,
      description TEXT,
      target_role TEXT,
      overall_score INTEGER DEFAULT 0,
      dimensions TEXT NOT NULL DEFAULT '{}',
      mvp_plan TEXT,
      talking_points TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    -- Negotiation Scripts: salary negotiation strategies
    CREATE TABLE IF NOT EXISTS negotiation_scripts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company TEXT NOT NULL,
      title TEXT NOT NULL,
      their_offer TEXT,
      your_target TEXT,
      locale TEXT DEFAULT 'en',
      scenario TEXT DEFAULT 'initial',
      context TEXT,
      market_insights TEXT,
      script TEXT,
      counter_arguments TEXT,
      locale_benefits TEXT,
      walkaway_signals TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_training_name ON training_evaluations(name);
    CREATE INDEX IF NOT EXISTS idx_project_name ON project_evaluations(name);
    CREATE INDEX IF NOT EXISTS idx_negotiation_company ON negotiation_scripts(company);
  `);

  // Add columns to existing tables if they don't exist (safe migration)
  const safeAddColumn = (table, column, type) => {
    try {
      conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    } catch {}
  };

  // Profile extensions
  safeAddColumn("profiles", "portfolio", "TEXT DEFAULT ''");
  safeAddColumn("profiles", "github", "TEXT DEFAULT ''");
  safeAddColumn("profiles", "headline", "TEXT DEFAULT ''");
  safeAddColumn("profiles", "exit_narrative", "TEXT DEFAULT ''");
  safeAddColumn("profiles", "superpowers", "TEXT DEFAULT '[]'");
  safeAddColumn("profiles", "proof_points", "TEXT DEFAULT '[]'");
  safeAddColumn("profiles", "target_roles", "TEXT DEFAULT '[]'");
  safeAddColumn("profiles", "archetypes", "TEXT DEFAULT '[]'");
  safeAddColumn("profiles", "location_flexibility", "TEXT DEFAULT ''");
  safeAddColumn("profiles", "visa_status", "TEXT DEFAULT ''");
  safeAddColumn("profiles", "negotiation_scripts", "TEXT DEFAULT '{}'");
  safeAddColumn("profiles", "salary_min", "TEXT DEFAULT ''");
  safeAddColumn("profiles", "salary_currency", "TEXT DEFAULT 'EUR'");

  // Job extensions
  safeAddColumn("jobs", "detected_language", "TEXT DEFAULT ''");
  safeAddColumn("jobs", "detected_archetype", "TEXT DEFAULT ''");

  // Application extensions
  safeAddColumn("applications", "error_category", "TEXT DEFAULT ''");
  safeAddColumn("applications", "screenshot_path", "TEXT DEFAULT ''");

  // CV extensions
  safeAddColumn("cv_versions", "language", "TEXT DEFAULT 'en'");
  safeAddColumn("cv_versions", "paper_format", "TEXT DEFAULT 'A4'");

  // Ensure profile row exists
  const existing = conn.prepare("SELECT id FROM profiles WHERE id = 1").get();
  if (!existing) {
    conn.prepare("INSERT INTO profiles (id) VALUES (1)").run();
  }

  console.log("[DB] Database initialized at", DB_PATH);
  return conn;
}

module.exports = { getDb, initDatabase };
