
import type { Page } from "playwright";
import type { Profile } from "./profile.js";
import { selectDropdownOption } from "./dropdown.js";
import path from "node:path";

export type StandardField = {
  id: string;
  type: string;
  value: string;
};

export type StandardReport = {
  filled: StandardField[];
  failedIds: string[];
  failedDropdownIds: string[];
};

const T = 2500;

export function record(
  report: StandardReport,
  id: string,
  type: string,
  value: string
) {
  report.filled = report.filled.filter(f => f.id !== id);
  report.filled.push({ id, type, value });

  report.failedIds = report.failedIds.filter(v => v !== id);

  report.failedDropdownIds =
    report.failedDropdownIds.filter(v => v !== id);
}

export function failure(
  report: StandardReport,
  id: string,
  dropdown = false
) {
  report.filled = report.filled.filter(f => f.id !== id);

  if (!report.failedIds.includes(id)) {
    report.failedIds.push(id);
  }

  if (dropdown && !report.failedDropdownIds.includes(id)) {
    report.failedDropdownIds.push(id);
  }

  console.log(`Leaving field for review: ${id}`);
}

export function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Fill and verify text fields
async function fillText(
  page: Page,
  report: StandardReport,
  id: string,
  value: string | number | null | undefined
) {
  if (value == null || !String(value).trim()) return;

  const field = page.locator(`[id=${JSON.stringify(id)}]`);

  if (await field.count() === 0) return;

  try {
    if (
      await field.count() !== 1 ||
      !await field.isVisible() ||
      !await field.isEditable({ timeout: T })
    ) {
      throw new Error("Field unavailable");
    }

    if (
      await field.getAttribute("role", { timeout: T }) === "combobox"
    ) return;

    await field.fill(String(value), { timeout: T });

    const actual = await field.inputValue({ timeout: T });

    const matchingPhone =
      id === "phone" &&
      actual.replace(/\D/g, "") ===
        String(value).replace(/\D/g, "");

    if (actual !== String(value) && !matchingPhone) {
      throw new Error("Value not verified");
    }

    record(report, id, "text", actual);

  } catch (error) {
    if (page.isClosed()) throw error;

    failure(report, id);
  }
}

// Dropdown handler
async function selectDropdown(
  page: Page,
  report: StandardReport,
  id: string,
  search: string | null | undefined,
  expected?: string | RegExp,
  alternate?: string
) {
  if (!search) return;

  const field = page.locator(`[id=${JSON.stringify(id)}]`);

  if (await field.count() === 0) return;

  const terms = [
    ...new Set([
      search,
      ...(alternate ? [alternate] : [])
    ])
  ];

  for (const term of terms) {
    try {
      const selected = await selectDropdownOption(
        page,
        id,
        term,
        expected ?? search
      );

      record(report, id, "combobox", selected);

      console.log(`Selected ${id}`);

      return;

    } catch (error) {
      if (page.isClosed()) throw error;
    }
  }

  failure(report, id, true);
}

// Personal information
export async function fillPersonalInformation(
  page: Page,
  profile: Profile,
  report: StandardReport = {
    filled: [],
    failedIds: [],
    failedDropdownIds: []
  }
): Promise<void> {

  const p = profile.personal;

  await fillText(page, report, "first_name", p.firstName);
  await fillText(page, report, "last_name", p.lastName);
  await fillText(page, report, "email", p.email);
  await fillText(page, report, "phone", p.phone);

  await fillText(
    page,
    report,
    "preferred_name",
    profile.applicationInfo.preferredName
  );
}

// Resume upload
async function uploadResume(
  page: Page,
  profile: Profile,
  report: StandardReport
): Promise<void> {

  const resume = page.locator("#resume");

  if (await resume.count() !== 1) return;

  try {
    const filename = path.resolve(profile.documents.resume);
    const basename = path.basename(filename);

    await resume.setInputFiles(filename, {
      timeout: 5000
    });

    const attachment = page.locator(
      '[aria-labelledby="upload-label-resume"] ' +
      '.file-upload__filename'
    );

    await attachment.getByText(basename, {
      exact: true
    }).waitFor({
      state: "visible",
      timeout: 3000
    });

    record(
      report,
      "resume",
      "file",
      profile.documents.resume
    );

    console.log("Resume uploaded and verified.");

  } catch (error) {
    if (page.isClosed()) throw error;

    console.error("Resume upload error:", error);

    failure(report, "resume");
  }
}

