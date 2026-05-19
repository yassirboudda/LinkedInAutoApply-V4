/* ══════════════════════════════════════════════════════════════
   AutoApply V2 — Dashboard v4.0
   Full-page dashboard for managing the job search pipeline,
   evaluations, portal scanning, CVs, cover letters, interview
   prep, offer comparison, profile, and session history.
   ══════════════════════════════════════════════════════════════ */

const API = "http://137.220.61.167";

// ─── Auth Gate ───────────────────────────────────────────────
function showAuthGate() {
  const gate = $("#auth-gate");
  if (gate) gate.style.display = "flex";
}
function hideAuthGate() {
  const gate = $("#auth-gate");
  if (gate) gate.style.display = "none";
}
function switchAuthTab(tab) {
  document.querySelectorAll(".auth-tab").forEach(t => t.classList.remove("active"));
  document.querySelectorAll(".auth-panel").forEach(p => p.classList.remove("active"));
  if (tab === "register") {
    document.querySelectorAll(".auth-tab")[1].classList.add("active");
    $("#auth-register-panel").classList.add("active");
  } else {
    document.querySelectorAll(".auth-tab")[0].classList.add("active");
    $("#auth-login-panel").classList.add("active");
  }
}
function bindAuthGateEvents() {
  document.querySelectorAll("[data-auth-tab]").forEach((button) => {
    button.addEventListener("click", () => switchAuthTab(button.dataset.authTab));
  });
  $("#gate-login-btn")?.addEventListener("click", gateLogin);
  $("#gate-register-btn")?.addEventListener("click", gateRegister);
  $("#gate-clerk-btn")?.addEventListener("click", clerkSignIn);
  $("#gate-login-pass")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") gateLogin();
  });
  $("#gate-reg-pass")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") gateRegister();
  });
}
async function hydrateAuthTokenFromChromeStorage() {
  if (isLoggedIn() || typeof chrome === "undefined" || !chrome.storage?.local) return;
  const { autoapply_token } = await chrome.storage.local.get("autoapply_token");
  if (autoapply_token) {
    localStorage.setItem("autoapply_token", autoapply_token);
  }
}
async function gateLogin() {
  const email = $("#gate-login-email").value.trim();
  const password = $("#gate-login-pass").value;
  if (!email || !password) { $("#gate-login-msg").textContent = "Email and password required"; return; }
  try {
    const data = await api("/api/auth/login", { method: "POST", body: { email, password } });
    setAuthToken(data.token);
    toast("Logged in!", "success");
    onAuthSuccess();
  } catch (e) { $("#gate-login-msg").textContent = e.message; }
}
async function gateRegister() {
  const name = $("#gate-reg-name").value.trim();
  const email = $("#gate-reg-email").value.trim();
  const password = $("#gate-reg-pass").value;
  if (!email || !password) { $("#gate-reg-msg").textContent = "Email and password required"; return; }
  if (password.length < 8) { $("#gate-reg-msg").textContent = "Password must be at least 8 characters"; return; }
  try {
    const data = await api("/api/auth/register", { method: "POST", body: { email, password, name } });
    setAuthToken(data.token);
    toast("Account created!", "success");
    onAuthSuccess();
  } catch (e) { $("#gate-reg-msg").textContent = e.message; }
}
function clerkSignIn() {
  // Open backend-hosted Clerk auth page in a new tab
  window.open(API + "/auth/index.html", "_blank");
}
function setAuthToken(token) {
  localStorage.setItem("autoapply_token", token);
  // Sync to chrome.storage.local for background.js/popup.js
  if (typeof chrome !== "undefined" && chrome.storage) {
    chrome.storage.local.set({ autoapply_token: token });
  }
}
function clearAuthToken() {
  localStorage.removeItem("autoapply_token");
  if (typeof chrome !== "undefined" && chrome.storage) {
    chrome.storage.local.remove("autoapply_token");
  }
}
async function onAuthSuccess() {
  hideAuthGate();
  loadAccountUI();
  loadSidebarUser();
  loadOverview();
  checkWizardNeeded();
  loadSuggestions();
}
async function loadSidebarUser() {
  if (!isLoggedIn()) {
    const el = $("#sidebar-user");
    if (el) el.style.display = "none";
    return;
  }
  try {
    const data = await api("/api/auth/me");
    const el = $("#sidebar-user");
    if (el) el.style.display = "flex";
    const name = data.name || data.email;
    $("#sidebar-user-name").textContent = name;
    $("#sidebar-user-email").textContent = data.email;
    const initial = (name || "?").charAt(0).toUpperCase();
    $("#sidebar-user-initial").textContent = initial;
  } catch (e) {
    // Token might be invalid
    clearAuthToken();
    showAuthGate();
  }
}

// Listen for auth token from background.js (Clerk callback flow)
if (typeof chrome !== "undefined" && chrome.runtime) {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.action === "authTokenReceived" && msg.token) {
      setAuthToken(msg.token);
      onAuthSuccess();
    }
  });
  // Also listen for storage changes
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.autoapply_token?.newValue) {
      localStorage.setItem("autoapply_token", changes.autoapply_token.newValue);
      onAuthSuccess();
    } else if (changes.autoapply_token && !changes.autoapply_token.newValue) {
      localStorage.removeItem("autoapply_token");
      showAuthGate();
    }
  });
}

