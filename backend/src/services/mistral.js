// ============================================================================
// Mistral AI Service — Answer generation, evaluation, language detection,
// keyword extraction, cover letter, interview prep
// ============================================================================

const MISTRAL_MODEL = "mistral-large-latest";
const MISTRAL_ENDPOINT = "https://api.mistral.ai/v1/chat/completions";

// ── Multi-key rotation ──────────────────────────────────────────────────────
const KEY_COOLDOWN_MS = 60_000; // 1 minute cooldown after rate limit
let _keys = null;
let _keyIndex = 0;
const _rateLimited = new Map(); // key index → timestamp when it was rate-limited

function _loadKeys() {
  if (_keys) return _keys;
  const multi = process.env.MISTRAL_API_KEYS;
  if (multi) {
    _keys = multi.split(",").map(k => k.trim()).filter(Boolean);
  } else {
    const single = process.env.MISTRAL_API_KEY;
    _keys = single ? [single.trim()] : [];
  }
  return _keys;
}

function _getNextKey() {
  const keys = _loadKeys();
  if (!keys.length) return "";
  const now = Date.now();
  for (let i = 0; i < keys.length; i++) {
    const idx = (_keyIndex + i) % keys.length;
    const limitedAt = _rateLimited.get(idx);
    if (!limitedAt || now - limitedAt > KEY_COOLDOWN_MS) {
      _rateLimited.delete(idx);
      _keyIndex = idx;
      return keys[idx];
    }
  }
  // All keys rate-limited — return the one with the oldest cooldown
  let oldestIdx = _keyIndex;
  let oldestTime = Infinity;
  for (const [idx, ts] of _rateLimited) {
    if (ts < oldestTime) { oldestTime = ts; oldestIdx = idx; }
  }
  _keyIndex = oldestIdx;
  return keys[oldestIdx];
}

function _markRateLimited() {
  _rateLimited.set(_keyIndex, Date.now());
  const keys = _loadKeys();
  _keyIndex = (_keyIndex + 1) % keys.length;
  console.log(`[Mistral] Key #${_rateLimited.size > 0 ? [..._rateLimited.keys()].join(",") : "?"} rate-limited, rotating to key #${_keyIndex}`);
}

// ── Archetype definitions (career-ops style) ────────────────────────────────
const ARCHETYPES = [
  { id: "ai_platform", name: "AI Platform / LLMOps", signals: ["observability", "evals", "pipeline", "monitoring", "reliability", "mlops", "infrastructure", "deploy", "kubernetes", "docker", "ci/cd", "llm"] },
  { id: "agentic", name: "Agentic / Automation", signals: ["agent", "hitl", "orchestration", "workflow", "multi-agent", "automation", "rag", "langchain", "langgraph", "tool use", "function calling"] },
  { id: "technical_pm", name: "Technical AI PM", signals: ["prd", "roadmap", "discovery", "stakeholder", "product manager", "product owner", "agile", "scrum", "backlog", "sprint"] },
  { id: "solutions_architect", name: "AI Solutions Architect", signals: ["architecture", "enterprise", "integration", "design", "systems", "solution", "consultant", "advisory", "pre-sales"] },
  { id: "forward_deployed", name: "AI Forward Deployed", signals: ["client-facing", "deploy", "prototype", "fast delivery", "field", "implementation", "onsite", "customer success"] },
  { id: "transformation", name: "AI Transformation", signals: ["change management", "adoption", "enablement", "transformation", "digital", "strategy", "governance", "training"] },
];

async function getApiKey() {
  return _getNextKey();
}