// The cover letter upload, when the form has one and it is still
// empty: its input id, else null
export async function coverLetterInputId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    for (const input of document.querySelectorAll<HTMLInputElement>('input[type="file"][id]')) {
      const label = document.getElementById(`upload-label-${input.id}`)?.textContent ??
        input.closest(".file-upload")?.textContent ?? "";
      if (input.id !== "cover_letter" && !/cover letter/i.test(label)) continue;
      const attached = document.querySelector(`[aria-labelledby="upload-label-${input.id}"] .file-upload__filename`)?.textContent?.trim();
      if (!attached && !input.files?.length) return input.id;
    }
    return null;
  }).catch(() => null);
}

// Main Greenhouse filler
// The form is visible before its scripts (React) are attached, and
// until then it ignores dropdown clicks and file uploads: every
// field would fail. Seen on a slow visible submit window (Verkada).
async function waitForFormScripts(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const field = document.querySelector("#first_name");
    return !!field && Object.keys(field).some(key => key.startsWith("__reactProps"));
  }, null, { timeout: 10000 }).catch(() => {
    console.log("Form scripts not detected after 10 s; filling anyway.");
  });
}

export async function fillGreenhouse(
  page: Page,
  profile: Profile
): Promise<StandardReport> {

  const report: StandardReport = {
    filled: [],
    failedIds: [],
    failedDropdownIds: []
  };

  await page.locator("#first_name").waitFor({
    state: "visible",
    timeout: 15000
  });

  await waitForFormScripts(page);

  await fillPersonalInformation(page, profile, report);

 // Phone country
const p = profile.personal;

const countryButton = page.locator(
  "button.iti__selected-country"
);

let countryVerified = false;

if (await countryButton.count() === 1) {
  const title = await countryButton.getAttribute("title");
  const label = await countryButton.getAttribute("aria-label");

  countryVerified =
    title === p.phoneCountry &&
    Boolean(label?.includes(`(${p.phoneDialCode})`));
}

if (countryVerified) {
  record(
    report,
    "country",
    "combobox",
    `${p.phoneCountry} ${p.phoneDialCode}`
  );

  console.log("Phone country already verified.");

} else {
  await fillPhoneCountry(page, profile, report);
}

// Fill phone number
await fillText(page, report, "phone", p.phone);

  // Candidate location
  const location = profile.preferences.candidateLocation;

  await selectDropdown(
    page,
    report,
    "candidate-location",
    location.split(",")[0]?.trim(),
    location
  );

  // Address
  const a = profile.address;

  const addressFields = {
    address_line_1: a.street,
    address_line_2: a.apartment,
    street_address: a.street,
    city: a.city,
    state: a.state,
    zip_code: a.zipCode,
    postal_code: a.zipCode
  };

  for (const [id, value] of Object.entries(addressFields)) {
    await fillText(page, report, id, value);
  }

  // Resume
  await uploadResume(page, profile, report);

  // Employment
  if (await page.locator("#company-name-0").count()) {

    const e = profile.employment;

    await fillText(page, report, "company-name-0", e.company);
    await fillText(page, report, "title-0", e.title);

    await selectDropdown(
      page,
      report,
      "start-date-month-0",
      e.startMonth
    );

    await fillText(
      page,
      report,
      "start-date-year-0",
      e.startYear
    );

    const current = page.locator("#current-role-0_1");

    if (await current.count() === 1) {
      try {

        await current.setChecked(e.current, {
          timeout: T
        });

        if (
          await current.isChecked({ timeout: T }) !== e.current
        ) {
          throw new Error("Checkbox not verified");
        }

        record(
          report,
          "current-role-0_1",
          "checkbox",
          String(e.current)
        );

      } catch {
        failure(report, "current-role-0_1");
      }
    }

    if (!e.current) {

      await selectDropdown(
        page,
        report,
        "end-date-month-0",
        e.endMonth
      );

      await fillText(
        page,
        report,
        "end-date-year-0",
        e.endYear
      );
    }
  }

  // Education
  const e = profile.education;

  const schools = [
    e.university,
    ...e.universityAliases
  ];

  const schoolName = new RegExp(
    `^(?:${schools.map(escapeRegex).join("|")})$`
  );

  const schoolSearch = e.university
    .split(/\s+/)
    .slice(0, 3)
    .join(" ");

  await selectDropdown(
    page,
    report,
    "school--0",
    schoolSearch,
    schoolName,
    e.university
  );

  await selectDropdown(
    page, report, "degree--0", e.degree
  );

  await selectDropdown(
    page, report, "discipline--0", e.major
  );

  await selectDropdown(
    page, report, "start-month--0", e.startMonth
  );

  await fillText(
    page, report, "start-year--0", e.startYear
  );

  await selectDropdown(
    page, report, "end-month--0", e.graduationMonth
  );

  await fillText(
    page, report, "end-year--0", e.graduationYear
  );

  // Voluntary identification
  const v = profile.voluntaryIdentification;

  const voluntaryFields = {
    gender: v.gender,
    hispanic_ethnicity: v.hispanicEthnicity,
    veteran_status: v.veteranStatus,
    race: v.race,
    disability_status: v.disabilityStatus
  };

  for (const [id, value] of Object.entries(voluntaryFields)) {
    await selectDropdown(page, report, id, value);
  }

  // Data processing consent
  if (profile.applicationInfo.processingConsent === true) {

    const consent = page.locator(
      'input[name="gdpr_processing_consent_given"]'
    );

    if (await consent.count() === 1) {
      try {

        await consent.check({ timeout: T });

        if (!await consent.isChecked({ timeout: T })) {
          throw new Error("Consent not verified");
        }

        record(
          report,
          "gdpr_processing_consent_given",
          "checkbox",
          "true"
        );

      } catch {
        failure(report, "gdpr_processing_consent_given");
      }
    }
  }

  console.log(
    `Standard fields: ${report.filled.length} verified, ` +
    `${report.failedIds.length} deferred.`
  );

  return report;
}

