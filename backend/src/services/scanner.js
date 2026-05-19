// ============================================================================
// Scanner Service — Portal scanning for job discovery via Puppeteer & APIs
// Supports: career pages (Puppeteer), Greenhouse API, Ashby API, Lever API
// ============================================================================

const puppeteer = require("puppeteer");

let browserInstance = null;

async function getBrowser() {
  if (!browserInstance || !browserInstance.isConnected()) {
    browserInstance = await puppeteer.launch({
      headless: "new",
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
    });
  }
  return browserInstance;
}

/**
 * Scan multiple portals for job listings
 */
async function scanPortals(portals, globalKeywords = []) {
  const allJobs = [];

  // Process portals in batches of 3
  for (let i = 0; i < portals.length; i += 3) {
    const batch = portals.slice(i, i + 3);
    const results = await Promise.allSettled(
      batch.map(portal => scanSinglePortal(portal, globalKeywords))
    );

    for (const result of results) {
      if (result.status === "fulfilled") {
        allJobs.push(...result.value);
      } else {
        console.warn("[Scanner] Portal scan failed:", result.reason?.message);
      }
    }
  }

  return allJobs;
}

/**
 * Scan a single portal using the appropriate method
 */
async function scanSinglePortal(portal, globalKeywords) {
  const keywords = [...globalKeywords, ...JSON.parse(portal.keywords || "[]")];
  const titleFilters = JSON.parse(portal.title_filters || "[]");

  let jobs = [];

  // Try API first if configured
  if (portal.api_type && portal.api_url) {
    try {
      jobs = await scanViaApi(portal);
    } catch (err) {
      console.warn(`[Scanner] API scan failed for ${portal.company}: ${err.message}`);
    }
  }

  // Fall back to career page scraping
  if (jobs.length === 0 && portal.careers_url) {
    try {
      jobs = await scanViaCareerPage(portal);
    } catch (err) {
      console.warn(`[Scanner] Page scan failed for ${portal.company}: ${err.message}`);
    }
  }

  // Apply title filters
  if (titleFilters.length > 0) {
    const filterLower = titleFilters.map(f => f.toLowerCase());
    jobs = jobs.filter(j => {
      const titleLower = (j.title || "").toLowerCase();
      return filterLower.some(f => titleLower.includes(f));
    });
  }

  // Tag with portal info
  return jobs.map(j => ({
    ...j,
    company: j.company || portal.company,
    portal_id: portal.id,
    source: "scan",
  }));
}

/**
 * Scan via ATS API (Greenhouse, Ashby, Lever)
 */
async function scanViaApi(portal) {
  const { api_type, api_url, company } = portal;

  if (api_type === "greenhouse") {
    return scanGreenhouse(api_url, company);
  } else if (api_type === "ashby") {
    return scanAshby(api_url, company);
  } else if (api_type === "lever") {
    return scanLever(api_url, company);
  }

  return [];
}

async function scanGreenhouse(apiUrl, company) {
  // Greenhouse API: https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs
  const response = await fetch(apiUrl, { headers: { Accept: "application/json" } });
  if (!response.ok) return [];
  const data = await response.json();

  return (data.jobs || []).map(j => ({
    title: j.title,
    url: j.absolute_url || `https://boards.greenhouse.io/${company}/jobs/${j.id}`,
    company,
    location: j.location?.name || "",
  }));
}

async function scanAshby(apiUrl, company) {
  // Ashby API: POST with { operationName: "ApiJobBoardWithTeams" }
  const response = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operationName: "ApiJobBoardWithTeams", variables: {}, query: "" }),
  });
  if (!response.ok) return [];
  const data = await response.json();

  const jobs = [];
  const postings = data?.data?.jobBoard?.jobPostings || data?.jobPostings || [];
  for (const p of postings) {
    jobs.push({
      title: p.title,
      url: p.externalLink || p.applicationUrl || "",
      company,
      location: p.locationName || "",
    });
  }
  return jobs;
}

async function scanLever(apiUrl, company) {
  // Lever API: https://api.lever.co/v0/postings/{company}
  const response = await fetch(apiUrl, { headers: { Accept: "application/json" } });
  if (!response.ok) return [];
  const data = await response.json();

  return (Array.isArray(data) ? data : []).map(j => ({
    title: j.text || "",
    url: j.hostedUrl || j.applyUrl || "",
    company,
    location: j.categories?.location || "",
  }));
}

/**
 * Scan career page via Puppeteer
 */
