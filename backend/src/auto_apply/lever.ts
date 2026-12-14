import { currentCompanyValue } from "./profileAnswers.js";
import type { Page } from "playwright";
import path from "node:path";

import type { Profile } from "./profile.js";
import type { Question } from "./extractQuestions.js";
import { record, failure, type StandardReport } from "./greenhouse.js";

const T = 2500;

// Standard Lever fields filled from the profile, never asked
const STANDARD_NAMES = new Set([
  "name", "email", "phone", "location", "selectedLocation", "org",
  "resume", "pronouns"
]);

const STANDARD_PREFIXES = ["urls[", "eeo[", "surveysResponses[", "consent[marketing]"];

// Posting URL → application form URL
export function leverApplyUrl(url: string): string {
  const parsed = new URL(url);

  if (/^\/[^/]+\/[0-9a-f-]{36}\/?$/i.test(parsed.pathname)) {
    parsed.pathname = parsed.pathname.replace(/\/?$/, "/apply");
  }

  return parsed.toString();
}

// Lever fields have names (cards[uuid][field3]) but no IDs. Give
// every field a stable ID derived from its name so the shared
// mapper, reader, review and submit code can find it by ID.
// Radio and checkbox groups get one ID per option; the question ID
// is the ID of the group's first option.
async function assignIds(page: Page): Promise<void> {
  await page.evaluate(() => {
    const counters = new Map<string, number>();

    for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "form input, form textarea, form select"
    )) {
      const name = el.getAttribute("name");

      if (!name || el.id) continue;
      if (el instanceof HTMLInputElement && ["hidden", "submit", "button"].includes(el.type)) continue;

      const slug = "lever_" + name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

      if (el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type)) {
        const index = counters.get(name) ?? 0;
        counters.set(name, index + 1);
        el.id = `${slug}_${index}`;
      } else {
        el.id = slug;
      }
    }
  });
}

async function fillText(
  page: Page,
  report: StandardReport,
  name: string,
  value: string | null | undefined
) {
  if (!value) return;

  const field = page.locator(`form [name=${JSON.stringify(name)}]`);

  if (await field.count() !== 1) return;

  const id = (await field.getAttribute("id")) || name;

  try {
    await field.fill(value, { timeout: T });

    if (await field.inputValue({ timeout: T }) !== value) {
      throw new Error("Value not verified");
    }

    record(report, id, "text", value);

  } catch (error) {
    if (page.isClosed()) throw error;
    failure(report, id);
  }
}

async function uploadResume(page: Page, profile: Profile, report: StandardReport) {
  const input = page.locator("#resume-upload-input");

  if (await input.count() !== 1) return;

  try {
    await input.setInputFiles(path.resolve(profile.documents.resume), { timeout: 5000 });

    // Lever parses the resume and then shows "Success!"
    await page.locator("li.application-question, .application-question")
      .filter({ has: input })
      .getByText(/success/i)
      .first()
      .waitFor({ state: "visible", timeout: 15000 });

    record(report, "resume-upload-input", "file", profile.documents.resume);
    console.log("Resume uploaded and verified.");

    // Resume parsing fills some fields a moment later; let it
    // finish so the profile values written next are not overwritten
    await page.waitForTimeout(2500);

  } catch (error) {
    if (page.isClosed()) throw error;
    console.error("Resume upload error:", error instanceof Error ? error.message : error);
    failure(report, "resume-upload-input");
  }
}

// Location autocomplete: type the city, pick the suggestion in the
// profile's state and country, verify Lever stored it.
async function fillLocation(page: Page, profile: Profile, report: StandardReport) {
  const input = page.locator("#location-input");

  if (await input.count() !== 1) return;

  const city = profile.address.city;
  const state = profile.address.stateCode;

  try {
    await input.fill("", { timeout: T });
    await input.pressSequentially(city, { delay: 40, timeout: 5000 });

    const suggestions = page.locator(".dropdown-location");
    await suggestions.first().waitFor({ state: "visible", timeout: 5000 });

    const texts = (await suggestions.allTextContents()).map(t => t.replace(/\s+/g, " ").trim());

    const index = texts.findIndex(t =>
      t.toLowerCase().startsWith(city.toLowerCase() + ",") &&
      new RegExp(`\\b${state}\\b`).test(t) &&
      /\b(USA|United States)\b/.test(t)
    );

    if (index < 0) throw new Error("No matching location suggestion");

    await suggestions.nth(index).click({ timeout: T });

    const stored = await page.locator("#selected-location").inputValue({ timeout: T }).catch(() => "");
    const storedName = stored ? (JSON.parse(stored) as { name?: string }).name : "";

    if (storedName !== texts[index]) throw new Error("Location not verified");

    record(report, "location-input", "text", texts[index]!);
    console.log("Selected location.");

  } catch (error) {
    if (page.isClosed()) throw error;
    console.log("Location error:", error instanceof Error ? error.message : error);

    // An optional location left empty is not a problem
    if (await input.evaluate(el => (el as HTMLInputElement).required).catch(() => true)) {
      failure(report, "location-input");
    }
  }
}

