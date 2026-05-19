// ============================================================================
// CV Generator Service — AI-powered, ATS-optimized HTML → PDF via Puppeteer
// career-ops style: AI rewriting, keyword injection, archetype framing,
// competency grid, ATS normalization, language-aware paper format
// ============================================================================

const puppeteer = require("puppeteer");
const path = require("path");
const fs = require("fs");

const TEMPLATE_PATH = path.join(__dirname, "..", "..", "templates", "cv-template.html");
const OUTPUT_DIR = path.join(__dirname, "..", "..", "data", "cvs");

/**
 * Generate a tailored PDF CV — with optional AI rewriting
 */
async function generate({ profile, jobTitle, company, jobDescription, keywords, aiRewrite, language, archetype }) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  // Detect language and paper format
  const lang = language || "en";
  const paperFormat = lang === "en" ? "Letter" : "A4";

  // AI rewrite if requested and job description available
  let rewriteResult = null;
  if (aiRewrite && jobDescription) {
    try {
      const mistral = require("./mistral");
      rewriteResult = await mistral.rewriteCvContent({
        profile, jobTitle, company, jobDescription, keywords, archetype, language: lang,
      });
    } catch (err) {
      console.warn("[CV] AI rewrite failed, falling back to template:", err.message);
    }
  }

  // Load template
  let html;
  if (fs.existsSync(TEMPLATE_PATH)) {
    html = fs.readFileSync(TEMPLATE_PATH, "utf-8");
  } else {
    html = getDefaultTemplate(!!rewriteResult);
  }

  // Build content — use AI-rewritten content if available, else fallback
  const title = rewriteResult?.ats_title || profile.title || jobTitle || "";
  const summary = rewriteResult?.professional_summary || generateSummary(profile, jobTitle, company);
  const experienceHtml = rewriteResult?.experience_bullets
    ? rewriteResult.experience_bullets.map(b => `<li>${atsNormalize(b)}</li>`).join("\n")
    : formatSection(profile.experience);
  const skillsHtml = rewriteResult?.skills_reordered
    ? rewriteResult.skills_reordered.map(s => `<span class="skill">${s}</span>`).join(" ")
    : formatSkills(profile.skills, keywords);

  // Competency grid (AI only)
  const competencyHtml = rewriteResult?.competency_grid
    ? rewriteResult.competency_grid.map(t => `<span class="competency">${t}</span>`).join(" ")
    : "";

  // Replace placeholders
  const replacements = {
    "{{FULL_NAME}}": profile.full_name || "",
    "{{EMAIL}}": profile.email || "",
    "{{PHONE}}": profile.phone || "",
    "{{LINKEDIN}}": profile.linkedin || "",
    "{{LOCATION}}": profile.location || "",
    "{{TITLE}}": title,
    "{{TARGET_TITLE}}": jobTitle || profile.title || "",
    "{{COMPANY}}": company || "",
    "{{EXPERIENCE}}": experienceHtml,
    "{{SKILLS}}": skillsHtml,
    "{{EDUCATION}}": formatSection(profile.education),
    "{{LANGUAGES}}": formatSection(profile.languages),
    "{{SUMMARY}}": atsNormalize(summary),
    "{{COMPETENCY_GRID}}": competencyHtml,
    "{{PORTFOLIO}}": profile.portfolio || "",
    "{{GITHUB}}": profile.github || "",
  };

  for (const [placeholder, value] of Object.entries(replacements)) {
    html = html.replaceAll(placeholder, value);
  }

  // ATS-normalize the full HTML
  html = atsNormalize(html);

  // Calculate keyword coverage
  const coverage = calculateCoverage(html, keywords);

  // Generate PDF
  const timestamp = Date.now();
  const safeCompany = (company || "general").replace(/[^a-zA-Z0-9]/g, "_");
  const filename = `cv_${safeCompany}_${timestamp}.pdf`;
  const pdfPath = path.join(OUTPUT_DIR, filename);

  const browser = await puppeteer.launch({
    headless: "new",
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle0" });
    await page.pdf({
      path: pdfPath,
      format: paperFormat,
      margin: { top: "15mm", bottom: "15mm", left: "15mm", right: "15mm" },
      printBackground: true,
    });
  } finally {
    await browser.close();
  }

  return {
    filename, pdfPath, html, coverage,
    language: lang,
    paper_format: paperFormat,
    ai_rewritten: !!rewriteResult,
    keyword_injections: rewriteResult?.keyword_injections || [],
    positioning_note: rewriteResult?.positioning_note || "",
    competency_grid: rewriteResult?.competency_grid || [],
  };
}