// ─── Theme Toggle ────────────────────────────────────────────
(function initTheme() {
  const saved = localStorage.getItem('autoapply_theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  const icon = document.querySelector('.theme-icon');
  if (icon) icon.textContent = saved === 'dark' ? '☀️' : '🌙';
})();
document.getElementById('themeToggle')?.addEventListener('click', () => {
  const html = document.documentElement;
  const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  localStorage.setItem('autoapply_theme', next);
  const icon = document.querySelector('.theme-icon');
  if (icon) icon.textContent = next === 'dark' ? '☀️' : '🌙';
});

// ─── Helpers ─────────────────────────────────────────────────
async function api(path, opts = {}) {
  const url = `${API}${path}`;
  const headers = { "Content-Type": "application/json", ...opts.headers };
  const token = localStorage.getItem("autoapply_token");
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(url, {
    headers,
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

function $(sel) { return document.querySelector(sel); }
function $$(sel) { return document.querySelectorAll(sel); }

function toast(msg, type = "success") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = `toast show ${type}`;
  setTimeout(() => t.classList.remove("show"), 3000);
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" });
}

function statusBadge(s) {
  return `<span class="badge badge-${s || "pending"}">${s || "pending"}</span>`;
}

function scoreColor(score) {
  if (score >= 75) return "var(--green)";
  if (score >= 50) return "var(--accent)";
  if (score >= 25) return "var(--orange)";
  return "var(--red)";
}

function scoreBar(score) {
  if (score == null) return "—";
  return `<div class="score-bar">
    <div class="bar"><div class="fill" style="width:${score}%;background:${scoreColor(score)}"></div></div>
    <span class="num" style="color:${scoreColor(score)}">${score}</span>
  </div>`;
}

function closeModal(id) { document.getElementById(id).classList.remove("show"); }
function openModal(id) { document.getElementById(id).classList.add("show"); }

// ─── Navigation ──────────────────────────────────────────────
$$(".sidebar .nav-item").forEach(item => {
  item.addEventListener("click", () => {
    $$(".sidebar .nav-item").forEach(i => i.classList.remove("active"));
    item.classList.add("active");
    $$(".section").forEach(s => s.classList.remove("active"));
    $(`#sec-${item.dataset.section}`).classList.add("active");
    // Load section data
    const loaders = {
      overview: loadOverview,
      pipeline: loadPipeline,
      evaluations: loadEvaluations,
      applications: loadApplications,
      portals: loadPortals,
      cv: loadCvVersions,
      "cover-letters": loadCoverLetters,
      interview: loadInterviewPreps,
      compare: loadRankable,
      "auto-pipeline": () => {},
      outreach: loadOutreach,
      stories: loadStories,
      analytics: loadAnalytics,
      research: loadResearchList,
      training: loadTrainingHistory,
      projects: loadProjectHistory,
      negotiation: loadNegotiationHistory,
      profile: loadProfile,
      sessions: loadSessions,
      subscription: loadSubscription,
      account: loadAccountUI,
    };
    if (loaders[item.dataset.section]) loaders[item.dataset.section]();
  });
});

// ─── Backend status ──────────────────────────────────────────
async function checkBackend() {
  try {
    const data = await api("/api/health");
    $("#backend-dot").className = "status-dot online";
    $("#backend-status").textContent = "Backend connected";
    $("#backend-version").textContent = data.version ? `v${data.version}` : "";
    return true;
  } catch {
    $("#backend-dot").className = "status-dot offline";
    $("#backend-status").textContent = "Backend offline — check server at 137.220.61.167";
    return false;
  }
}

// ─── OVERVIEW ────────────────────────────────────────────────
async function loadOverview() {
  try {
    const [jobs, apps, evals] = await Promise.all([
      api("/api/pipeline").catch(() => []),
      api("/api/tracker").catch(() => ({ applications: [] })),
      api("/api/evaluate").catch(() => []),
    ]);
    const jobList = Array.isArray(jobs) ? jobs : [];
    const appList = Array.isArray(apps) ? apps : (apps.applications || []);
    const evalList = Array.isArray(evals) ? evals : [];

    const stats = [
      { label: "Total Jobs", value: jobList.length, color: "blue" },
      { label: "Evaluated", value: evalList.length, color: "purple" },
      { label: "Applied", value: appList.filter(a => a.status === "applied").length, color: "green" },
      { label: "Interviews", value: appList.filter(a => a.status === "interview").length, color: "orange" },
      { label: "Offers", value: appList.filter(a => a.status === "offer").length, color: "green" },
      { label: "Rejected", value: appList.filter(a => a.status === "rejected").length, color: "red" },
    ];
    $("#overview-stats").innerHTML = stats.map(s =>
      `<div class="stat-card"><div class="label">${s.label}</div><div class="value ${s.color}">${s.value}</div></div>`
    ).join("");

    // Recent: combine jobs + apps, sort by date
    const recent = jobList.slice(0, 15);
    $("#overview-recent").innerHTML = recent.length ? recent.map(j =>
      `<tr><td class="truncate">${j.title || "—"}</td><td>${j.company || "—"}</td>
       <td>${statusBadge(j.status)}</td><td>${scoreBar(j.score)}</td><td class="text-muted text-sm">${fmtDate(j.added_at || j.created_at)}</td></tr>`
    ).join("") : `<tr><td colspan="5" class="empty-state">No jobs yet. Add jobs via Pipeline or Portal Scanner.</td></tr>`;

    $("#badge-pipeline").textContent = jobList.length;
  } catch (e) {
    console.error("Overview load error:", e);
  }
}

// ─── PIPELINE ────────────────────────────────────────────────
let pipelineJobs = [];
async function loadPipeline() {
  try {
    const filter = $("#pipeline-filter").value;
    const search = $("#pipeline-search").value.toLowerCase();
    let url = "/api/pipeline";
    if (filter) url += `?status=${filter}`;
    const jobs = await api(url);
    pipelineJobs = Array.isArray(jobs) ? jobs : [];
    const filtered = pipelineJobs.filter(j =>
      !search || (j.company || "").toLowerCase().includes(search) || (j.title || "").toLowerCase().includes(search)
    );
    $("#pipeline-count").textContent = `(${filtered.length})`;
    $("#pipeline-body").innerHTML = filtered.length ? filtered.map(j =>
      `<tr>
        <td><input type="checkbox" class="job-check" data-id="${j.id}"></td>
        <td class="truncate"><a href="${j.url || '#'}" target="_blank">${j.title || "—"}</a></td>
        <td>${j.company || "—"}</td>
        <td>${statusBadge(j.status)}</td>
        <td style="min-width:120px">${scoreBar(j.score)}</td>
        <td class="text-sm text-muted">${j.source || "—"}</td>
        <td>
          <button class="btn btn-sm btn-secondary" onclick="quickEvaluate(${j.id})">⚡</button>
          <button class="btn btn-sm btn-secondary" onclick="changeJobStatus(${j.id})">✏️</button>
          <button class="btn btn-sm btn-danger" onclick="deleteJob(${j.id})">✕</button>
        </td>
      </tr>`
    ).join("") : `<tr><td colspan="7" class="empty-state">No jobs matching filters.</td></tr>`;
  } catch (e) {
    toast("Failed to load pipeline: " + e.message, "error");
  }
}

$("#pipeline-filter").addEventListener("change", loadPipeline);
$("#pipeline-search").addEventListener("input", loadPipeline);

function openAddJobModal() { openModal("modal-add-job"); }

async function addJob() {
  const url = $("#aj-url").value.trim();
  const title = $("#aj-title").value.trim();
  const company = $("#aj-company").value.trim();
  if (!url && !title) return toast("URL or title required", "error");
  try {
    await api("/api/pipeline", { method: "POST", body: { url, title, company, source: "manual" } });
    toast("Job added!");
    closeModal("modal-add-job");
    loadPipeline();
  } catch (e) { toast(e.message, "error"); }
}

async function deleteJob(id) {
  if (!confirm("Delete this job?")) return;
  try {
    await api(`/api/pipeline/${id}`, { method: "DELETE" });
    toast("Job deleted");
    loadPipeline();
  } catch (e) { toast(e.message, "error"); }
}

async function changeJobStatus(id) {
  const status = prompt("New status: pending, evaluated, applied, interview, offer, rejected, discarded");
  if (!status) return;
  try {
    await api(`/api/pipeline/${id}`, { method: "PUT", body: { status } });
    toast("Status updated");
    loadPipeline();
  } catch (e) { toast(e.message, "error"); }
}

async function quickEvaluate(jobId) {
  const job = pipelineJobs.find(j => j.id === jobId);
  if (!job) return;
  toast("Evaluating...");
  try {
    const result = await api("/api/evaluate", {
      method: "POST",
      body: { job_id: jobId, title: job.title, company: job.company, description: job.description, url: job.url },
    });
    toast(`Score: ${result.evaluation?.total_score || "?"}/100`);
    loadPipeline();
  } catch (e) { toast(e.message, "error"); }
}

// ─── EVALUATIONS ─────────────────────────────────────────────
async function loadEvaluations() {
  try {
    const evals = await api("/api/evaluate");
    const list = Array.isArray(evals) ? evals : [];
    if (!list.length) {
      $("#evaluations-list").innerHTML = `<div class="empty-state"><div class="icon">⚡</div>No evaluations yet. Evaluate a job from the pipeline.</div>`;
      return;
    }
    $("#evaluations-list").innerHTML = list.map(ev => {
      const dims = ["north_star", "cv_match", "level", "compensation", "growth", "remote", "reputation", "tech_stack", "speed", "culture"];
      let scoresHtml = "";
      if (ev.north_star != null) {
        scoresHtml = `<div class="scores-grid">${dims.map(d => {
          const val = ev[d] || 0;
          const dots = Array.from({length:10}, (_, i) => {
            const cls = i < val ? (val >= 7 ? "filled high" : val >= 4 ? "filled" : "filled low") : "";
            return `<span class="dot ${cls}"></span>`;
          }).join("");
          return `<div class="score-row"><span class="score-label">${d.replace(/_/g," ")}</span><div class="score-dots">${dots}</div><span class="score-value">${val}</span></div>`;
        }).join("")}</div>`;
      }
      return `<div class="report">
        <h4>${ev.title || "Job"} @ ${ev.company || "?"} — Score: ${ev.total_score || "?"}/100</h4>
        ${scoresHtml}
        <p style="margin-top:8px">${ev.summary || ""}</p>
        <div style="margin-top:8px;display:flex;gap:8px">
          <button class="btn btn-sm btn-secondary" onclick="generateFromEval(${ev.job_id},'cl')">✍️ Cover Letter</button>
          <button class="btn btn-sm btn-secondary" onclick="generateFromEval(${ev.job_id},'ip')">🎯 Interview Prep</button>
          <button class="btn btn-sm btn-danger" onclick="deleteEvaluation(${ev.id})">✕ Delete</button>
        </div>
      </div>`;
    }).join("");
  } catch (e) { toast("Failed to load evaluations: " + e.message, "error"); }
}

async function deleteEvaluation(id) {
  try {
    await api(`/api/evaluate/${id}`, { method: "DELETE" });
    toast("Deleted");
    loadEvaluations();
  } catch (e) { toast(e.message, "error"); }
}

function openEvaluateModal() {
  populateJobSelect("ev-job-select");
  openModal("modal-evaluate");
}

async function evaluateJob() {
  const jobId = $("#ev-job-select").value;
  const body = {
    url: $("#ev-url").value.trim(),
    title: $("#ev-title").value.trim(),
    company: $("#ev-company").value.trim(),
    description: $("#ev-description").value.trim(),
  };
  if (jobId) body.job_id = parseInt(jobId);
  if (!body.description && !jobId) return toast("Description required", "error");
  toast("Evaluating... this may take a moment");
  try {
    closeModal("modal-evaluate");
    const result = await api("/api/evaluate", { method: "POST", body });
    toast(`Evaluated! Score: ${result.evaluation?.total_score || "?"}/100`);
    loadEvaluations();
  } catch (e) { toast(e.message, "error"); }
}

async function generateFromEval(jobId, type) {
  const job = pipelineJobs.find(j => j.id === jobId);
  if (type === "cl") {
    toast("Generating cover letter...");
    try {
      const r = await api("/api/cover-letter/generate", {
        method: "POST",
        body: { job_id: jobId, title: job?.title, company: job?.company, description: job?.description },
      });
      toast("Cover letter generated!");
      // Switch tab
      $$(".sidebar .nav-item").forEach(i => { i.classList.remove("active"); if (i.dataset.section === "cover-letters") i.classList.add("active"); });
      $$(".section").forEach(s => s.classList.remove("active"));
      $("#sec-cover-letters").classList.add("active");
      loadCoverLetters();
    } catch (e) { toast(e.message, "error"); }
  } else {
    toast("Generating interview prep...");
    try {
      await api("/api/interview-prep/generate", {
        method: "POST",
        body: { job_id: jobId, title: job?.title, company: job?.company, description: job?.description },
      });
      toast("Interview prep generated!");
      $$(".sidebar .nav-item").forEach(i => { i.classList.remove("active"); if (i.dataset.section === "interview") i.classList.add("active"); });
      $$(".section").forEach(s => s.classList.remove("active"));
      $("#sec-interview").classList.add("active");
      loadInterviewPreps();
    } catch (e) { toast(e.message, "error"); }
  }
}

// ─── APPLICATIONS ────────────────────────────────────────────
async function loadApplications() {
  try {
    const data = await api("/api/tracker");
    const apps = Array.isArray(data) ? data : (data.applications || []);
    const method = $("#app-filter-method").value;
    const filtered = method ? apps.filter(a => a.method === method) : apps;
    $("#applications-body").innerHTML = filtered.length ? filtered.map(a =>
      `<tr><td class="truncate">${a.job_title || "—"}</td><td>${a.company || "—"}</td>
       <td class="text-sm">${a.method || "—"}</td><td>${statusBadge(a.status)}</td>
       <td class="text-muted text-sm">${fmtDate(a.applied_at)}</td></tr>`
    ).join("") : `<tr><td colspan="5" class="empty-state">No applications tracked yet.</td></tr>`;
  } catch (e) { toast("Failed to load applications: " + e.message, "error"); }
}

$("#app-filter-method").addEventListener("change", loadApplications);

// ─── PORTALS ─────────────────────────────────────────────────
async function loadPortals() {
  try {
    const portals = await api("/api/scan/portals");
    const list = Array.isArray(portals) ? portals : [];
    $("#portals-body").innerHTML = list.length ? list.map(p =>
      `<tr>
        <td>${p.company}</td>
        <td class="truncate"><a href="${p.careers_url}" target="_blank">${p.careers_url || "—"}</a></td>
        <td class="text-sm">${p.api_type || "—"}</td>
        <td class="text-muted text-sm">${fmtDate(p.last_scanned)}</td>
        <td><button class="btn btn-sm btn-danger" onclick="deletePortal(${p.id})">✕</button></td>
      </tr>`
    ).join("") : `<tr><td colspan="5" class="empty-state">No portals configured. Add job board portals to scan.</td></tr>`;
  } catch (e) { toast("Failed to load portals: " + e.message, "error"); }
}

function openAddPortalModal() { openModal("modal-add-portal"); }

async function addPortal() {
  const body = {
    company: $("#ap-company").value.trim(),
    careers_url: $("#ap-careers-url").value.trim(),
    api_type: $("#ap-api-type").value || null,
    api_url: $("#ap-api-url").value.trim() || null,
    title_filters: $("#ap-filters").value.trim() || null,
  };
  if (!body.company || !body.careers_url) return toast("Company and URL required", "error");
  try {
    await api("/api/scan/portals", { method: "POST", body });
    toast("Portal added!");
    closeModal("modal-add-portal");
    loadPortals();
  } catch (e) { toast(e.message, "error"); }
}

async function deletePortal(id) {
  if (!confirm("Delete portal?")) return;
  try {
    await api(`/api/scan/portals/${id}`, { method: "DELETE" });
    toast("Portal deleted");
    loadPortals();
  } catch (e) { toast(e.message, "error"); }
}

async function runScan() {
  toast("Scanning portals... this may take a while");
  try {
    const result = await api("/api/scan/run", { method: "POST", body: {} });
    const newJobs = result.newJobs || [];
    if (newJobs.length) {
      toast(`Found ${newJobs.length} new job(s)!`);
      $("#scan-results").innerHTML = `<h4 style="color:var(--green);margin-bottom:8px">✅ ${newJobs.length} new jobs found!</h4>
        <div class="table-wrap"><table><thead><tr><th>Title</th><th>Company</th><th>Source</th></tr></thead>
        <tbody>${newJobs.map(j => `<tr><td>${j.title}</td><td>${j.company}</td><td class="text-sm">${j.source || ""}</td></tr>`).join("")}</tbody>
        </table></div>`;
    } else {
      toast("No new jobs found");
      $("#scan-results").innerHTML = `<div class="report">No new jobs discovered in this scan run.</div>`;
    }
    loadPortals();
  } catch (e) { toast("Scan failed: " + e.message, "error"); }
}

// ─── CV ──────────────────────────────────────────────────────
async function loadCvVersions() {
  try {
    const data = await api("/api/cv");
    const cvs = Array.isArray(data) ? data : (data.versions || []);
    $("#cv-body").innerHTML = cvs.length ? cvs.map(c =>
      `<tr>
        <td class="truncate">${c.job_title || "—"}</td><td>${c.company || "—"}</td>
        <td class="text-sm truncate">${c.matched_keywords || "—"}</td>
        <td>${c.coverage ? `${c.coverage}%` : "—"}</td>
        <td class="text-muted text-sm">${fmtDate(c.created_at)}</td>
        <td><button class="btn btn-sm btn-secondary" onclick="downloadCv(${c.id})">⬇️</button></td>
      </tr>`
    ).join("") : `<tr><td colspan="6" class="empty-state">No CVs generated yet.</td></tr>`;
  } catch (e) { toast("Failed to load CVs: " + e.message, "error"); }
}

function openGenerateCvModal() {
  populateJobSelect("cv-job-select");
  openModal("modal-generate-cv");
}

async function generateCv() {
  const jobId = $("#cv-job-select").value;
  const body = {
    job_title: $("#cv-title").value.trim(),
    company: $("#cv-company").value.trim(),
    job_description: $("#cv-description").value.trim(),
  };
  if (jobId) body.job_id = parseInt(jobId);
  toast("Generating CV...");
  try {
    closeModal("modal-generate-cv");
    await api("/api/cv/generate", { method: "POST", body });
    toast("CV generated!");
    loadCvVersions();
  } catch (e) { toast(e.message, "error"); }
}

async function downloadCv(id) {
  window.open(`${API}/api/cv/${id}/download`, "_blank");
}

// ─── COVER LETTERS ───────────────────────────────────────────
async function loadCoverLetters() {
  try {
    const cls = await api("/api/cover-letter");
    const list = Array.isArray(cls) ? cls : [];
    if (!list.length) {
      $("#cover-letters-list").innerHTML = `<div class="empty-state"><div class="icon">✍️</div>No cover letters yet.</div>`;
      return;
    }
    $("#cover-letters-list").innerHTML = list.map(cl =>
      `<div class="report">
        <h4>${cl.title || "Job"} @ ${cl.company || "?"} <span class="text-sm text-muted">v${cl.version || 1} — ${cl.tone || "pro"} — ${fmtDate(cl.created_at)}</span></h4>
        <div style="margin-top:8px;white-space:pre-wrap">${cl.content || ""}</div>
        <div style="margin-top:8px"><button class="btn btn-sm btn-secondary" onclick="copyCL('${cl.id}')">📋 Copy</button>
        <button class="btn btn-sm btn-danger" onclick="deleteCL(${cl.id})">✕</button></div>
      </div>`
    ).join("");
  } catch (e) { toast("Failed to load cover letters: " + e.message, "error"); }
}

function copyCL(id) {
  const el = document.querySelector(`[onclick="copyCL('${id}')"]`);
  const text = el?.closest(".report")?.querySelector("div[style*='pre-wrap']")?.textContent;
  if (text) { navigator.clipboard.writeText(text); toast("Copied!"); }
}

async function deleteCL(id) {
  try {
    await api(`/api/cover-letter/${id}`, { method: "DELETE" });
    toast("Deleted");
    loadCoverLetters();
  } catch (e) { toast(e.message, "error"); }
}

function openGenerateCoverLetterModal() {
  populateJobSelect("cl-job-select");
  openModal("modal-cover-letter");
}

async function generateCoverLetter() {
  const jobId = $("#cl-job-select").value;
  const body = {
    tone: $("#cl-tone").value,
    title: $("#cl-title").value.trim(),
    company: $("#cl-company").value.trim(),
    description: $("#cl-description").value.trim(),
  };
  if (jobId) body.job_id = parseInt(jobId);
  toast("Generating cover letter...");
  try {
    closeModal("modal-cover-letter");
    await api("/api/cover-letter/generate", { method: "POST", body });
    toast("Cover letter generated!");
    loadCoverLetters();
  } catch (e) { toast(e.message, "error"); }
}

// ─── INTERVIEW PREP ──────────────────────────────────────────
async function loadInterviewPreps() {
  try {
    // Get all jobs that have interview prep
    const jobs = await api("/api/pipeline").catch(() => []);
    const jobList = Array.isArray(jobs) ? jobs : [];
    const preps = [];
    for (const j of jobList.slice(0, 20)) {
      try {
        const p = await api(`/api/interview-prep/${j.id}`);
        if (p && !p.error) preps.push({ ...p, job: j });
      } catch { /* no prep for this job */ }
    }
    if (!preps.length) {
      $("#interview-list").innerHTML = `<div class="empty-state"><div class="icon">🎯</div>No interview preps generated yet.</div>`;
      return;
    }
    $("#interview-list").innerHTML = preps.map(p => {
      const rounds = p.rounds || "—";
      let questionsHtml = "";
      if (p.technical_questions) {
        const qs = typeof p.technical_questions === "string" ? JSON.parse(p.technical_questions) : p.technical_questions;
        if (Array.isArray(qs) && qs.length) {
          questionsHtml += `<h4 style="color:var(--accent);margin:8px 0 4px">Technical Questions</h4><ul>${qs.map(q => `<li>${q}</li>`).join("")}</ul>`;
        }
      }
      if (p.behavioral_questions) {
        const qs = typeof p.behavioral_questions === "string" ? JSON.parse(p.behavioral_questions) : p.behavioral_questions;
        if (Array.isArray(qs) && qs.length) {
          questionsHtml += `<h4 style="color:var(--accent);margin:8px 0 4px">Behavioral Questions</h4><ul>${qs.map(q => `<li>${q}</li>`).join("")}</ul>`;
        }
      }
      return `<div class="report">
        <h4>🎯 ${p.job?.title || "Job"} @ ${p.job?.company || "?"}</h4>
        <p><strong>Expected Rounds:</strong> ${rounds}</p>
        ${questionsHtml}
        <div style="margin-top:8px"><button class="btn btn-sm btn-danger" onclick="deleteInterviewPrep(${p.id})">✕ Delete</button></div>
      </div>`;
    }).join("");
  } catch (e) { toast("Failed to load interview preps: " + e.message, "error"); }
}

function openInterviewPrepModal() {
  populateJobSelect("ip-job-select");
  openModal("modal-interview-prep");
}

async function generateInterviewPrep() {
  const jobId = $("#ip-job-select").value;
  const body = {
    title: $("#ip-title").value.trim(),
    company: $("#ip-company").value.trim(),
    description: $("#ip-description").value.trim(),
  };
  if (jobId) body.job_id = parseInt(jobId);
  toast("Generating interview prep...");
  try {
    closeModal("modal-interview-prep");
    await api("/api/interview-prep/generate", { method: "POST", body });
    toast("Interview prep generated!");
    loadInterviewPreps();
  } catch (e) { toast(e.message, "error"); }
}

async function deleteInterviewPrep(id) {
  try {
    await api(`/api/interview-prep/${id}`, { method: "DELETE" });
    toast("Deleted");
    loadInterviewPreps();
  } catch (e) { toast(e.message, "error"); }
}

// ─── COMPARE ─────────────────────────────────────────────────
async function loadRankable() {
  try {
    const data = await api("/api/compare/rankable");
    const jobs = Array.isArray(data) ? data : [];
    if (!jobs.length) {
      $("#compare-selection").innerHTML = `<div class="empty-state">Evaluate at least 2 jobs first to compare them.</div>`;
      return;
    }
    $("#compare-selection").innerHTML = `<p class="text-sm text-muted" style="margin-bottom:8px">Select 2+ jobs to compare:</p>
      <div class="table-wrap"><table><thead><tr><th></th><th>Title</th><th>Company</th><th>Score</th></tr></thead>
      <tbody>${jobs.map(j => `<tr>
        <td><input type="checkbox" class="cmp-check" data-id="${j.id}"></td>
        <td>${j.title || "—"}</td><td>${j.company || "—"}</td><td>${scoreBar(j.score)}</td>
      </tr>`).join("")}</tbody></table></div>`;
  } catch (e) { toast("Failed to load rankable jobs: " + e.message, "error"); }
}

async function runComparison() {
  const checked = $$(".cmp-check:checked");
  const ids = Array.from(checked).map(c => parseInt(c.dataset.id));
  if (ids.length < 2) return toast("Select at least 2 jobs", "error");
  toast("Comparing...");
  try {
    const result = await api("/api/compare", { method: "POST", body: { job_ids: ids } });
    const r = result;
    let html = `<h4 style="color:var(--accent);margin-bottom:12px">Comparison Results</h4>`;
    if (r.ranking && r.ranking.length) {
      html += `<div class="table-wrap"><table><thead><tr><th>#</th><th>Job</th><th>Company</th><th>Score</th></tr></thead>
        <tbody>${r.ranking.map((j, i) => `<tr><td><strong>${i + 1}</strong></td><td>${j.title}</td><td>${j.company}</td><td>${scoreBar(j.score)}</td></tr>`).join("")}</tbody></table></div>`;
    }
    if (r.recommendation) {
      html += `<div class="report"><h4>💡 Recommendation</h4>${r.recommendation}</div>`;
    }
    if (r.matrix) {
      html += `<div class="report"><h4>📊 Dimension Matrix</h4><pre>${JSON.stringify(r.matrix, null, 2)}</pre></div>`;
    }
    $("#compare-results").innerHTML = html;
  } catch (e) { toast("Comparison failed: " + e.message, "error"); }
}

// ─── PROFILE ─────────────────────────────────────────────────
async function loadProfile() {
  try {
    const p = await api("/api/profile");
    const fields = [
      "full_name", "email", "phone", "linkedin", "location", "title",
      "portfolio", "github", "headline", "experience", "skills", "education",
      "languages", "availability", "salary_expectation", "salary_min",
      "visa_status", "location_flexibility", "cv_text", "cover_letter_template",
    ];
    fields.forEach(f => {
      const el = $(`#p-${f}`);
      if (el) el.value = p[f] || "";
    });
    // JSON fields
    ["superpowers", "proof_points", "target_roles"].forEach(f => {
      const el = $(`#p-${f}`);
      if (el) el.value = p[f] ? JSON.stringify(p[f]) : "";
    });
    const el = $(`#p-exit_narrative`);
    if (el) el.value = p.exit_narrative || "";
  } catch (e) { toast("Failed to load profile: " + e.message, "error"); }
}

$("#profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = {};
  const fields = [
    "full_name", "email", "phone", "linkedin", "location", "title",
    "portfolio", "github", "headline", "experience", "skills", "education",
    "languages", "availability", "salary_expectation", "salary_min",
    "visa_status", "location_flexibility", "cv_text", "cover_letter_template",
    "exit_narrative",
  ];
  fields.forEach(f => {
    const val = $(`#p-${f}`)?.value?.trim();
    if (val) body[f] = val;
  });
  ["superpowers", "proof_points", "target_roles"].forEach(f => {
    const val = $(`#p-${f}`)?.value?.trim();
    if (val) { try { body[f] = JSON.parse(val); } catch { body[f] = val; } }
  });
  try {
    await api("/api/profile", { method: "PUT", body });
    toast("Profile saved!");
  } catch (e) { toast(e.message, "error"); }
});

// ─── SESSIONS ────────────────────────────────────────────────
async function loadSessions() {
  try {
    const data = await api("/api/tracker/sessions");
    const sessions = Array.isArray(data) ? data : (data.sessions || []);
    $("#sessions-body").innerHTML = sessions.length ? sessions.map(s =>
      `<tr>
        <td class="text-sm">${fmtDate(s.started_at)}</td>
        <td class="truncate">${s.keywords || "—"}</td><td>${s.location || "—"}</td>
        <td>${s.jobs_found || 0}</td><td class="green">${s.jobs_applied || 0}</td>
        <td>${s.jobs_skipped || 0}</td><td class="red">${s.jobs_failed || 0}</td>
        <td class="text-sm">${s.duration ? Math.round(s.duration / 60) + "m" : "—"}</td>
      </tr>`
    ).join("") : `<tr><td colspan="8" class="empty-state">No sessions recorded yet.</td></tr>`;
  } catch (e) { toast("Failed to load sessions: " + e.message, "error"); }
}

// ─── Populate job selects ────────────────────────────────────
async function populateJobSelect(selectId) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  try {
    const jobs = await api("/api/pipeline");
    const list = Array.isArray(jobs) ? jobs : [];
    sel.innerHTML = `<option value="">-- select --</option>` +
      list.map(j => `<option value="${j.id}">${j.title || "—"} @ ${j.company || "?"}</option>`).join("");
  } catch { /* keep existing options */ }
}

// ─── AUTO-PIPELINE ───────────────────────────────────────────
async function runAutoPipeline() {
  const desc = $("#ap-description").value?.trim();
  if (!desc) return toast("Paste a job description first", "error");

  const body = {
    job_title: $("#ap-title").value?.trim(),
    company: $("#ap-company").value?.trim(),
    url: $("#ap-url").value?.trim(),
    description: desc,
    skip_cv: $("#ap-skip-cv").checked,
    skip_cover_letter: $("#ap-skip-cl").checked,
    skip_answers: $("#ap-skip-answers").checked,
  };

  try {
    toast("Running pipeline... this may take a moment");
    const result = await api("/api/auto-pipeline", { method: "POST", body });
    const steps = result.steps || [];
    const errors = result.errors || [];

    let html = `<div class="card" style="padding:16px">
      <h4 style="color:var(--green)">Pipeline completed — ${steps.length} steps</h4>
      <p class="text-sm text-muted" style="margin-top:4px">Job ID: ${result.job_id}</p>`;

    if (result.evaluation) {
      html += `<div style="margin-top:12px"><strong>Evaluation:</strong> Score ${result.evaluation.weighted_score}/5 — ${result.evaluation.archetype || "—"}</div>`;
      if (result.evaluation.positioning) html += `<p class="text-sm" style="margin-top:4px">${result.evaluation.positioning}</p>`;
    }
    if (result.cv) {
      html += `<div style="margin-top:8px"><strong>CV:</strong> ${result.cv.filename} (coverage: ${Math.round((result.cv.coverage || 0) * 100)}%${result.cv.ai_rewritten ? ", AI-rewritten" : ""})</div>`;
    }
    if (result.cover_letter) {
      html += `<div style="margin-top:8px"><strong>Cover Letter:</strong> ${result.cover_letter.length} chars (${result.cover_letter.language})</div>`;
    }
    if (result.draft_answers) {
      html += `<div style="margin-top:8px"><strong>Draft Answers:</strong> ${Object.keys(result.draft_answers).length} fields pre-filled</div>`;
    }
    if (errors.length > 0) {
      html += `<div style="margin-top:12px;color:var(--orange)"><strong>Warnings:</strong><ul style="margin-top:4px">`;
      errors.forEach(e => html += `<li class="text-sm">${e.step}: ${e.error}</li>`);
      html += `</ul></div>`;
    }
    html += `</div>`;
    $("#ap-results").innerHTML = html;
    toast("Pipeline done!", "success");
  } catch (e) { toast(e.message, "error"); }
}

// ─── OUTREACH ────────────────────────────────────────────────
async function generateOutreach() {
  const title = $("#or-title").value?.trim();
  const company = $("#or-company").value?.trim();
  if (!title && !company) return toast("Enter job title or company", "error");

  try {
    toast("Generating outreach messages...");
    const result = await api("/api/outreach/generate", {
      method: "POST",
      body: { job_title: title, company, job_description: $("#or-description").value?.trim() },
    });
    loadOutreach();
    toast(`Generated ${result.count || 0} messages`, "success");
  } catch (e) { toast(e.message, "error"); }
}

async function loadOutreach() {
  try {
    const data = await api("/api/outreach");
    const msgs = data.messages || [];
    $("#outreach-count").textContent = `(${msgs.length})`;
    if (msgs.length === 0) {
      $("#outreach-list").innerHTML = `<p class="empty-state">No outreach messages yet.</p>`;
      return;
    }
    $("#outreach-list").innerHTML = msgs.map(m => `
      <div class="card" style="padding:12px;margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong>${m.target_role || "general"} — ${m.message_variant || ""}</strong>
          <span class="text-sm text-muted">${m.job_title ? m.job_title + " @ " + (m.company || "") : ""}</span>
        </div>
        <p style="margin-top:8px;white-space:pre-wrap;font-size:13px">${m.message_text || ""}</p>
        <div style="margin-top:6px;display:flex;gap:8px">
          <button class="btn btn-secondary btn-sm" onclick="navigator.clipboard.writeText(this.parentElement.previousElementSibling.textContent);toast('Copied!')">Copy</button>
          <button class="btn btn-secondary btn-sm" style="color:var(--red)" onclick="deleteOutreach(${m.id})">Delete</button>
        </div>
      </div>
    `).join("");
  } catch (e) { toast("Failed: " + e.message, "error"); }
}

async function deleteOutreach(id) {
  try { await api(`/api/outreach/${id}`, { method: "DELETE" }); loadOutreach(); } catch {}
}

// ─── STORY BANK ──────────────────────────────────────────────
function showAddStoryForm() {
  document.getElementById("story-form").style.display = "block";
}

async function saveStory() {
  const body = {
    title: $("#st-title").value?.trim(),
    situation: $("#st-situation").value?.trim(),
    task: $("#st-task").value?.trim(),
    action: $("#st-action").value?.trim(),
    result: $("#st-result").value?.trim(),
    reflection: $("#st-reflection").value?.trim(),
    competencies: ($("#st-competencies").value || "").split(",").map(s => s.trim()).filter(Boolean),
    tags: ($("#st-tags").value || "").split(",").map(s => s.trim()).filter(Boolean),
  };

  if (!body.title || !body.situation || !body.action || !body.result) {
    return toast("Title, Situation, Action, and Result are required", "error");
  }

  try {
    await api("/api/stories", { method: "POST", body });
    document.getElementById("story-form").style.display = "none";
    ["st-title", "st-situation", "st-task", "st-action", "st-result", "st-reflection", "st-competencies", "st-tags"]
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
    loadStories();
    toast("Story saved!", "success");
  } catch (e) { toast(e.message, "error"); }
}

async function loadStories() {
  try {
    const data = await api("/api/stories");
    const stories = data.stories || [];
    $("#stories-count").textContent = `(${stories.length})`;
    if (stories.length === 0) {
      $("#stories-list").innerHTML = `<p class="empty-state">No stories yet. Add your STAR stories for interviews.</p>`;
      return;
    }
    $("#stories-list").innerHTML = stories.map(s => `
      <div class="card" style="padding:14px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between">
          <strong>${s.title}</strong>
          <span class="text-sm text-muted">${(s.competencies || []).join(", ")}</span>
        </div>
        <div style="margin-top:8px;font-size:13px">
          <p><strong>S:</strong> ${s.situation}</p>
          ${s.task ? `<p><strong>T:</strong> ${s.task}</p>` : ""}
          <p><strong>A:</strong> ${s.action}</p>
          <p><strong>R:</strong> ${s.result}</p>
          ${s.reflection ? `<p style="color:var(--accent2)"><strong>Reflection:</strong> ${s.reflection}</p>` : ""}
        </div>
        <div style="margin-top:6px">
          ${(s.tags || []).map(t => `<span style="background:var(--card);padding:2px 8px;border-radius:4px;font-size:11px;margin-right:4px">${t}</span>`).join("")}
          <button class="btn btn-secondary btn-sm" style="float:right;color:var(--red)" onclick="deleteStory(${s.id})">Delete</button>
        </div>
      </div>
    `).join("");
  } catch (e) { toast("Failed: " + e.message, "error"); }
}

async function deleteStory(id) {
  try { await api(`/api/stories/${id}`, { method: "DELETE" }); loadStories(); } catch {}
}

// ─── ANALYTICS ───────────────────────────────────────────────
async function loadAnalytics() {
  try {
    const [funnelData, scoresData, blockersData, techData] = await Promise.all([
      api("/api/analytics/funnel"),
      api("/api/analytics/score-outcomes"),
      api("/api/analytics/blockers"),
      api("/api/analytics/tech-stacks"),
    ]);

    // Funnel
    const funnel = funnelData.funnel || [];
    $("#analytics-funnel").innerHTML = `<div class="table-wrap"><table><thead><tr><th>Stage</th><th>Count</th><th>Rate</th></tr></thead><tbody>` +
      funnel.map(f => `<tr><td>${f.stage}</td><td>${f.count}</td><td>${f.rate}%</td></tr>`).join("") +
      `</tbody></table></div>`;

    // Scores
    const avg = scoresData.avg_scores_by_outcome || {};
    const dist = scoresData.distribution || {};
    $("#analytics-scores").innerHTML = `<div class="stats-grid">` +
      Object.entries(avg).map(([k, v]) => `<div class="stat-card"><div class="label">${k} (${dist[k] || 0})</div><div class="value ${k === "offer" ? "green" : k === "rejected" ? "red" : "blue"}">${v}</div></div>`).join("") +
      `</div>`;

    // Blockers
    const gaps = blockersData.top_gap_skills || [];
    $("#analytics-blockers").innerHTML = gaps.length ? `<div class="table-wrap"><table><thead><tr><th>Skill Gap</th><th>Frequency</th><th>In Rejections</th></tr></thead><tbody>` +
      gaps.slice(0, 10).map(g => `<tr><td>${g.skill}</td><td>${g.total}</td><td class="red">${g.rejected}</td></tr>`).join("") +
      `</tbody></table></div>` : `<p class="text-sm text-muted">Not enough data yet.</p>`;

    // Tech
    const tech = techData.tech_stacks || [];
    $("#analytics-tech").innerHTML = tech.length ? `<div class="table-wrap"><table><thead><tr><th>Technology</th><th>Demand</th><th>You Have</th><th>Gap</th><th>Coverage</th></tr></thead><tbody>` +
      tech.slice(0, 15).map(t => `<tr><td>${t.tech}</td><td>${t.demand}</td><td class="green">${t.have}</td><td class="red">${t.gap}</td><td>${t.coverage}%</td></tr>`).join("") +
      `</tbody></table></div>` : `<p class="text-sm text-muted">Not enough data yet.</p>`;
  } catch (e) { toast("Analytics error: " + e.message, "error"); }
}

// ─── RESEARCH ────────────────────────────────────────────────
async function runResearch() {
  const company = $("#re-company").value?.trim();
  if (!company) return toast("Enter a company name", "error");

  try {
    toast("Researching " + company + "...");
    const data = await api("/api/research/company", {
      method: "POST",
      body: {
        company,
        job_title: $("#re-title").value?.trim(),
        job_description: $("#re-description").value?.trim(),
      },
    });

    let html = `<div class="card" style="padding:16px">
      <h4 style="color:var(--accent)">${company} ${data.cached ? "(cached)" : ""}</h4>`;

    // Render each research axis
    const axes = ["ai_strategy", "recent_movements", "engineering_culture", "probable_challenges",
                  "competitors", "candidate_angle", "interview_intelligence", "culture_signals"];
    for (const key of axes) {
      if (data[key]) {
        const label = key.replace(/_/g, " ").replace(/\b\w/g, l => l.toUpperCase());
        const val = typeof data[key] === "string" ? data[key] : JSON.stringify(data[key], null, 2);
        html += `<div style="margin-top:12px"><strong>${label}:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${val}</p></div>`;
      }
    }
    html += `</div>`;
    $("#research-results").innerHTML = html;
    toast("Research complete!", "success");
  } catch (e) { toast(e.message, "error"); }
}

async function loadResearchList() {
  try {
    const data = await api("/api/research");
    const items = data.research || [];
    $("#research-count").textContent = `(${items.length})`;
    if (items.length === 0) {
      $("#research-results").innerHTML = `<p class="empty-state">No research cached yet.</p>`;
      return;
    }
    $("#research-results").innerHTML = items.map(r => `
      <div class="card" style="padding:10px;margin-bottom:6px;cursor:pointer" onclick="viewResearch(${r.id})">
        <strong>${r.company}</strong>
        <span class="text-sm text-muted" style="margin-left:12px">${fmtDate(r.created_at)}</span>
      </div>
    `).join("");
  } catch (e) { toast("Failed: " + e.message, "error"); }
}

async function viewResearch(id) {
  try {
    const data = await api(`/api/research/${id}`);
    $("#re-company").value = data.company || "";
    const axes = ["ai_strategy", "recent_movements", "engineering_culture", "probable_challenges",
                  "competitors", "candidate_angle", "interview_intelligence", "culture_signals"];
    let html = `<div class="card" style="padding:16px"><h4 style="color:var(--accent)">${data.company || ""}</h4>`;
    for (const key of axes) {
      if (data[key]) {
        const label = key.replace(/_/g, " ").replace(/\b\w/g, l => l.toUpperCase());
        const val = typeof data[key] === "string" ? data[key] : JSON.stringify(data[key], null, 2);
        html += `<div style="margin-top:12px"><strong>${label}:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${val}</p></div>`;
      }
    }
    html += `</div>`;
    $("#research-results").innerHTML = html;
  } catch (e) { toast("Failed: " + e.message, "error"); }
}

// ─── Navigation helper ───────────────────────────────────────
function navigateTo(section) {
  const item = document.querySelector(`.nav-item[data-section="${section}"]`);
  if (item) item.click();
}

// ─── Setup Wizard ────────────────────────────────────────────
let wizardStep = 1;

async function checkWizardNeeded() {
  try {
    const profile = await api("/api/profile").catch(() => ({}));
    const hasName = profile.full_name && profile.full_name.trim();
    const hasSkills = profile.skills && profile.skills.trim();
    const hasCv = profile.cv_text && profile.cv_text.trim();
    if (!hasName || !hasSkills || !hasCv) {
      $("#setup-wizard").style.display = "block";
      // Pre-fill wizard from existing profile
      if (profile.full_name) $("#wiz-name").value = profile.full_name;
      if (profile.email) $("#wiz-email").value = profile.email;
      if (profile.phone) $("#wiz-phone").value = profile.phone;
      if (profile.location) $("#wiz-location").value = profile.location;
      if (profile.linkedin) $("#wiz-linkedin").value = profile.linkedin;
      if (profile.title) $("#wiz-title").value = profile.title;
      if (profile.experience) $("#wiz-experience").value = profile.experience;
      if (profile.skills) $("#wiz-skills").value = profile.skills;
      if (profile.education) $("#wiz-education").value = profile.education;
      if (profile.languages) $("#wiz-languages").value = profile.languages;
      if (profile.cv_text) $("#wiz-cv").value = profile.cv_text;
      if (profile.salary_expectation) $("#wiz-salary").value = profile.salary_expectation;
      if (profile.availability) $("#wiz-availability").value = profile.availability;
      if (profile.visa_status) $("#wiz-visa").value = profile.visa_status;
      if (profile.exit_narrative) $("#wiz-narrative").value = profile.exit_narrative;

      try {
        if (profile.target_roles) {
          const roles = JSON.parse(profile.target_roles);
          if (Array.isArray(roles)) $("#wiz-targets").value = roles.join(", ");
        }
        if (profile.proof_points) {
          const pts = JSON.parse(profile.proof_points);
          if (Array.isArray(pts)) $("#wiz-proofs").value = pts.map((p, i) => `${i+1}. ${typeof p === "string" ? p : p.title}`).join("\n");
        }
      } catch {}
    }
  } catch {}
}

function goWizardStep(n) {
  wizardStep = n;
  $$(".wizard-step").forEach(s => {
    const sn = parseInt(s.dataset.wstep);
    s.classList.remove("active", "done");
    if (sn === n) s.classList.add("active");
    else if (sn < n) s.classList.add("done");
  });
  $$(".wizard-page").forEach(p => p.style.display = "none");
  $(`#wiz-${n}`).style.display = "block";
  $("#wiz-prev").style.visibility = n === 1 ? "hidden" : "visible";
  if (n === 4) {
    $("#wiz-next").textContent = "✓ Finish Setup";
    $("#wiz-next").onclick = finishWizard;
  } else {
    $("#wiz-next").textContent = "Next →";
    $("#wiz-next").onclick = wizardNext;
  }
}

function wizardNext() {
  if (wizardStep < 4) goWizardStep(wizardStep + 1);
}
function wizardPrev() {
  if (wizardStep > 1) goWizardStep(wizardStep - 1);
}

async function finishWizard() {
  const proofLines = ($("#wiz-proofs").value || "").split("\n").filter(l => l.trim());
  const proofPoints = proofLines.map(l => l.replace(/^\d+\.\s*/, "")).filter(Boolean);
  const targetRoles = ($("#wiz-targets").value || "").split(",").map(s => s.trim()).filter(Boolean);

  const profileData = {
    full_name: $("#wiz-name").value,
    email: $("#wiz-email").value,
    phone: $("#wiz-phone").value,
    location: $("#wiz-location").value,
    linkedin: $("#wiz-linkedin").value,
    title: $("#wiz-title").value,
    experience: $("#wiz-experience").value,
    skills: $("#wiz-skills").value,
    education: $("#wiz-education").value,
    languages: $("#wiz-languages").value,
    cv_text: $("#wiz-cv").value,
    salary_expectation: $("#wiz-salary").value,
    availability: $("#wiz-availability").value,
    visa_status: $("#wiz-visa").value,
    exit_narrative: $("#wiz-narrative").value,
    target_roles: JSON.stringify(targetRoles),
    proof_points: JSON.stringify(proofPoints),

  };
  try {
    await api("/api/profile", { method: "PUT", body: profileData });
    toast("Profile saved! You're all set.", "success");
    $("#setup-wizard").style.display = "none";
    loadOverview();
  } catch (e) { toast("Save failed: " + e.message, "error"); }
}

function closeWizardAndGo(section) {
  $("#setup-wizard").style.display = "none";
  navigateTo(section);
}

// ─── Smart Suggestions ──────────────────────────────────────
async function loadSuggestions() {
  try {
    const [profile, jobs, apps, evals] = await Promise.all([
      api("/api/profile").catch(() => ({})),
      api("/api/pipeline").catch(() => []),
      api("/api/tracker").catch(() => ({ applications: [] })),
      api("/api/evaluate").catch(() => []),
    ]);
    const suggestions = [];
    const jobList = Array.isArray(jobs) ? jobs : [];
    const appList = Array.isArray(apps) ? apps : (apps.applications || []);
    const evalList = Array.isArray(evals) ? evals : [];

    if (!profile.full_name) suggestions.push('<a href="#" onclick="navigateTo(\'profile\');return false">Complete your profile</a> — name, skills, and CV are needed for AI features');
    if (!profile.cv_text) suggestions.push('<a href="#" onclick="navigateTo(\'profile\');return false">Add your CV text</a> — needed for CV tailoring and job evaluation');
    if (!profile.skills) suggestions.push('<a href="#" onclick="navigateTo(\'profile\');return false">Add your skills</a> — improves job matching accuracy');
    if (jobList.length === 0) suggestions.push('<a href="#" onclick="navigateTo(\'portals\');return false">Scan job portals</a> — discover jobs from 45+ companies automatically');
    if (evalList.length === 0 && jobList.length > 0) suggestions.push(`<a href="#" onclick="navigateTo('auto-pipeline');return false">Evaluate your ${jobList.length} jobs</a> — get AI-powered match scores`);
    const pendingEval = jobList.filter(j => !j.score && j.description).length;
    if (pendingEval > 0) suggestions.push(`<strong>${pendingEval} jobs</strong> have descriptions but no evaluation — <a href="#" onclick="navigateTo('auto-pipeline');return false">run Auto-Pipeline</a>`);
    const highScoreNoApp = jobList.filter(j => j.score >= 75 && j.status !== "applied").length;
    if (highScoreNoApp > 0) suggestions.push(`<strong>${highScoreNoApp} high-scoring jobs</strong> haven't been applied to yet`);
    if (appList.filter(a => a.status === "interview").length > 0) suggestions.push('<a href="#" onclick="navigateTo(\'interview\');return false">Prepare for interviews</a> — you have upcoming interviews');

    if (suggestions.length > 0) {
      $("#suggestions-box").style.display = "block";
      $("#suggestions-list").innerHTML = suggestions.map(s => `<li>${s}</li>`).join("");
    } else {
      $("#suggestions-box").style.display = "none";
    }
  } catch {}
}

// ─── Training Evaluator ─────────────────────────────────────
async function evaluateTraining() {
  const name = $("#tr-name").value.trim();
  if (!name) return toast("Training name is required", "error");
  try {
    toast("Evaluating training...", "success");
    const data = await api("/api/training/evaluate", {
      method: "POST",
      body: {
        name,
        provider: $("#tr-provider").value,
        duration: $("#tr-duration").value,
        cost: $("#tr-cost").value,
        description: $("#tr-description").value,
        target_role: $("#tr-target").value,
      },
    });
    const dims = data.dimensions || {};
    const dimNames = {
      career_relevance: "Career Relevance",
      time_investment: "Time vs. Benefit",
      market_value: "Market Value",
      credential_recognition: "Credential Recognition",
      skill_gap_coverage: "Skill Gap Coverage",
      roi: "Return on Investment",
    };
    let html = `<div class="card" style="padding:16px">
      <h4 style="color:var(--accent)">${data.name || name}</h4>
      <div style="margin:12px 0"><strong>Overall Score:</strong> ${scoreBar(data.overall_score)}</div>
      <div class="scores-grid">`;
    for (const [key, label] of Object.entries(dimNames)) {
      const v = dims[key] || 0;
      html += `<div class="score-row"><span>${label}</span>${scoreBar(v)}</div>`;
    }
    html += `</div>`;
    if (data.verdict) html += `<div style="margin-top:12px"><strong>Verdict:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.verdict}</p></div>`;
    if (data.alternatives) html += `<div style="margin-top:12px"><strong>Alternatives:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.alternatives}</p></div>`;
    html += `</div>`;
    $("#training-results").innerHTML = html;
    toast("Training evaluated!", "success");
    loadTrainingHistory();
  } catch (e) { toast(e.message, "error"); }
}

async function loadTrainingHistory() {
  try {
    const data = await api("/api/training");
    const items = data.evaluations || [];
    if (items.length === 0) {
      $("#training-history").innerHTML = "No evaluations yet.";
      return;
    }
    $("#training-history").innerHTML = items.map(t => `
      <div class="card" style="padding:10px;margin-bottom:6px;cursor:pointer" onclick="viewTraining(${t.id})">
        <strong>${t.name}</strong>
        <span class="text-sm text-muted" style="margin-left:8px">${t.provider || ""}</span>
        <span style="margin-left:auto">${scoreBar(t.overall_score)}</span>
        <span class="text-sm text-muted" style="margin-left:12px">${fmtDate(t.created_at)}</span>
      </div>
    `).join("");
  } catch { $("#training-history").innerHTML = "Failed to load."; }
}

async function viewTraining(id) {
  try {
    const data = await api(`/api/training/${id}`);
    const dims = typeof data.dimensions === "string" ? JSON.parse(data.dimensions) : (data.dimensions || {});
    const dimNames = { career_relevance: "Career Relevance", time_investment: "Time vs. Benefit", market_value: "Market Value", credential_recognition: "Credential Recognition", skill_gap_coverage: "Skill Gap Coverage", roi: "Return on Investment" };
    let html = `<div class="card" style="padding:16px"><h4 style="color:var(--accent)">${data.name}</h4><div style="margin:12px 0"><strong>Overall:</strong> ${scoreBar(data.overall_score)}</div><div class="scores-grid">`;
    for (const [key, label] of Object.entries(dimNames)) { html += `<div class="score-row"><span>${label}</span>${scoreBar(dims[key] || 0)}</div>`; }
    html += `</div>`;
    if (data.verdict) html += `<div style="margin-top:12px"><strong>Verdict:</strong><p class="text-sm" style="white-space:pre-wrap">${data.verdict}</p></div>`;
    if (data.alternatives) html += `<div style="margin-top:12px"><strong>Alternatives:</strong><p class="text-sm" style="white-space:pre-wrap">${data.alternatives}</p></div>`;
    html += `</div>`;
    $("#training-results").innerHTML = html;
  } catch (e) { toast(e.message, "error"); }
}

// ─── Project Evaluator ──────────────────────────────────────
async function evaluateProject() {
  const name = $("#pj-name").value.trim();
  if (!name) return toast("Project name is required", "error");
  try {
    toast("Evaluating project...", "success");
    const data = await api("/api/project/evaluate", {
      method: "POST",
      body: {
        name,
        tech_stack: $("#pj-stack").value,
        status: $("#pj-status").value,
        time_budget: $("#pj-time").value,
        description: $("#pj-description").value,
        target_role: $("#pj-target").value,
      },
    });
    const dims = data.dimensions || {};
    const dimNames = {
      portfolio_impact: "Portfolio Impact",
      technical_depth: "Technical Depth",
      role_alignment: "Role Alignment",
      learning_value: "Learning Value",
      demo_potential: "Demo Potential",
      time_efficiency: "Time Efficiency",
    };
    let html = `<div class="card" style="padding:16px">
      <h4 style="color:var(--accent)">${data.name || name}</h4>
      <div style="margin:12px 0"><strong>Overall Score:</strong> ${scoreBar(data.overall_score)}</div>
      <div class="scores-grid">`;
    for (const [key, label] of Object.entries(dimNames)) {
      html += `<div class="score-row"><span>${label}</span>${scoreBar(dims[key] || 0)}</div>`;
    }
    html += `</div>`;
    if (data.mvp_plan) html += `<div style="margin-top:12px"><strong>80/20 MVP Plan:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.mvp_plan}</p></div>`;
    if (data.talking_points) html += `<div style="margin-top:12px"><strong>Interview Talking Points:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.talking_points}</p></div>`;
    html += `</div>`;
    $("#project-results").innerHTML = html;
    toast("Project evaluated!", "success");
    loadProjectHistory();
  } catch (e) { toast(e.message, "error"); }
}

async function loadProjectHistory() {
  try {
    const data = await api("/api/project");
    const items = data.evaluations || [];
    if (items.length === 0) { $("#project-history").innerHTML = "No evaluations yet."; return; }
    $("#project-history").innerHTML = items.map(p => `
      <div class="card" style="padding:10px;margin-bottom:6px;cursor:pointer" onclick="viewProject(${p.id})">
        <strong>${p.name}</strong>
        <span class="text-sm text-muted" style="margin-left:8px">${p.tech_stack || ""}</span>
        <span style="margin-left:auto">${scoreBar(p.overall_score)}</span>
        <span class="text-sm text-muted" style="margin-left:12px">${fmtDate(p.created_at)}</span>
      </div>
    `).join("");
  } catch { $("#project-history").innerHTML = "Failed to load."; }
}

async function viewProject(id) {
  try {
    const data = await api(`/api/project/${id}`);
    const dims = typeof data.dimensions === "string" ? JSON.parse(data.dimensions) : (data.dimensions || {});
    const dimNames = { portfolio_impact: "Portfolio Impact", technical_depth: "Technical Depth", role_alignment: "Role Alignment", learning_value: "Learning Value", demo_potential: "Demo Potential", time_efficiency: "Time Efficiency" };
    let html = `<div class="card" style="padding:16px"><h4 style="color:var(--accent)">${data.name}</h4><div style="margin:12px 0"><strong>Overall:</strong> ${scoreBar(data.overall_score)}</div><div class="scores-grid">`;
    for (const [key, label] of Object.entries(dimNames)) { html += `<div class="score-row"><span>${label}</span>${scoreBar(dims[key] || 0)}</div>`; }
    html += `</div>`;
    if (data.mvp_plan) html += `<div style="margin-top:12px"><strong>80/20 MVP Plan:</strong><p class="text-sm" style="white-space:pre-wrap">${data.mvp_plan}</p></div>`;
    if (data.talking_points) html += `<div style="margin-top:12px"><strong>Talking Points:</strong><p class="text-sm" style="white-space:pre-wrap">${data.talking_points}</p></div>`;
    html += `</div>`;
    $("#project-results").innerHTML = html;
  } catch (e) { toast(e.message, "error"); }
}

// ─── Negotiation Toolkit ────────────────────────────────────
async function generateNegotiation() {
  const company = $("#ng-company").value.trim();
  const title = $("#ng-title").value.trim();
  if (!company || !title) return toast("Company and title are required", "error");
  try {
    toast("Generating negotiation script...", "success");
    const data = await api("/api/negotiation/generate", {
      method: "POST",
      body: {
        company,
        title,
        their_offer: $("#ng-offer").value,
        your_target: $("#ng-target").value,
        locale: $("#ng-locale").value,
        scenario: $("#ng-scenario").value,
        context: $("#ng-context").value,
      },
    });
    let html = `<div class="card" style="padding:16px">
      <h4 style="color:var(--accent)">Negotiation: ${data.company || company} — ${data.title || title}</h4>`;
    if (data.market_insights) html += `<div style="margin-top:12px"><strong>📊 Market Insights:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.market_insights}</p></div>`;
    if (data.script) html += `<div style="margin-top:12px"><strong>📝 Script:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.script}</p></div>`;
    if (data.counter_arguments) html += `<div style="margin-top:12px"><strong>🛡️ Counter-Arguments:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.counter_arguments}</p></div>`;
    if (data.locale_benefits) html += `<div style="margin-top:12px"><strong>🌍 Locale-Specific Benefits:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.locale_benefits}</p></div>`;
    if (data.walkaway_signals) html += `<div style="margin-top:12px"><strong>🚪 Walk-Away Signals:</strong><p class="text-sm" style="margin-top:4px;white-space:pre-wrap">${data.walkaway_signals}</p></div>`;
    html += `</div>`;
    $("#negotiation-results").innerHTML = html;
    toast("Script ready!", "success");
    loadNegotiationHistory();
  } catch (e) { toast(e.message, "error"); }
}

async function loadNegotiationHistory() {
  try {
    const data = await api("/api/negotiation");
    const items = data.scripts || [];
    if (items.length === 0) { $("#negotiation-history").innerHTML = "No scripts generated yet."; return; }
    $("#negotiation-history").innerHTML = items.map(n => `
      <div class="card" style="padding:10px;margin-bottom:6px;cursor:pointer" onclick="viewNegotiation(${n.id})">
        <strong>${n.company} — ${n.title}</strong>
        <span class="text-sm text-muted" style="margin-left:8px">${n.scenario || ""}</span>
        <span class="text-sm text-muted" style="margin-left:12px">${fmtDate(n.created_at)}</span>
      </div>
    `).join("");
  } catch { $("#negotiation-history").innerHTML = "Failed to load."; }
}

async function viewNegotiation(id) {
  try {
    const data = await api(`/api/negotiation/${id}`);
    let html = `<div class="card" style="padding:16px"><h4 style="color:var(--accent)">${data.company} — ${data.title}</h4>`;
    for (const key of ["market_insights", "script", "counter_arguments", "locale_benefits", "walkaway_signals"]) {
      if (data[key]) {
        const label = key.replace(/_/g, " ").replace(/\b\w/g, l => l.toUpperCase());
        html += `<div style="margin-top:12px"><strong>${label}:</strong><p class="text-sm" style="white-space:pre-wrap">${data[key]}</p></div>`;
      }
    }
    html += `</div>`;
    $("#negotiation-results").innerHTML = html;
  } catch (e) { toast(e.message, "error"); }
}

// ─── Subscription Management ─────────────────────────────────
function isLoggedIn() {
  return !!localStorage.getItem("autoapply_token");
}

async function loadSubscription() {
  if (!isLoggedIn()) {
    $("#sub-not-logged").style.display = "block";
    $("#sub-logged").style.display = "none";
    return;
  }
  $("#sub-not-logged").style.display = "none";
  $("#sub-logged").style.display = "block";

  try {
    const data = await api("/api/subscription/status");
    const planNames = { free: "Free", monthly: "Monthly", yearly: "Yearly" };
    const statusNames = { free: "Free", trial: "Trial", active: "Active", past_due: "Past Due", canceled: "Canceled", expired: "Expired" };

    $("#sub-plan").textContent = planNames[data.subscription.plan] || "Free";
    $("#sub-status").textContent = statusNames[data.subscription.status] || data.subscription.status;
    $("#sub-days").textContent = data.days_left || "—";

    // Show/hide CTAs
    if (data.is_premium) {
      $("#sub-free-cta").style.display = "none";
      $("#sub-active-info").style.display = "block";
      const end = data.subscription.current_period_end;
      const cancelPending = data.subscription.cancel_at_period_end;
      let info = end ? `Renews on ${fmtDate(end)}` : "";
      if (cancelPending) info = `Cancels at end of period (${fmtDate(end)})`;
      $("#sub-renew-info").textContent = info;
    } else {
      $("#sub-free-cta").style.display = "block";
      $("#sub-active-info").style.display = "none";
    }

    // Applied codes
    if (data.applied_codes && data.applied_codes.length > 0) {
      $("#sub-applied-codes").innerHTML = data.applied_codes.map(c =>
        `<div style="margin-bottom:4px"><strong>${c.code}</strong> — ${c.days_granted} days granted on ${fmtDate(c.applied_at)}</div>`
      ).join("");
    } else {
      $("#sub-applied-codes").innerHTML = "No codes applied yet.";
    }
  } catch (e) {
    toast("Failed to load subscription: " + e.message, "error");
  }
}

async function subCheckout(plan) {
  try {
    const data = await api("/api/subscription/checkout", { method: "POST", body: { plan } });
    if (data.checkout_url) window.open(data.checkout_url, "_blank");
  } catch (e) { toast("Checkout failed: " + e.message, "error"); }
}

async function subPortal() {
  try {
    const data = await api("/api/subscription/portal", { method: "POST", body: {} });
    if (data.portal_url) window.open(data.portal_url, "_blank");
  } catch (e) { toast("Portal failed: " + e.message, "error"); }
}

async function subActivateCode() {
  const code = $("#sub-discount-code").value.trim();
  if (!code) return;
  try {
    const data = await api("/api/subscription/activate-code", { method: "POST", body: { code } });
    if (data.success) {
      toast(`Code activated! Premium until ${fmtDate(data.premium_until)}`, "success");
      $("#sub-discount-msg").textContent = data.message;
      $("#sub-discount-msg").style.color = "var(--green)";
      loadSubscription();
    } else {
      $("#sub-discount-msg").textContent = data.error;
      $("#sub-discount-msg").style.color = "var(--red)";
    }
  } catch (e) {
    $("#sub-discount-msg").textContent = e.message;
    $("#sub-discount-msg").style.color = "var(--red)";
  }
}

// ─── Account Management ──────────────────────────────────────
function loadAccountUI() {
  if (isLoggedIn()) {
    $("#acct-logged-out").style.display = "none";
    $("#acct-logged-in").style.display = "block";
    loadAccountInfo();
  } else {
    $("#acct-logged-out").style.display = "block";
    $("#acct-logged-in").style.display = "none";
  }
}

async function loadAccountInfo() {
  try {
    const data = await api("/api/auth/me");
    $("#acct-user-name").textContent = data.name || data.email;
    $("#acct-user-email").textContent = data.email;
    const planLabel = data.is_premium ? `Premium (${data.subscription.plan})` : "Free";
    $("#acct-user-plan").textContent = planLabel;
  } catch (e) {
    // Token might be invalid
    clearAuthToken();
    loadAccountUI();
    showAuthGate();
  }
}

async function acctLogin() {
  const email = $("#acct-login-email").value.trim();
  const password = $("#acct-login-pass").value;
  if (!email || !password) { $("#acct-login-msg").textContent = "Email and password required"; return; }
  try {
    const data = await api("/api/auth/login", { method: "POST", body: { email, password } });
    setAuthToken(data.token);
    toast("Logged in!", "success");
    loadAccountUI();
    loadSidebarUser();
  } catch (e) { $("#acct-login-msg").textContent = e.message; }
}

async function acctRegister() {
  const name = $("#acct-reg-name").value.trim();
  const email = $("#acct-reg-email").value.trim();
  const password = $("#acct-reg-pass").value;
  if (!email || !password) { $("#acct-reg-msg").textContent = "Email and password required"; return; }
  if (password.length < 8) { $("#acct-reg-msg").textContent = "Password must be at least 8 characters"; return; }
  try {
    const data = await api("/api/auth/register", { method: "POST", body: { email, password, name } });
    setAuthToken(data.token);
    toast("Account created!", "success");
    loadAccountUI();
    loadSidebarUser();
  } catch (e) { $("#acct-reg-msg").textContent = e.message; }
}

function acctLogout() {
  clearAuthToken();
  toast("Logged out", "success");
  loadAccountUI();
  showAuthGate();
  const el = $("#sidebar-user");
  if (el) el.style.display = "none";
}

// ─── Init ────────────────────────────────────────────────────
(async () => {
  bindAuthGateEvents();
  await hydrateAuthTokenFromChromeStorage();
  await checkBackend();

  // Check if user is authenticated
  if (!isLoggedIn()) {
    showAuthGate();
  } else {
    hideAuthGate();
    loadOverview();
    checkWizardNeeded();
    loadSuggestions();
    loadSidebarUser();
  }

  // Periodic health check
  setInterval(checkBackend, 30000);
})();