async function scanViaCareerPage(portal) {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.setUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
    await page.goto(portal.careers_url, { waitUntil: "networkidle2", timeout: 30000 });

    // Wait for content to load
    await new Promise(r => setTimeout(r, 2000));

    // Extract job listings from the page
    const jobs = await page.evaluate((company) => {
      const results = [];
      const seen = new Set();

      // Common selectors for job listings
      const selectors = [
        'a[href*="/jobs/"], a[href*="/careers/"], a[href*="/positions/"]',
        'a[href*="/job/"], a[href*="/career/"], a[href*="/opening/"]',
        'a[href*="greenhouse.io"], a[href*="lever.co"], a[href*="ashbyhq.com"]',
        'a[href*="workday.com"], a[href*="smartrecruiters"], a[href*="jobvite"]',
        '.job-listing a, .career-listing a, .opening a',
        '[class*="job"] a, [class*="career"] a, [class*="position"] a',
        '[data-job] a, [data-posting] a',
      ];

      for (const selector of selectors) {
        try {
          document.querySelectorAll(selector).forEach(el => {
            const href = el.href;
            if (!href || seen.has(href) || href === "#" || href.includes("javascript:")) return;
            seen.add(href);

            const title = el.textContent?.trim()?.replace(/\s+/g, " ").substring(0, 200);
            if (title && title.length > 3 && title.length < 200) {
              results.push({ title, url: href, company });
            }
          });
        } catch {}
      }

      return results;
    }, portal.company);

    return jobs;
  } catch (err) {
    console.warn(`[Scanner] Career page error for ${portal.company}:`, err.message);
    return [];
  } finally {
    await page.close();
  }
}

// Expired/closed job patterns (EN, FR, DE)
const EXPIRED_PATTERNS = [
  // English
  "no longer available", "position has been filled", "this job has expired",
  "this posting has expired", "job no longer accepting", "position is closed",
  "this role has been filled", "no longer accepting applications", "job has been removed",
  "this position is no longer", "listing has expired", "vacancy has been filled",
  "application deadline has passed", "this opportunity is closed",
  // French
  "cette offre n'est plus disponible", "poste pourvu", "offre expirée",
  "cette annonce a été clôturée", "poste n'est plus disponible", "offre fermée",
  "candidature n'est plus possible", "annonce expirée",
  // German
  "stelle ist nicht mehr verfügbar", "position wurde besetzt", "stellenanzeige abgelaufen",
  "diese stelle ist besetzt", "bewerbungsfrist abgelaufen", "anzeige nicht mehr aktiv",
];

/**
 * Check if a list of URLs are still live — enhanced with Puppeteer deep verification
 * @param {string[]} urls
 * @param {object} [options]
 * @param {boolean} [options.deep=false] - Use Puppeteer for content analysis
 */
async function checkLiveness(urls, options = {}) {
  const results = [];
  const useDeep = options.deep === true;

  for (const url of urls) {
    if (useDeep) {
      results.push(await deepLivenessCheck(url));
    } else {
      try {
        const response = await fetch(url, {
          method: "HEAD",
          redirect: "follow",
          signal: AbortSignal.timeout(10000),
        });
        results.push({ url, live: response.ok, status: response.status });
      } catch {
        results.push({ url, live: false, status: 0, reason: "unreachable" });
      }
    }
  }

  return results;
}

/**
 * Deep liveness check using Puppeteer — checks page content for expiry signals
 */
async function deepLivenessCheck(url) {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.setUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    );

    const response = await page.goto(url, { waitUntil: "networkidle2", timeout: 20000 });
    const status = response?.status() || 0;
    const finalUrl = page.url();

    // Check HTTP status
    if (status >= 400) {
      return { url, live: false, status, reason: "http_error" };
    }

    // Detect redirect to generic career page (lost the specific job)
    const redirected = finalUrl !== url;
    const redirectToGeneric = redirected && (
      /\/(careers|jobs|openings)\/?(\?.*)?$/i.test(finalUrl) ||
      finalUrl.replace(/\/$/, "") === new URL(url).origin
    );
    if (redirectToGeneric) {
      return { url, live: false, status, reason: "redirect_to_generic", redirected_to: finalUrl };
    }

    // Get page text content
    const bodyText = await page.evaluate(() =>
      (document.body?.innerText || "").toLowerCase().substring(0, 5000)
    );

    // Check against expired patterns
    for (const pattern of EXPIRED_PATTERNS) {
      if (bodyText.includes(pattern)) {
        return { url, live: false, status, reason: "expired_content", matched_pattern: pattern };
      }
    }

    // Check for presence of apply button as strong positive signal
    const hasApplyButton = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll(
        'button, a[role="button"], input[type="submit"], a.apply, [class*="apply"]'
      ));
      return btns.some(b => /apply|postuler|bewerben|candidater/i.test(b.textContent || ""));
    });

    // Very short content is suspicious
    const contentLength = bodyText.length;
    if (contentLength < 100 && !hasApplyButton) {
      return { url, live: false, status, reason: "empty_page" };
    }

    return {
      url,
      live: true,
      status,
      has_apply_button: hasApplyButton,
      content_length: contentLength,
      redirected: redirected ? finalUrl : null,
    };
  } catch (err) {
    return { url, live: false, status: 0, reason: "error", error: err.message };
  } finally {
    await page.close();
  }
}

async function closeBrowser() {
  if (browserInstance) {
    await browserInstance.close();
    browserInstance = null;
  }
}

module.exports = { scanPortals, checkLiveness, closeBrowser };
