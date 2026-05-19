// ============================================================================
// Scraper Service — External form detection & submission via Puppeteer
// ============================================================================

const puppeteer = require("puppeteer");

let browserInstance = null;

async function getBrowser() {
  if (!browserInstance || !browserInstance.isConnected()) {
    browserInstance = await puppeteer.launch({
      headless: "new",
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
      ],
    });
  }
  return browserInstance;
}

/**
 * Detect form fields on an external job application page.
 * Returns an array of field descriptors: { name, label, type, required, options }
 */
async function detectFormFields(url) {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.setUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    );
    await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });

    // Wait for form elements to load
    await page.waitForSelector(
      'input, textarea, select, [role="textbox"]',
      { timeout: 10000 }
    ).catch(() => {});

    const fields = await page.evaluate(() => {
      const results = [];
      const seen = new Set();

      function getLabel(el) {
        // Check for associated label
        if (el.id) {
          const label = document.querySelector(`label[for="${el.id}"]`);
          if (label) return label.textContent.trim();
        }
        // Check parent label
        const parentLabel = el.closest("label");
        if (parentLabel) return parentLabel.textContent.trim();
        // Check aria-label
        if (el.getAttribute("aria-label")) return el.getAttribute("aria-label");
        // Check placeholder
        if (el.placeholder) return el.placeholder;
        // Check preceding sibling or parent text
        const prev = el.previousElementSibling;
        if (prev && prev.textContent.trim().length < 100)
          return prev.textContent.trim();
        return el.name || el.id || "";
      }

      // Inputs
      document.querySelectorAll("input").forEach((el) => {
        const type = el.type?.toLowerCase() || "text";
        if (["hidden", "submit", "button", "image", "reset"].includes(type)) return;
        const key = el.name || el.id || getLabel(el);
        if (!key || seen.has(key)) return;
        seen.add(key);

        results.push({
          name: el.name || el.id || "",
          label: getLabel(el),
          type: type === "email" ? "email" : type === "tel" ? "tel" : type === "number" ? "number" : type,
          required: el.required || el.getAttribute("aria-required") === "true",
          options: null,
          selector: el.name ? `input[name="${el.name}"]` : el.id ? `#${el.id}` : null,
        });
      });

      // Textareas
      document.querySelectorAll("textarea").forEach((el) => {
        const key = el.name || el.id || getLabel(el);
        if (!key || seen.has(key)) return;
        seen.add(key);
        results.push({
          name: el.name || el.id || "",
          label: getLabel(el),
          type: "textarea",
          required: el.required || el.getAttribute("aria-required") === "true",
          options: null,
          selector: el.name ? `textarea[name="${el.name}"]` : el.id ? `#${el.id}` : null,
        });
      });

      // Selects
      document.querySelectorAll("select").forEach((el) => {
        const key = el.name || el.id || getLabel(el);
        if (!key || seen.has(key)) return;
        seen.add(key);
        const options = Array.from(el.options)
          .filter((o) => o.value)
          .map((o) => o.textContent.trim());
        results.push({
          name: el.name || el.id || "",
          label: getLabel(el),
          type: "select",
          required: el.required,
          options,
          selector: el.name ? `select[name="${el.name}"]` : el.id ? `#${el.id}` : null,
        });
      });

      return results;
    });

    return fields;
  } finally {
    await page.close();
  }
}

/**
 * Fill and submit an external application form
 * @param {string} url - Application page URL
 * @param {Object} answers - Map of field name/label → answer value
 * @returns {{ success: boolean, screenshot?: string, error?: string }}
 */
async function submitApplication(url, answers) {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.setUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    );
    await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });
    await page.waitForSelector("input, textarea, select", { timeout: 10000 }).catch(() => {});

    // First detect fields to know selectors
    const fields = await detectFormFields(url);

    // Fill each field
    for (const field of fields) {
      const value = answers[field.name] || answers[field.label];
      if (!value || !field.selector) continue;

      try {
        if (field.type === "select") {
          await page.select(field.selector, value);
        } else if (field.type === "checkbox") {
          const isChecked = await page.$eval(field.selector, (el) => el.checked);
          const shouldCheck = ["yes", "true", "1", "oui"].includes(
            value.toLowerCase()
          );
          if (isChecked !== shouldCheck) {
            await page.click(field.selector);
          }
        } else if (field.type === "radio") {
          await page.click(`${field.selector}[value="${value}"]`).catch(() =>
            page.click(field.selector)
          );
        } else if (field.type === "file") {
          // File upload — upload CV/resume if path provided
          if (value && typeof value === "string") {
            const fsCheck = require("fs");
            if (fsCheck.existsSync(value)) {
              const fileInput = await page.$(field.selector);
              if (fileInput) {
                await fileInput.uploadFile(value);
                console.log(`[Scraper] File uploaded: ${value}`);
              }
            } else {
              console.warn(`[Scraper] File not found for upload: ${value}`);
            }
          }
          continue;
        } else {
          await page.click(field.selector);
          await page.evaluate(
            (sel) => (document.querySelector(sel).value = ""),
            field.selector
          );
          await page.type(field.selector, String(value), { delay: 30 });
        }
      } catch (err) {
        console.warn(`[Scraper] Failed to fill ${field.name}: ${err.message}`);
      }
    }

    // Take screenshot of filled form
    const path = require("path");
    const fs = require("fs");
    const screenshotDir = path.join(__dirname, "..", "..", "data", "screenshots");
    fs.mkdirSync(screenshotDir, { recursive: true });
    const screenshotPath = path.join(
      screenshotDir,
      `apply_${Date.now()}.png`
    );
    await page.screenshot({ path: screenshotPath, fullPage: true });

    // Try to find and click submit button
    const submitted = await page.evaluate(() => {
      const submitBtns = Array.from(
        document.querySelectorAll(
          'button[type="submit"], input[type="submit"], button'
        )
      ).filter((btn) => {
        const txt = btn.textContent.toLowerCase();
        return (
          txt.includes("submit") ||
          txt.includes("apply") ||
          txt.includes("envoyer") ||
          txt.includes("postuler") ||
          txt.includes("soumettre") ||
          txt.includes("candidater")
        );
      });
      if (submitBtns.length > 0) {
        submitBtns[0].click();
        return true;
      }
      return false;
    });

    if (submitted) {
      // Wait for navigation after submit
      await page.waitForNavigation({ timeout: 10000 }).catch(() => {});
    }

    return {
      success: submitted,
      screenshot: screenshotPath,
      fieldsFound: fields.length,
      fieldsFilled: Object.keys(answers).length,
    };
  } finally {
    await page.close();
  }
}

/**
 * Cleanup: close browser instance
 */
async function closeBrowser() {
  if (browserInstance) {
    await browserInstance.close();
    browserInstance = null;
  }
}

module.exports = { detectFormFields, submitApplication, closeBrowser };