// Voluntary self-identification from the profile. Picks the option
// equal to the profile value, or the only one starting with it.
async function fillEeo(page: Page, profile: Profile, report: StandardReport) {
  const v = profile.voluntaryIdentification;

  // eeo[disability] is left for the user: answering it reveals a
  // required signature (name and date) on a legal self-ID form,
  // which the app does not sign on the user's behalf.
  const values: Record<string, string | null> = {
    "eeo[gender]": v.gender,
    "eeo[race]": v.race,
    "eeo[veteran]": v.veteranStatus
  };

  for (const [name, value] of Object.entries(values)) {
    if (!value) continue;

    const select = page.locator(`form select[name=${JSON.stringify(name)}]`);

    if (await select.count() !== 1) continue;

    const id = (await select.getAttribute("id")) || name;

    try {
      const options = (await select.locator("option").allTextContents())
        .map(o => o.replace(/\s+/g, " ").trim());

      const wanted = value.toLowerCase();
      const exact = options.filter(o => o.toLowerCase() === wanted);
      const prefix = options.filter(o => o.toLowerCase().startsWith(wanted));
      const choice = exact.length === 1 ? exact[0] : prefix.length === 1 ? prefix[0] : undefined;

      if (!choice) throw new Error("No single matching option");

      await select.selectOption({ label: choice }, { timeout: T });

      const selected = await select.evaluate(el =>
        (el as HTMLSelectElement).selectedOptions[0]?.text.replace(/\s+/g, " ").trim()
      );

      if (selected !== choice) throw new Error("Selection not verified");

      record(report, id, "select", choice);

    } catch (error) {
      if (page.isClosed()) throw error;
      // Optional fields: leave them for review without failing
      console.log(`Leaving ${name} for review:`, error instanceof Error ? error.message : error);
    }
  }
}

function linkFor(name: string, profile: Profile): string {
  const key = name.toLowerCase();
  const link =
    key.includes("linkedin") ? profile.links.linkedin :
    key.includes("github") ? profile.links.github : "";

  return link && !/^https?:\/\//i.test(link) ? `https://${link}` : link;
}

// Name, email, phone and links; also used to refill after answers
async function fillContact(page: Page, profile: Profile, report: StandardReport) {
  const p = profile.personal;

  await fillText(page, report, "name", `${p.firstName} ${p.lastName}`);
  await fillText(page, report, "email", p.email);
  await fillText(page, report, "phone", p.phone);

  await fillText(page, report, "org", currentCompanyValue(profile));

  const urlNames = await page.locator('form input[name^="urls["]').evaluateAll(els =>
    els.map(el => el.getAttribute("name") || "")
  );

  for (const name of urlNames) {
    await fillText(page, report, name, linkFor(name, profile));
  }
}

// The cookie banner covers form fields and blocks clicks; decline
// optional cookies (only necessary ones stay)
async function closeCookieBanner(page: Page) {
  const decline = page.locator('[aria-label="cookieconsent"], .cc-window')
    .locator("a, button")
    .filter({ hasText: /deny|decline|reject|necessary only/i })
    .first();

  if (await decline.isVisible().catch(() => false)) {
    await decline.click({ timeout: T }).catch(() => {});
    console.log("Declined optional cookies.");
  }
}

export async function fillLever(page: Page, profile: Profile): Promise<StandardReport> {
  const report: StandardReport = { filled: [], failedIds: [], failedDropdownIds: [] };

  await page.locator('form input[name="name"]').waitFor({ state: "visible", timeout: 15000 });
  await closeCookieBanner(page);
  await assignIds(page);

  await uploadResume(page, profile, report);
  await fillContact(page, profile, report);
  await fillLocation(page, profile, report);
  await fillEeo(page, profile, report);

  console.log(
    `Standard fields: ${report.filled.length} verified, ${report.failedIds.length} deferred.`
  );

  return report;
}

export async function refillLever(page: Page, profile: Profile, report: StandardReport) {
  await fillContact(page, profile, report);
}