/**
 * ATS text normalization — replace smart quotes, em-dashes, etc. with ASCII
 */
function atsNormalize(text) {
  if (!text) return "";
  return text
    .replace(/[\u2018\u2019\u201A]/g, "'")    // smart single quotes → '
    .replace(/[\u201C\u201D\u201E]/g, '"')    // smart double quotes → "
    .replace(/[\u2013\u2014]/g, "-")           // en/em dash → -
    .replace(/\u2026/g, "...")                 // ellipsis → ...
    .replace(/[\u00A0]/g, " ")                 // non-breaking space → space
    .replace(/[\u2022\u2023\u25E6]/g, "-")    // bullets → -
    .replace(/\u00B7/g, "-")                   // middle dot → -
    .replace(/[\uFEFF\u200B]/g, "");           // zero-width spaces
}

function formatSection(text) {
  if (!text) return "";
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => `<li>${atsNormalize(line.trim())}</li>`)
    .join("\n");
}

function formatSkills(skills, keywords) {
  if (!skills) return "";
  const skillList = skills
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (keywords && keywords.length) {
    const existing = new Set(skillList.map((s) => s.toLowerCase()));
    for (const kw of keywords) {
      if (!existing.has(kw.toLowerCase())) {
        skillList.push(kw);
      }
    }
  }

  return skillList.map((s) => `<span class="skill">${s}</span>`).join(" ");
}

function generateSummary(profile, jobTitle, company) {
  const parts = [];
  if (profile.title) parts.push(profile.title);
  if (profile.experience) {
    const years = profile.experience.match(/(\d+)/);
    if (years) parts.push(`with ${years[1]}+ years of experience`);
  }
  if (jobTitle) parts.push(`seeking ${jobTitle} position`);
  if (company) parts.push(`at ${company}`);
  return parts.join(" ") || "";
}

function calculateCoverage(html, keywords) {
  if (!keywords || keywords.length === 0) return 0;
  const htmlLower = html.toLowerCase();
  const found = keywords.filter((kw) => htmlLower.includes(kw.toLowerCase()));
  return Math.round((found.length / keywords.length) * 100);
}

function getDefaultTemplate(hasCompetency) {
  const competencySection = hasCompetency
    ? `<div class="section"><h2>Core Competencies</h2><div class="competencies">{{COMPETENCY_GRID}}</div></div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #333; line-height: 1.5; font-size: 11pt; }
  .header { text-align: center; margin-bottom: 20px; border-bottom: 2px solid #2563eb; padding-bottom: 15px; }
  .header h1 { font-size: 22pt; color: #1e3a5f; margin-bottom: 5px; }
  .header .subtitle { font-size: 12pt; color: #2563eb; margin-bottom: 8px; }
  .header .contact { font-size: 9pt; color: #666; }
  .header .contact span { margin: 0 8px; }
  .section { margin-bottom: 15px; }
  .section h2 { font-size: 12pt; color: #1e3a5f; border-bottom: 1px solid #ddd; padding-bottom: 3px; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 1px; }
  .section ul { list-style: none; padding-left: 0; }
  .section li { margin-bottom: 4px; padding-left: 12px; position: relative; }
  .section li::before { content: "\\25B8"; position: absolute; left: 0; color: #2563eb; }
  .skills { display: flex; flex-wrap: wrap; gap: 6px; }
  .skill { background: #eef2ff; color: #1e3a5f; padding: 3px 10px; border-radius: 3px; font-size: 9pt; }
  .competencies { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
  .competency { background: #dbeafe; color: #1e3a5f; padding: 4px 12px; border-radius: 4px; font-size: 9pt; font-weight: 600; border: 1px solid #93c5fd; }
  .summary { font-style: italic; color: #555; margin-bottom: 15px; }
</style>
</head>
<body>
  <div class="header">
    <h1>{{FULL_NAME}}</h1>
    <div class="subtitle">{{TITLE}}</div>
    <div class="contact">
      <span>{{EMAIL}}</span>
      <span>{{PHONE}}</span>
      <span>{{LOCATION}}</span>
      <span>{{LINKEDIN}}</span>
    </div>
  </div>
  <div class="summary">{{SUMMARY}}</div>
  ${competencySection}
  <div class="section"><h2>Experience</h2><ul>{{EXPERIENCE}}</ul></div>
  <div class="section"><h2>Skills</h2><div class="skills">{{SKILLS}}</div></div>
  <div class="section"><h2>Education</h2><ul>{{EDUCATION}}</ul></div>
  <div class="section"><h2>Languages</h2><ul>{{LANGUAGES}}</ul></div>
</body>
</html>`;
}

module.exports = { generate, atsNormalize };