async function fillPhoneCountry(
  page: Page,
  profile: Profile,
  report: StandardReport
): Promise<void> {

  const p = profile.personal;

  const widget = page.locator(".iti").filter({
    has: page.locator("#phone")
  });

  // Newer Greenhouse forms keep a hidden flag widget but expose
  // the phone country as a regular "country" combobox.
  const combobox = page.locator('[id="country"][role="combobox"]');

  // Use regular dropdown handling when available
  if (await widget.count() === 0 || await combobox.count() === 1) {
    await selectDropdown(
      page,
      report,
      "country",
      p.phoneCountry,
      new RegExp(
        `${escapeRegex(p.phoneCountry)}\\s*` +
        escapeRegex(p.phoneDialCode)
      )
    );

    return;
  }

  const trigger = widget.locator(
    ".iti__selected-country, .iti__selected-flag"
  );

  try {

    const selectedCountry = await trigger.getAttribute("title");

const selectedLabel = await trigger.getAttribute("aria-label");

if (
  selectedCountry === p.phoneCountry &&
  selectedLabel?.includes(`(${p.phoneDialCode})`)
) {
  record(
    report,
    "country",
    "combobox",
    `${p.phoneCountry} ${p.phoneDialCode}`
  );

  console.log("Phone country already selected and verified.");

  return;
}
    if (await trigger.getAttribute("aria-expanded") !== "true") {
      await trigger.click({ timeout: T });
    }

    const dialCode = p.phoneDialCode.replace(/\D/g, "");

    const option = page.locator(
      `.iti__country[data-dial-code="${dialCode}"]:visible`
    ).filter({
      has: page.locator(".iti__country-name").filter({
        hasText: new RegExp(
          `^${escapeRegex(p.phoneCountry)}$`
        )
      })
    });

    await option.waitFor({
      state: "visible",
      timeout: T
    });

    const code = await option.getAttribute("data-country-code");

    if (!code || !/^[a-z]{2}$/.test(code)) {
      throw new Error("Invalid country code");
    }

    await option.click({ timeout: T });

    // Verify the selected country flag
    await trigger.locator(
      `.iti__flag.iti__${code}`
    ).waitFor({
      state: "visible",
      timeout: T
    });

    record(
      report,
      "country",
      "combobox",
      `${p.phoneCountry} ${p.phoneDialCode}`
    );

    console.log("Phone country selected and verified.");

  } catch (error) {
    if (page.isClosed()) throw error;

    console.error("Phone country error:", error);

    await page.keyboard.press("Escape").catch(() => {});

    failure(report, "country", true);
  }
}