// A removed posting shows no application form
export async function isLeverClosed(page: Page): Promise<boolean> {
  const form = await page.locator('form input[name="name"]')
    .waitFor({ state: "visible", timeout: 15000 })
    .then(() => true, () => false);

  if (form) return false;

  const text = await page.locator("body").innerText().catch(() => "");

  if (/couldn.t find|no longer|not found|position has been filled|404/i.test(text)) {
    return true;
  }

  throw new Error("Lever application form not found");
}

// Custom questions: every visible named field that is not a
// standard field. Groups of radios/checkboxes become one question.
// No named helper functions inside evaluate: the TypeScript runner
// wraps them in a helper that does not exist in the browser.
export async function extractLeverQuestions(page: Page): Promise<Question[]> {
  await assignIds(page);

  const questions: Question[] = await page.evaluate(({ names, prefixes }) => {
    const results: Question[] = [];
    const seen = new Set<string>();

    for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "form input, form textarea, form select"
    )) {
      const name = el.getAttribute("name") || "";

      if (!name || seen.has(name) || !el.id || el.disabled) continue;
      if (names.includes(name) || prefixes.some(p => name.startsWith(p))) continue;
      if (el instanceof HTMLInputElement && ["hidden", "submit", "button", "file"].includes(el.type)) continue;

      const container = el.closest(".application-question") || el.closest("li");

      if (!container || !container.getClientRects().length) continue;

      seen.add(name);

      const label = (container.querySelector(".application-label")?.textContent || "")
        .replace(/✱/g, "").replace(/\s+/g, " ").trim();

      const isGroup = el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type);

      const members = isGroup
        ? Array.from(document.querySelectorAll<HTMLInputElement>(`form input[name="${CSS.escape(name)}"]`))
        : [el];

      const options = isGroup
        ? members.map(m => (m.closest("label")?.textContent || m.labels?.[0]?.textContent || "")
            .replace(/\s+/g, " ").trim()).filter(Boolean)
        : el instanceof HTMLSelectElement
          ? Array.from(el.options).filter(o => o.value && !o.disabled)
              .map(o => o.text.replace(/\s+/g, " ").trim()).filter(Boolean)
          : [];

      const type = el instanceof HTMLTextAreaElement ? "textarea"
        : el instanceof HTMLSelectElement ? "select"
        : el.type;

      const required =
        members.some(m => m.required || m.getAttribute("aria-required") === "true") ||
        (container.querySelector(".application-label")?.textContent || "").includes("✱");

      results.push({ id: members[0]!.id, label, type, options, required });
    }

    return results;
  }, { names: [...STANDARD_NAMES], prefixes: STANDARD_PREFIXES });

  console.log(`Extracted ${questions.length} questions.`);

  return questions;
}

export type VerifyReport = {
  required: number;
  filled: number;
  missing: { id: string; label: string }[];
  ready: boolean;
};

// Required visible fields that are still empty
export async function verifyLever(page: Page): Promise<VerifyReport> {
  await assignIds(page);

  const result = await page.evaluate(() => {
    const groups = new Map<string, { id: string; label: string; required: boolean; filled: boolean }>();

    for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "form input, form textarea, form select"
    )) {
      const name = el.getAttribute("name") || "";

      if (!name || !el.id || el.disabled) continue;
      if (el instanceof HTMLInputElement && ["hidden", "submit", "button"].includes(el.type)) continue;

      const container = el.closest(".application-question") || el.closest("li");

      if (!container || !container.getClientRects().length) continue;

      const labelText = container.querySelector(".application-label")?.textContent || "";

      const filled =
        el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type) ? el.checked :
        el instanceof HTMLInputElement && el.type === "file" ? !!el.files?.length || /success/i.test(container.textContent || "") :
        !!el.value.trim();

      const required = el.required || el.getAttribute("aria-required") === "true" || labelText.includes("✱");

      const group = groups.get(name);

      if (group) {
        group.filled ||= filled;
        group.required ||= required;
      } else {
        groups.set(name, {
          id: el.id,
          label: labelText.replace(/✱/g, "").replace(/\s+/g, " ").trim() || name,
          required,
          filled
        });
      }
    }

    return [...groups.values()];
  });

  const required = result.filter(g => g.required);
  const missing = required.filter(g => !g.filled).map(({ id, label }) => ({ id, label }));

  console.log(`Lever verification: ${required.length - missing.length}/${required.length} required fields filled.`);

  return {
    required: required.length,
    filled: required.length - missing.length,
    missing,
    ready: missing.length === 0
  };
}