async function askMistral(apiKey, systemPrompt, userPrompt, maxTokens = 300) {
  const keys = _loadKeys();
  if (!apiKey && !keys.length) return null;

  const maxRetries = Math.max(keys.length, 1);
  let currentKey = apiKey || _getNextKey();

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (!currentKey) return null;

    const response = await fetch(MISTRAL_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${currentKey}`,
      },
      body: JSON.stringify({
        model: MISTRAL_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        max_tokens: maxTokens,
        temperature: 0.3,
      }),
    });

    if (response.status === 429 && attempt < maxRetries - 1) {
      _markRateLimited();
      currentKey = _getNextKey();
      continue;
    }

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Mistral API error ${response.status}: ${text}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content?.trim() || null;
  }

  throw new Error("All Mistral API keys are rate-limited. Please try again later.");
}

/**
 * Detect the language of a job description
 */
async function detectLanguage(text) {
  const apiKey = await getApiKey();
  if (!apiKey || !text) return "en";

  try {
    const answer = await askMistral(
      apiKey,
      "You detect languages. Return ONLY a 2-letter ISO 639-1 code. Nothing else.",
      `What language is this text written in? Return only the 2-letter code (en, fr, de, es, pt, etc.):\n\n${text.substring(0, 500)}`,
      10
    );
    const code = (answer || "en").replace(/[^a-z]/gi, "").substring(0, 2).toLowerCase();
    return code || "en";
  } catch {
    return "en";
  }
}

/**
 * Detect the archetype of a job from its description
 */
function detectArchetype(description) {
  if (!description) return { id: "", name: "Unknown", confidence: 0 };

  const lower = description.toLowerCase();
  let best = { id: "", name: "Unknown", confidence: 0 };

  for (const arch of ARCHETYPES) {
    const hits = arch.signals.filter(s => lower.includes(s)).length;
    const confidence = hits / arch.signals.length;
    if (confidence > best.confidence) {
      best = { id: arch.id, name: arch.name, confidence: Math.round(confidence * 100) };
    }
  }

  return best;
}

/**
 * Full job evaluation (A-F blocks + 10-dimension scoring)
 */
async function evaluateJob({ jobTitle, company, description, profile }) {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No Mistral API key configured");

  const lang = await detectLanguage(description);
  const archetype = detectArchetype(description);

  const profileContext = [
    profile.full_name && `Name: ${profile.full_name}`,
    profile.title && `Current Title: ${profile.title}`,
    profile.experience && `Experience: ${profile.experience}`,
    profile.skills && `Skills: ${profile.skills}`,
    profile.education && `Education: ${profile.education}`,
    profile.headline && `Headline: ${profile.headline}`,
    profile.exit_narrative && `Career Narrative: ${profile.exit_narrative}`,
    profile.salary_expectation && `Salary Target: ${profile.salary_expectation}`,
    profile.location && `Location: ${profile.location}`,
  ].filter(Boolean).join("\n");

  const proofPoints = profile.proof_points ? JSON.parse(profile.proof_points || "[]") : [];
  const proofCtx = proofPoints.length > 0 ? `\nProof Points:\n${proofPoints.map(p => `- ${p.title}: ${p.metric}`).join("\n")}` : "";

  const cvCtx = profile.cv_text ? `\nCV Summary:\n${profile.cv_text.substring(0, 1500)}` : "";

  const systemPrompt = `You are an expert job evaluation assistant. Analyze jobs against candidate profiles.
Output ONLY valid JSON, no markdown fences, no explanation.

Candidate Profile:
${profileContext}
${proofCtx}
${cvCtx}

Detected Archetype: ${archetype.name} (${archetype.confidence}% match)`;

  const userPrompt = `Evaluate this job for the candidate. Return a JSON object with these exact keys:

Job: ${jobTitle} at ${company}
Description:
${description?.substring(0, 2000) || "N/A"}

Return JSON:
{
  "role_summary": "1-2 sentence summary of the role",
  "role_domain": "industry/domain",
  "role_seniority": "junior|mid|senior|lead|principal|director",
  "cv_match_score": (0-100 integer),
  "matching_skills": ["skill1", "skill2"],
  "gap_skills": ["missing1", "missing2"],
  "gap_mitigation": "how to bridge gaps",
  "level_strategy": "how to position for this level",
  "positioning": "1-2 sentence positioning statement",
  "salary_estimated_range": "estimated salary range${lang === "fr" ? " (include note about 13e mois, RTT, mutuelle, tickets restaurant if relevant)" : lang === "de" ? " (include note about 13. Gehalt, bAV, Probezeit, Urlaubsgeld if relevant)" : ""}",
  "locale_compensation_notes": "${lang === "fr" ? "France-specific: CDI/CDD type, RTT days, 13e mois, convention collective, mutuelle, titres restaurant, CE benefits" : lang === "de" ? "Germany/DACH-specific: Probezeit length, bAV (company pension), 13. Gehalt, Urlaubsgeld, 30 Urlaubstage, Kurzarbeit risk, Tarifvertrag" : "Standard compensation terms for this market"}",
  "cv_changes": ["suggested CV tweak 1", "tweak 2"],
  "interview_focus": "key areas to prepare",
  "scores": {
    "cv_match": (1-5),
    "north_star": (1-5),
    "level": (1-5),
    "compensation": (1-5),
    "growth": (1-5),
    "remote": (1-5),
    "reputation": (1-5),
    "tech_stack": (1-5),
    "speed": (1-5),
    "culture": (1-5)
  }
}`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 1500);
  if (!answer) throw new Error("No response from Mistral");

  let parsed;
  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse evaluation response");
  }

  const scores = parsed.scores || {};
  const weights = {
    cv_match: 0.15, north_star: 0.25, level: 0.15, compensation: 0.10,
    growth: 0.10, remote: 0.05, reputation: 0.05, tech_stack: 0.05,
    speed: 0.05, culture: 0.05,
  };

  let weightedScore = 0;
  for (const [key, weight] of Object.entries(weights)) {
    weightedScore += (scores[key] || 0) * weight;
  }

  return {
    ...parsed,
    archetype,
    language: lang,
    weighted_score: Math.round(weightedScore * 100) / 100,
    scores,
  };
}

/**
 * Generate a cover letter for a job
 */
async function generateCoverLetter({ profile, jobTitle, company, description, language, tone }) {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No Mistral API key configured");

  const lang = language || await detectLanguage(description);
  const langName = { en: "English", fr: "French", de: "German", es: "Spanish", pt: "Portuguese" }[lang] || "English";

  const profileCtx = [
    profile.full_name && `Name: ${profile.full_name}`,
    profile.title && `Title: ${profile.title}`,
    profile.experience && `Experience: ${profile.experience}`,
    profile.skills && `Skills: ${profile.skills}`,
    profile.headline && `Headline: ${profile.headline}`,
    profile.exit_narrative && `Career narrative: ${profile.exit_narrative}`,
  ].filter(Boolean).join("\n");

  const proofPoints = JSON.parse(profile.proof_points || "[]");
  const proofCtx = proofPoints.length ? `\nKey achievements:\n${proofPoints.map(p => `- ${p.title}: ${p.metric}`).join("\n")}` : "";
  const cvCtx = profile.cv_text ? `\nCV:\n${profile.cv_text.substring(0, 1000)}` : "";

  const toneGuide = tone === "confident" ? "Write with confident, selective tone ('I am choosing you')." :
    tone === "humble" ? "Write with humble, eager tone." :
    "Write with professional, genuine tone.";

  const systemPrompt = `You write cover letters. ${toneGuide}
Write in ${langName}. No generic flattery. Reference specific company/role details. Be concise (250-350 words).

Candidate:
${profileCtx}
${proofCtx}
${cvCtx}`;

  const userPrompt = `Write a cover letter for:
Position: ${jobTitle} at ${company}
Description: ${description?.substring(0, 1500) || "N/A"}

Output the cover letter text only. No greeting formula header. Start with the opening paragraph.`;

  const letter = await askMistral(apiKey, systemPrompt, userPrompt, 800);
  return { content: letter, language: lang };
}

/**
 * Generate interview preparation materials
 */
async function generateInterviewPrep({ profile, jobTitle, company, description, evaluation }) {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No Mistral API key configured");

  const profileCtx = [
    profile.full_name && `Name: ${profile.full_name}`,
    profile.title && `Title: ${profile.title}`,
    profile.experience && `Experience: ${profile.experience}`,
    profile.skills && `Skills: ${profile.skills}`,
  ].filter(Boolean).join("\n");

  const evalCtx = evaluation ? `\nEvaluation Summary:
- Match Score: ${evaluation.cv_match_score || evaluation.cv_match_score}%
- Archetype: ${evaluation.role_archetype || "N/A"}
- Gap Skills: ${JSON.stringify(evaluation.gap_skills || [])}
- Interview Focus: ${evaluation.interview_focus || "N/A"}` : "";

  const systemPrompt = `You are an interview preparation expert. Generate comprehensive preparation materials.
Output ONLY valid JSON, no markdown fences.

Candidate:
${profileCtx}
${evalCtx}`;

  const userPrompt = `Generate interview prep for:
Position: ${jobTitle} at ${company}
Description: ${description?.substring(0, 1500) || "N/A"}

Return JSON:
{
  "company_research": "Brief company overview and culture notes",
  "process_overview": "Expected interview process and rounds",
  "rounds": [{"name": "Round name", "format": "format", "duration": "duration", "skills": ["skill"]}],
  "technical_questions": [{"question": "q", "suggested_answer": "answer", "category": "category"}],
  "behavioral_questions": [{"question": "q", "star_story": "story outline", "category": "category"}],
  "role_specific_questions": [{"question": "q", "suggested_answer": "answer"}],
  "red_flag_questions": [{"question": "q", "honest_framing": "how to address it"}],
  "tech_prep_checklist": [{"topic": "topic", "why": "relevance reason"}]
}`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 2000);
  if (!answer) throw new Error("No response from Mistral");

  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse interview prep response");
  }
}

/**
 * Generate answers for external form fields using Mistral
 */
async function generateFormAnswers({ fields, profile, jobDescription, jobTitle, company }) {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No Mistral API key configured");

  const profileContext = [
    profile.full_name && `Name: ${profile.full_name}`,
    profile.email && `Email: ${profile.email}`,
    profile.phone && `Phone: ${profile.phone}`,
    profile.location && `Location: ${profile.location}`,
    profile.title && `Title: ${profile.title}`,
    profile.experience && `Experience: ${profile.experience}`,
    profile.skills && `Skills: ${profile.skills}`,
    profile.education && `Education: ${profile.education}`,
    profile.languages && `Languages: ${profile.languages}`,
    profile.availability && `Availability: ${profile.availability}`,
    profile.salary_expectation && `Salary: ${profile.salary_expectation}`,
  ]
    .filter(Boolean)
    .join("\n");

  const cvContext = profile.cv_text
    ? `\nCV:\n${profile.cv_text.substring(0, 2000)}`
    : "";

  const systemPrompt = `You are an assistant helping fill job application forms.
Candidate profile:
${profileContext}
${cvContext}

Target: ${jobTitle || "N/A"} at ${company || "N/A"}
${jobDescription ? `Description: ${jobDescription.substring(0, 800)}` : ""}

RULES:
- For each field, provide ONLY the value, nothing else
- No quotes, no explanation, no prefix
- For numeric fields: respond with a number only
- For yes/no: respond "Yes" or "No"
- For salary: raw annual number (e.g., 55000)
- For free text: be concise (1-3 sentences)
- For dropdowns: pick the best matching option
- Match the language of the question
- NEVER output markdown or formatting`;

  const answers = {};

  for (const field of fields) {
    const { name, label, type, options } = field;
    const question = label || name;

    let userPrompt;
    if (type === "select" && options?.length) {
      userPrompt = `Field: "${question}"\nType: select (dropdown)\nOptions: ${JSON.stringify(options)}\nPick EXACTLY one of the options above.`;
    } else if (type === "number") {
      userPrompt = `Field: "${question}"\nType: number\nRespond with a number ONLY.`;
    } else if (type === "textarea") {
      userPrompt = `Field: "${question}"\nType: free text (2-3 sentences)`;
    } else if (type === "checkbox") {
      userPrompt = `Field: "${question}"\nType: checkbox (yes/no)\nRespond "yes" or "no".`;
    } else {
      userPrompt = `Field: "${question}"\nType: text (short answer)`;
    }

    try {
      const answer = await askMistral(apiKey, systemPrompt, userPrompt, 150);
      answers[name || label] = answer || "";
    } catch {
      answers[name || label] = "";
    }
  }

  return answers;
}

/**
 * Extract relevant keywords from a job description
 */
async function extractKeywords(jobDescription) {
  const apiKey = await getApiKey();
  if (!apiKey) return [];

  const answer = await askMistral(
    apiKey,
    "You extract ATS-relevant keywords from job descriptions. Return a JSON array of strings, nothing else.",
    `Extract the most important technical skills, tools, and qualifications from this job description. Return as a JSON array of strings (max 20 keywords):\n\n${jobDescription.substring(0, 2000)}`,
    300
  );

  try {
    const match = answer.match(/\[[\s\S]*\]/);
    if (match) return JSON.parse(match[0]);
  } catch {}

  return [];
}

/**
 * AI-powered CV content rewriting — career-ops style 15-step pipeline
 * Rewrites professional summary, reorders bullets, injects keywords ethically,
 * builds competency grid, ATS-normalizes text
 */
async function rewriteCvContent({ profile, jobTitle, company, jobDescription, keywords, archetype, language }) {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No Mistral API key configured");

  const langName = { en: "English", fr: "French", de: "German", es: "Spanish", pt: "Portuguese" }[language] || "English";
  const archetypeName = archetype?.name || "General";

  const profileCtx = [
    profile.full_name && `Name: ${profile.full_name}`,
    profile.title && `Current Title: ${profile.title}`,
    profile.experience && `Experience:\n${profile.experience}`,
    profile.skills && `Skills: ${profile.skills}`,
    profile.education && `Education: ${profile.education}`,
    profile.headline && `Headline: ${profile.headline}`,
    profile.exit_narrative && `Career Narrative: ${profile.exit_narrative}`,
  ].filter(Boolean).join("\n");

  const proofPoints = JSON.parse(profile.proof_points || "[]");
  const proofCtx = proofPoints.length > 0
    ? `\nProof Points:\n${proofPoints.map(p => `- ${p.title}: ${p.metric}`).join("\n")}`
    : "";

  const systemPrompt = `You are an expert CV/resume writer specializing in ATS optimization and career positioning.
You rewrite CV content to maximize relevance to a specific job description.
Write in ${langName}. Output ONLY valid JSON, no markdown fences.

Candidate Profile:
${profileCtx}
${proofCtx}

Archetype framing: ${archetypeName}`;

  const userPrompt = `Rewrite this candidate's CV content for maximum match with this job.

Target: ${jobTitle} at ${company}
JD Keywords: ${JSON.stringify(keywords?.slice(0, 20) || [])}
Job Description (excerpt):
${jobDescription?.substring(0, 1500) || "N/A"}

Return JSON with these exact keys:
{
  "professional_summary": "2-3 sentence summary rewritten with archetype framing (${archetypeName}), exit narrative, and top keywords woven in naturally",
  "experience_bullets": ["rewritten bullet 1 (most JD-relevant first)", "bullet 2", ...],
  "competency_grid": ["keyword tag 1", "keyword tag 2", ..., "keyword tag 8"],
  "skills_reordered": ["most relevant skill first", "skill 2", ...],
  "keyword_injections": [{"original": "candidate term", "rewritten": "JD-aligned term"}, ...],
  "ats_title": "optimized title matching JD language",
  "positioning_note": "1 sentence on how this CV is positioned"
}

Rules:
- Reorder experience bullets so the most JD-relevant appear first
- For keyword injection: if CV says "LLM workflows" but JD says "RAG pipeline design", rewrite as "RAG pipeline design"
- Keep factual accuracy — only reformulate, never fabricate
- Competency grid: pick 6-8 keyword tags that bridge CV and JD
- Professional summary: weave in exit narrative + archetype framing`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 2000);
  if (!answer) throw new Error("No response from Mistral for CV rewrite");

  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse CV rewrite response");
  }
}

/**
 * Generate LinkedIn outreach messages for a specific job
 */
async function generateLinkedInOutreach({ profile, jobTitle, company, jobDescription, targetRole }) {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No Mistral API key configured");

  const lang = await detectLanguage(jobDescription || "");
  const langName = { en: "English", fr: "French", de: "German", es: "Spanish" }[lang] || "English";

  const profileCtx = [
    profile.full_name && `Name: ${profile.full_name}`,
    profile.title && `Title: ${profile.title}`,
    profile.headline && `Headline: ${profile.headline}`,
    profile.exit_narrative && `Career narrative: ${profile.exit_narrative}`,
  ].filter(Boolean).join("\n");

  const proofPoints = JSON.parse(profile.proof_points || "[]");
  const proofCtx = proofPoints.length > 0
    ? `\nKey achievements:\n${proofPoints.slice(0, 3).map(p => `- ${p.title}: ${p.metric}`).join("\n")}`
    : "";

  const systemPrompt = `You write LinkedIn connection request messages. Write in ${langName}.
Max 300 characters per message. Use 3-phrase framework: Hook + Proof + Proposal.
No generic flattery. Be specific about the company and role.

Candidate:
${profileCtx}
${proofCtx}`;

  const userPrompt = `Generate 3 LinkedIn outreach messages for:
Position: ${jobTitle} at ${company}
Target: ${targetRole || "hiring manager"}
JD excerpt: ${jobDescription?.substring(0, 500) || "N/A"}

Return JSON:
{
  "messages": [
    {"target": "hiring manager", "message": "max 300 chars", "tone": "confident"},
    {"target": "recruiter", "message": "max 300 chars", "tone": "professional"},
    {"target": "team peer", "message": "max 300 chars", "tone": "collaborative"}
  ],
  "language": "${lang}"
}`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 800);
  if (!answer) throw new Error("No response for outreach generation");

  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse outreach response");
  }
}

/**
 * Deep company research — 6-axis analysis
 */
async function deepCompanyResearch({ company, jobTitle, jobDescription }) {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No Mistral API key configured");

  const systemPrompt = `You are a senior career research analyst. Provide deep, actionable company intelligence.
Output ONLY valid JSON, no markdown fences.`;

  const userPrompt = `Perform a deep research analysis of ${company} for a candidate applying to: ${jobTitle}

Context from JD:
${jobDescription?.substring(0, 1500) || "N/A"}

Return JSON with 6 axes:
{
  "ai_strategy": "How does ${company} use AI? What's their AI maturity level? Key AI products/initiatives.",
  "recent_movements": "Recent funding, acquisitions, product launches, leadership changes, layoffs (last 12 months).",
  "engineering_culture": "Tech stack, engineering blog insights, open source contributions, remote policy, team structure.",
  "probable_challenges": "Based on the JD, what problems is this team likely solving? What pain points exist?",
  "competitors": "Top 3-5 competitors and how ${company} differentiates.",
  "candidate_angle": "Best positioning angle for a candidate applying here. What story to tell in interviews.",
  "interview_intelligence": "Common interview formats at ${company}, Glassdoor patterns, typical process length.",
  "culture_signals": "Values, diversity stance, work-life balance signals from the JD and public info."
}`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 2000);
  if (!answer) throw new Error("No response for company research");

  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse company research response");
  }
}

module.exports = {
  askMistral,
  generateFormAnswers,
  extractKeywords,
  getApiKey,
  detectLanguage,
  detectArchetype,
  evaluateJob,
  generateCoverLetter,
  generateInterviewPrep,
  rewriteCvContent,
  generateLinkedInOutreach,
  deepCompanyResearch,
  evaluateTraining,
  evaluateProject,
  generateNegotiationScript,
  ARCHETYPES,
};

// ─── Training Evaluator ────────────────────────────────────────────────────
async function evaluateTraining(apiKey, data) {
  if (!apiKey) throw new Error("No Mistral API key configured");

  const systemPrompt = `You are a career strategist who evaluates training programs, courses, and certifications.
Evaluate how worthwhile a training is for the candidate's career goals.
Output ONLY valid JSON, no markdown fences.

Candidate context:
- Current skills: ${data.current_skills || "Not specified"}
- Experience: ${data.current_experience || "Not specified"}
- Target roles: ${data.target_roles || "Not specified"}`;

  const userPrompt = `Evaluate this training/certification:

Name: ${data.name}
Provider: ${data.provider || "Unknown"}
Duration: ${data.duration || "Unknown"}
Cost: ${data.cost || "Unknown"}
Description: ${data.description || "No description provided"}
Target Role: ${data.target_role || "Not specified"}

Return JSON:
{
  "overall_score": (0-100),
  "dimensions": {
    "career_relevance": (0-100, how relevant to target role),
    "time_investment": (0-100, is the time commitment justified by the return),
    "market_value": (0-100, how much does the market value this credential),
    "credential_recognition": (0-100, how well-known is this certification),
    "skill_gap_coverage": (0-100, does it fill actual skill gaps),
    "roi": (0-100, financial return on investment)
  },
  "verdict": "2-3 sentences: is this worth doing? Should they prioritize it?",
  "alternatives": "2-3 alternative trainings or approaches that might be better or complementary"
}`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 1000);
  if (!answer) throw new Error("No response");
  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse training evaluation");
  }
}

// ─── Project Evaluator ─────────────────────────────────────────────────────
async function evaluateProject(apiKey, data) {
  if (!apiKey) throw new Error("No Mistral API key configured");

  const systemPrompt = `You are a portfolio strategy advisor. Evaluate side projects and portfolio pieces for maximum career impact.
Output ONLY valid JSON, no markdown fences.

Candidate context:
- Current skills: ${data.current_skills || "Not specified"}
- Target roles: ${data.target_roles || "Not specified"}`;

  const userPrompt = `Evaluate this portfolio project:

Name: ${data.name}
Tech Stack: ${data.tech_stack || "Not specified"}
Status: ${data.status || "idea"}
Time Budget: ${data.time_budget || "Not specified"}
Description: ${data.description || "No description"}
Target Role: ${data.target_role || "Not specified"}

Return JSON:
{
  "overall_score": (0-100),
  "dimensions": {
    "portfolio_impact": (0-100, how impressive is this on a portfolio),
    "technical_depth": (0-100, depth of technical challenge),
    "role_alignment": (0-100, alignment with target role),
    "learning_value": (0-100, what you'll learn building it),
    "demo_potential": (0-100, how well can you demo/present this),
    "time_efficiency": (0-100, impact per hour invested)
  },
  "mvp_plan": "An 80/20 plan: what's the minimum to build for maximum portfolio impact. List 3-5 concrete steps with priority order.",
  "talking_points": "3-5 bullet points for discussing this project in interviews. What to emphasize, what metrics to highlight."
}`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 1200);
  if (!answer) throw new Error("No response");
  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse project evaluation");
  }
}

// ─── Negotiation Script Generator ───────────────────────────────────────────
async function generateNegotiationScript(apiKey, data) {
  if (!apiKey) throw new Error("No Mistral API key configured");

  const localeGuide = {
    fr: `France-specific terms to include:
- CDI vs CDD (contract type)
- RTT (Réduction du Temps de Travail) — extra days off
- 13e mois / prime de vacances
- Convention collective applicable
- Mutuelle d'entreprise (mandatory complementary health)
- Tickets restaurant / carte déjeuner
- CE/CSE benefits (comité d'entreprise)
- Participation / intéressement (profit sharing)
- Prime de transport / Navigo pass`,
    de: `Germany/DACH-specific terms to include:
- Probezeit (probation period, typically 6 months)
- bAV (betriebliche Altersvorsorge — company pension)
- 13. Gehalt / Weihnachtsgeld (13th salary / Christmas bonus)
- Urlaubsgeld (vacation bonus)
- 30 Urlaubstage (30 vacation days standard)
- Tarifvertrag (collective agreement) if applicable
- VWL (vermögenswirksame Leistungen — asset building)
- Kurzarbeit provisions
- GmbH vs AG employment differences`,
    en: "Standard international/US/UK compensation terms.",
  };

  const systemPrompt = `You are a salary negotiation coach with expertise in ${data.locale === "fr" ? "French" : data.locale === "de" ? "German/DACH" : "international"} labor markets.
Generate a practical, ready-to-use negotiation script.
Output ONLY valid JSON, no markdown fences.

${localeGuide[data.locale] || localeGuide.en}

Candidate context:
- Experience: ${data.candidate_experience || "Not specified"}
- Skills: ${data.candidate_skills || "Not specified"}
- Salary expectation: ${data.salary_expectation || "Not specified"}
- Salary minimum: ${data.salary_min || "Not specified"}`;

  const userPrompt = `Generate a negotiation script for:

Company: ${data.company}
Title: ${data.title}
Their Offer: ${data.their_offer || "Not yet received"}
My Target: ${data.your_target || "Not specified"}
Scenario: ${data.scenario || "initial"}
Context: ${data.context || "None"}

Return JSON:
{
  "market_insights": "2-3 sentences about market rate for this role at this company/level. Reference salary bands if possible.",
  "script": "A ready-to-use negotiation script (what to say). Include opening, value pitch, ask, and response to pushback. Write it as actual dialogue/email text the candidate can use directly.",
  "counter_arguments": "3-5 counter-arguments to prepare for common employer pushbacks (budget constraints, 'that's our max', geo-discount, etc)",
  "locale_benefits": "Locale-specific benefits to negotiate beyond base salary (${data.locale === "fr" ? "RTT, 13e mois, tickets restaurant, remote days" : data.locale === "de" ? "bAV, 13. Gehalt, home office days, Urlaubstage" : "equity, bonus, remote, PTO, signing bonus"}). What's realistic to ask for.",
  "walkaway_signals": "Red flags that suggest walking away. What's the BATNA."
}`;

  const answer = await askMistral(apiKey, systemPrompt, userPrompt, 2000);
  if (!answer) throw new Error("No response");
  try {
    const jsonMatch = answer.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : answer);
  } catch {
    throw new Error("Failed to parse negotiation script");
  }
}
