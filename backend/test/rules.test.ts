import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../src/services/gmailResponses.js";
import { requiresClearance } from "../src/filters/eligibility.js";
import { resolveVoluntaryAnswer, resolveDefaultAnswer, resolvePersonalAnswer, currentCompanyValue } from "../src/auto_apply/profileAnswers.js";
import type { Profile } from "../src/auto_apply/profile.js";
import { matchJob, onResume } from "../src/filters/matchScore.js";
import { checkLetter } from "../src/coverLetter/coverLetter.js";
import { jobKey } from "../src/database/manualApplications.js";
import { cleanTitle } from "../src/api/pageApplications.js";
import { validAction } from "../src/assistant/assistant.js";
import { skillsIn } from "../src/filters/skills.js";
import { waitForCode, giveCode, pendingCodes } from "../src/services/codeRequests.js";
import { gmailConnected } from "../src/services/gmailCodes.js";
import { cleanJobFilters } from "../src/filters/jobFilters.js";
import { learnFrom, adjustFor, titleWords } from "../src/filters/learning.js";
import { pickJobs } from "../src/filters/ranking.js";
import { learnable } from "../src/api/learnAnswers.js";
import { fieldName } from "../src/api/sentDetails.js";
import { payIn } from "../src/api/todayJobs.js";
import { modeOf, withMode, DEFAULT_SETTINGS } from "../src/settings.js";

// Company reply labels (wordings seen in real emails)
test("reply labels", () => {
  const cases: [string, string][] = [
    ["After careful review of our candidate pool for this role, we have made the decision to not move you forward in our recruitment process.", "rejected"],
    ["After careful consideration, the team has decided not to move forward with your application at this time.", "rejected"],
    ["Our team has decided to proceed with other candidates who better align with our needs.", "rejected"],
    ["Thanks for applying. If you are not selected for this position, keep an eye on our jobs page.", "confirmation"],
    ["We will reach out to schedule a virtual interview. If you’re not selected to move forward, you will receive an email letting you know your application is no longer being considered.", "unknown"],
    ["We'd like to schedule a call with you. Please pick a time on calendly.com/x", "interview"],
    ["Please complete the HackerRank assessment within 7 days.", "assessment"],
    ["We are pleased to extend an offer for the internship.", "offer"],
    ["Thank you for applying! We have received your application.", "confirmation"],
    // Real wordings, 2026-12-14
    ["Although your accomplishments are impressive, after careful consideration we have decided not to move forward at this time.", "rejected"],
    ["[Next Steps] Palantir Application We are moving quickly, as interviews are already underway, so the sooner you send your response, the sooner we can prioritize your review.", "next_step"],
    ["Thank you for applying to Atoms! If it's a match, we'll reach out with next steps.", "confirmation"],
    ["Thank you for your continued interest in DMC. We noticed that you recently submitted another application for the role.", "confirmation"],
    ["Dear K, as part of the selection process, you may be required to complete an online technical assessment. Please allow 60-90 minutes.", "assessment"],
    ["We'd like to move you forward to the next round of our process.", "next_step"],
    ["Congratulations! We are delighted to offer you the Software Engineering Internship.", "offer"],
    ["Congratulations, you have been selected for the internship program.", "offer"],
    ["We have decided to move forward with other candidates whose experience more closely matches.", "rejected"]
  ];
  for (const [text, label] of cases) assert.equal(classify(text), label, text);
});

// Jobs the user is not eligible for
test("eligibility", () => {
  for (const text of ["Must be a U.S. citizen.", "U.S. Citizenship is required", "Active Secret clearance", "TS/SCI preferred", "ability to obtain a security clearance"]) {
    assert.equal(requiresClearance(text), true, text);
  }
  for (const text of ["Applicants must be U.S. persons under ITAR", "No sponsorship available", "Clear communication skills"]) {
    assert.equal(requiresClearance(text), false, text);
  }
});

// Profile answers for wordings seen on real forms (Smartsheet,
// Alarm.com). A fixed profile, not profile.json.
test("profile answers", () => {
  const profile = {
    employment: { company: "Acme" },
    applicationInfo: {
      hourlyRate: 30, annualSalary: 75000, atLeast18: true,
      defaultNo: { restrictiveAgreement: true }
    },
    voluntaryIdentification: {
      gender: "Male", hispanicEthnicity: "No", veteranStatus: "I am not a protected veteran",
      race: "White", disabilityStatus: "No, I do not have a disability and have not had one in the past",
      transgender: "No"
    }
  } as unknown as Profile;
  const context = { company: "Alarm.com", appliedBefore: false };
  const q = (label: string, options: string[], type = "combobox") => ({ id: "q", label, type, options, required: true });
  const voluntary = (label: string, options: string[]) => resolveVoluntaryAnswer(q(label, options), profile)?.value ?? null;
  const fallback = (label: string, options: string[], type?: string) => resolveDefaultAnswer(q(label, options, type), profile, context)?.value ?? null;

  assert.equal(voluntary("I identify my gender as:*", ["Female", "Male", "Non-binary", "I don't wish to answer"]), "Male");
  assert.equal(voluntary("I identify as transgender:*", ["Yes", "No", "I don't wish to answer"]), "No");
  assert.equal(voluntary("I identify my race / ethnicity as (select all that apply):*", ["Black / African American", "White / European", "Hispanic / Latinx", "I don't wish to answer"]), "White / European");
  assert.equal(voluntary("My veteran status is:*", ["Yes, I am a veteran", "No, I am not a veteran", "I don't wish to answer"]), "No, I am not a veteran");
  assert.equal(voluntary("What is your race and ethnicity?", ["Asian - A person having origins in ...", "White - A person having origins in any of the original peoples of Europe, North Africa, or the Middle East.", "Decline to self identify"]), "White - A person having origins in any of the original peoples of Europe, North Africa, or the Middle East.");
  assert.equal(voluntary("Are you a military veteran with one of the United States armed forces?", ["Yes", "No", "Prefer not to say"]), "No");
  assert.equal(voluntary("I identify my gender as", ["Man", "Woman", "Decline"]), "Man");
  assert.equal(voluntary("Are you Hispanic or Latino?", ["Yes", "No", "Decline to self identify"]), "No");
  // Unclear wording stays for the user
  assert.equal(voluntary("Gender", ["Option A", "Option B"]), null);

  assert.equal(fallback("Are you over 18 years of age?*", ["Yes", "No"]), "Yes");
  assert.equal(fallback("Are you currently subject to any restrictive covenant, non-compete, non-solicit, confidentiality or any other agreement that may limit or restrict your scope and ability to work for Alarm.com (or its subsidiaries)?*", ["Yes", "No"]), "No");
  assert.equal(fallback("What are your compensation expectations for this role? *", ["$50,000 – $60,000", "$60,000 – $70,000", "$70,000 – $80,000", "$80,000 – $90,000"]), "$70,000 – $80,000");
  assert.equal(fallback("What is your desired salary?*", [], "text"), "$30/hour");
  assert.equal(fallback("Expected hourly pay range", ["$20 - $25/hr", "$26 - $35/hr", "$36+/hr"]), "$26 - $35/hr");
  assert.equal(fallback("What is your expected annual base salary?", [], "text"), "$75,000");
});

// Website / portfolio links and Lever "Title | hint" labels
test("personal answers", () => {
  const profile = {
    personal: { firstName: "Ann", lastName: "Lee", email: "a@example.com", phone: "1" },
    address: { street: "", city: "Chicago", state: "Illinois", stateCode: "IL", zipCode: "60601", country: "United States" },
    education: { university: "State U", universityAliases: [], degree: "BS", major: "CS" },
    links: { linkedin: "linkedin.com/in/ann", github: "github.com/ann" },
    applicationInfo: { preferredName: "Annie" }
  } as unknown as Profile;
  const answer = (label: string, p = profile) =>
    resolvePersonalAnswer({ id: "q", label, type: "text", options: [], required: false }, p)?.value ?? null;

  for (const label of ["Website", "Portfolio URL", "Other website", "Portfolio"]) {
    assert.equal(answer(label), "https://github.com/ann", label);
  }
  assert.equal(answer("Twitter"), null);
  assert.equal(answer("Website", { ...profile, links: { linkedin: "x", github: "" } } as Profile), null);
  assert.equal(answer("Preferred Name | What would you like us to call you?"), "Annie");
  assert.equal(answer("Name Pronunciation | How do you pronounce your name?"), null);
});

// Match score and skills named in a description
test("match score", () => {
  const context = {
    resumeText: "Skills: Java, TypeScript, Node.js, PostgreSQL, React, C++, Playwright, Linux",
    preferredLocations: ["Chicago", "Remote"],
    relocation: false
  };
  const backend = matchJob({ title: "Backend Software Engineer Intern", locations: ["Chicago, IL"], isNew: true, requiredSkills: ["TypeScript", "Node.js", "Go"] }, context);
  const other = matchJob({ title: "Data Engineer", locations: ["Austin, TX"], isNew: false, requiredSkills: ["Scala", "Spark"] }, context);
  assert.ok(backend.score > other.score, `${backend.score} > ${other.score}`);
  assert.ok(backend.score >= 85 && backend.score <= 100, String(backend.score));
  assert.deepEqual(backend.newSkills, ["Go"]);
  assert.ok(backend.reasons.includes("Backend role") && backend.reasons.includes("In Chicago") && backend.reasons.includes("Entry level"));
  assert.equal(matchJob({ title: "Software Engineer", locations: ["Remote in USA"], isNew: false, requiredSkills: null }, context).reasons.includes("Remote"), true);

  // "Java" is not "JavaScript"; "C++" is not "C"
  assert.equal(onResume("Java", "JavaScript only"), false);
  assert.equal(onResume("C++", "We use C++ and Rust"), true);
  assert.deepEqual(
    skillsIn("You will build REST APIs in Java and Spring Boot on AWS, deployed with Docker. Located in Washington, D.C. Spring 2027 start."),
    ["Java", "Spring Boot", "REST", "AWS", "Docker"]
  );
});

// Cover letters: only facts from the resume, no promises
test("cover letter checks", () => {
  const facts = "Built an HTTP/1.1 server in C with epoll. Spring Boot REST API with PostgreSQL and JWT. Automated 500+ UI tests with Selenium. Graduating 2027.";
  const body = (extra: string) => [
    "I am applying for the Backend Engineer role at Acme because it matches the backend projects I have built during my studies and the systems programming I enjoy most.",
    `In my Art Gallery project I built a Spring Boot REST API with PostgreSQL and JWT, and I also wrote an HTTP/1.1 server in C with epoll that handles GET and POST requests and returns the right error codes for bad input. ${extra}`,
    "I am a Computer Science student graduating in 2027, and I would be glad to bring this experience to the Acme engineering team and keep learning there from experienced engineers who build reliable services every day, while sharing what I learned from my own backend and testing work."
  ];
  assert.equal(checkLetter(body(""), facts, "Acme"), null);
  assert.match(String(checkLetter(body("I also used Kubernetes and Kafka daily."), facts, "Acme")), /skills not in the resume: Kafka, Kubernetes/);
  assert.match(String(checkLetter(body("It served 10,000 users."), facts, "Acme")), /numbers/);
  assert.equal(checkLetter(body("I automated 500+ UI tests with Selenium."), facts, "Acme"), null);
  assert.equal(checkLetter(body("I am happy to relocate to Austin."), facts, "Acme"), "location or start promise");
  assert.equal(checkLetter(body(""), facts, "Globex"), "company");
  assert.equal(checkLetter(body("[Your Name]"), facts, "Acme"), "placeholder");
});

// Company career sites: form steps are the same job; titles from the page
test("career site job keys and titles", () => {
  const job = "https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_45001/job/353769";
  assert.equal(jobKey(`${job}/apply/email`), jobKey(job));
  assert.equal(jobKey(`${job}/apply/section/1`), jobKey(job));
  assert.equal(jobKey("https://jobs.lever.co/acme/1b2c/apply"), jobKey("https://jobs.lever.co/acme/1b2c"));
  // A job ID after /apply is the job itself
  assert.notEqual(jobKey("https://x.com/careers/apply/JR123"), jobKey("https://x.com/careers/apply/JR456"));
  assert.equal(cleanTitle("Personal Info - Intern Conversion - Application Software Engineer - Oracle Careers", "Oracle"), "Intern Conversion - Application Software Engineer");
  assert.equal(cleanTitle("Software Engineer | Acme", "Acme"), "Software Engineer");
});

// The assistant may only propose listed actions with sane values
test("assistant actions", () => {
  assert.deepEqual(validAction({ type: "open", screen: "settings" }), { type: "open", screen: "settings" });
  assert.deepEqual(validAction({ type: "setting", name: "dailyTime", value: "07:30" }), { type: "setting", name: "dailyTime", value: "07:30" });
  assert.deepEqual(validAction({ type: "setting", name: "dailyCount", value: "12" }), { type: "setting", name: "dailyCount", value: 12 });
  assert.equal(validAction({ type: "setting", name: "dailyCount", value: 500 }), null);
  assert.equal(validAction({ type: "setting", name: "dailyTime", value: "25:00" }), null);
  assert.equal(validAction({ type: "setting", name: "workAuthorization", value: true }), null);
  assert.equal(validAction({ type: "submit", id: 5 }), null);
  assert.equal(validAction({ type: "run", what: "delete" }), null);
  assert.equal(validAction({ type: "link", url: "https://evil.example.com/keys" }), null);
  assert.equal(validAction({ type: "link", url: "http://console.groq.com/keys" }), null);
  assert.ok(validAction({ type: "link", url: "https://console.groq.com/keys" }));
});

// Learning from Apply / Skip: needs repeated choices, never one click
test("learning from choices", () => {
  assert.deepEqual(titleWords("Software Engineer Intern, QA Automation (Summer 2027)"), ["qa", "automation"]);

  const skip = (title: string, company = "Acme") => ({ choice: "skip" as const, company, title });
  const apply = (title: string, company = "Beta") => ({ choice: "apply" as const, company, title });

  // Two QA skips teach nothing; three do
  assert.equal(learnFrom([skip("QA Intern"), skip("QA Engineer Intern", "B")]).some(l => l.key === "word:qa"), false);
  const learned = learnFrom([
    skip("QA Intern", "A"), skip("QA Engineer Intern", "B"), skip("Intern - QA Automation", "C"),
    apply("Backend Engineer Intern"), apply("Backend Developer Intern", "Gamma"), apply("Backend Intern", "Delta"),
    skip("Sales Engineer Intern", "Initech"), skip("Data Intern", "Initech")
  ]);
  assert.deepEqual(learned.map(l => [l.key, l.points]), [
    ["company:initech", -15], ["word:qa", -10], ["word:backend", 5]
  ]);

  assert.deepEqual(adjustFor({ company: "Initech", title: "QA Intern" }, learned), {
    points: -25, reasons: ["You skip Initech", 'You skip "qa" jobs']
  });
  assert.equal(adjustFor({ company: "Zed", title: "Backend Intern" }, learned).points, 5);
  assert.equal(adjustFor({ company: "Zed", title: "Frontend Intern" }, learned).points, 0);

  // Applies outweigh skips: no lesson against the word
  assert.equal(learnFrom([skip("ML Intern"), skip("ML Intern", "B"), skip("ML Intern", "C"), apply("ML Intern")]).some(l => l.key === "word:ml"), true);
  assert.equal(learnFrom([skip("ML Intern"), skip("ML Intern", "B"), skip("ML Intern", "C"), apply("ML Intern"), apply("ML Eng", "Q")]).some(l => l.key === "word:ml"), false);

  // Forgotten lessons stay forgotten
  assert.equal(learnFrom([skip("QA Intern", "A"), skip("QA", "B"), skip("QA", "C")], ["word:qa"]).length, 0);
});

// The daily run's pick: new first, minimum score, place share
test("daily job pick", () => {
  const job = (id: number, score: number, isNew = false, place = "Austin, TX") => ({ id, score, is_new: isNew, locations: [place] });
  const jobs = [
    job(1, 40, true), job(2, 90, true), job(3, 70), job(4, 95), job(5, 60, false, "Chicago, IL"), job(6, 30, false, "Remote")
  ];
  const ids = (list: { id: number }[]) => list.map(j => j.id);
  // limit 3, one kept for Chicago/Remote, score at least 50
  assert.deepEqual(ids(pickJobs(jobs, 3, { places: ["Chicago", "Remote"], share: 0.3, minScore: 50 })), [2, 5, 4]);
  // Without a minimum, new jobs always come first, even beyond the limit
  assert.deepEqual(ids(pickJobs(jobs, 1, { places: [], share: 0, minScore: 0 })), [2, 1]);
});

test("modes", () => {
  assert.equal(modeOf(withMode(DEFAULT_SETTINGS, "autopilot")), "autopilot");
  const manual = withMode(DEFAULT_SETTINGS, "manual");
  assert.deepEqual([manual.dailyRun.pick, manual.autoSubmit.greenhouse, manual.autoSubmit.workday], ["you", false, false]);
  // Other settings are kept
  assert.equal(manual.dailyRun.time, DEFAULT_SETTINGS.dailyRun.time);
  assert.equal(modeOf(manual), "manual");
  // A switch changed by hand: custom (also the old Co-pilot switches)
  assert.equal(modeOf({ ...manual, autoSubmit: { ...manual.autoSubmit, greenhouse: true } }), "custom");
  assert.equal(modeOf({ ...manual, dailyRun: { ...manual.dailyRun, pick: "app" } }), "custom");
  assert.deepEqual(validAction({ type: "setting", name: "mode", value: "manual" }), { type: "setting", name: "mode", value: "manual" });
  assert.equal(validAction({ type: "setting", name: "mode", value: "yolo" }), null);
});

// Lever "Current company": current job, else latest, else school
test("current company", () => {
  assert.equal(currentCompanyValue({ employment: { company: "Initech", current: true } }), "Initech");
  assert.equal(currentCompanyValue({ employment: { company: "Initech", current: false }, education: { university: "State U" } }), "Initech");
  assert.equal(currentCompanyValue({ employment: { company: "" }, education: { university: "State U" } }), "State U");
});

// Typed answers: only safe, reusable kinds are learned
test("learning typed answers", () => {
  const a = (label: string, value = "Yes", options: string[] = []) => learnable({ label, type: "text", value, options });
  assert.equal(a("How many years of Python experience do you have?", "3"), true);
  assert.equal(a("Do you require visa sponsorship?"), false);
  assert.equal(a("Gender"), false);
  assert.equal(a("Phone number", "555"), false);
  assert.equal(a("I agree to the privacy policy", "Yes", ["I agree"]), false);
  assert.equal(a("Anything else?", ""), false);
});

test("pay in a posting", () => {
  assert.equal(payIn("Compensation: $48.35/hour, paid weekly"), "$48.35/hour");
  assert.equal(payIn("Base salary $120,000 - $150,000 per year plus equity"), "$120,000 - $150,000 per year");
  assert.equal(payIn("Competitive pay"), null);
});

test("learning from company answers", () => {
  const r = (title: string, good: boolean) => ({ company: "X", title, good });
  const learned = learnFrom([], [], [
    r("Backend Intern", true), r("Backend Engineer Intern", true),
    r("QA Intern", false), r("QA Automation Intern", false), r("QA Intern II", false), r("Intern - QA", false),
    r("Data Intern", false)
  ]);
  assert.deepEqual(learned.map(l => [l.key, l.points]), [["reply:qa", -5], ["reply:backend", 5]]);
  assert.equal(adjustFor({ company: "Y", title: "Backend QA Intern" }, learned).points, 0);
});

test("skill trends count postings only", async () => {
  const { skillsIn } = await import("../src/filters/skills.js");
  assert.deepEqual(skillsIn("We use Python, React and AWS. Experience with Docker is a plus."), ["Python", "React", "AWS", "Docker"]);
});

test("field names in What was sent", () => {
  assert.deepEqual(
    ["lever_urls_GitHub", "school--0", "candidate-location", "first_name", "start-date-month-0", "lever_eeo_race", "current-role-0_1"].map(fieldName),
    ["GitHub", "School", "Location", "First name", "Start month", "Race", "Current job"]);
});

test("Verification codes: the app's code box answers each wait", async () => {
  const first = waitForCode(7, "Acme", false);
  const second = waitForCode(8, "Globex", true);
  assert.deepEqual(pendingCodes().map(c => c.id).sort(), [7, 8]);
  assert.equal(giveCode(7, "not a code!"), "bad");
  assert.equal(giveCode(7, " ab12-cd34 "), "ok");
  assert.equal(await first, "ab12cd34");
  assert.equal(giveCode(7, "ab12cd34"), "none");
  assert.equal(giveCode(8, "ZZ99YY88"), "ok");
  assert.equal(await second, "ZZ99YY88");
  assert.equal(pendingCodes().length, 0);
});

test("Gmail is never on in the Demo account", () => {
  const saved = { ...process.env };
  Object.assign(process.env, { GMAIL_CLIENT_ID: "id", GMAIL_CLIENT_SECRET: "secret", GMAIL_REFRESH_TOKEN: "token" });
  try {
    process.env.JH_ACCOUNT = "me";
    assert.equal(gmailConnected(), true);
    process.env.JH_ACCOUNT = "demo";
    assert.equal(gmailConnected(), false);
  } finally {
    for (const key of ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN", "JH_ACCOUNT"]) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test("Job filters keep only known values and tidy word lists", () => {
  const f = cleanJobFilters({
    types: ["internships", "fullTime"], fields: ["Software", "Cooking"],
    titleWords: ["  Backend ", "backend", "", "C++", "x".repeat(80)], excludeWords: "senior",
    places: ["Chicago, IL", "Remote"], needSponsorship: "yes", degree: "Doctor"
  });
  assert.deepEqual(f.types, ["internships"]);
  assert.deepEqual(f.fields, ["Software"]);
  assert.deepEqual(f.titleWords, ["backend", "c++", "x".repeat(40)]);
  assert.deepEqual(f.excludeWords, []);
  assert.deepEqual(f.places, ["Chicago, IL", "Remote"]);
  assert.equal(f.needSponsorship, false);
  assert.equal(f.degree, null);
  // Nothing given: every type and field
  assert.equal(cleanJobFilters({}).types.length, 2);
});

test("Autopilot never turns on Workday's Submit; Manual turns it off", async () => {
  const { DEFAULT_SETTINGS, withMode, modeOf } = await import("../src/settings.js");
  const off = withMode(DEFAULT_SETTINGS, "autopilot");
  assert.equal(off.autoSubmit.workday, false);
  assert.equal(modeOf(off), "autopilot");
  // The user's own switch is kept, and it is still Autopilot
  const on = withMode({ ...off, autoSubmit: { ...off.autoSubmit, workday: true } }, "autopilot");
  assert.equal(on.autoSubmit.workday, true);
  assert.equal(modeOf(on), "autopilot");
  assert.equal(withMode(on, "manual").autoSubmit.workday, false);
  assert.equal(modeOf({ ...withMode(on, "manual"), autoSubmit: { ...on.autoSubmit, greenhouse: false } }), "custom");
});

test("Problem report removes personal details", async () => {
  const { scrub } = await import("../src/services/problemReport.js");
  const out = scrub(
    'Jane Doe <jane.doe@mail.com> (312) 555-0199 https://x.com/apply?token=abc#frag GROQ key=gsk_123 {"password": "hunter2"} id ' + "a".repeat(40) + " a key problem",
    ["Jane", "Doe"]
  );
  for (const secret of ["Jane", "Doe", "jane.doe", "555-0199", "token=abc", "frag", "gsk_123", "hunter2", "a".repeat(40)]) {
    assert.ok(!out.includes(secret), `${secret} left in: ${out}`);
  }
  assert.ok(out.includes("https://x.com/apply"));
  assert.ok(out.includes("a key problem"));
});

test("Update never overwrites personal files", async () => {
  const { copyOver } = await import("../src/services/appUpdate.js");
  const { mkdtemp, mkdir, writeFile, readFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const from = await mkdtemp(join(tmpdir(), "upd-from-"));
  const to = await mkdtemp(join(tmpdir(), "upd-to-"));
  for (const dir of ["backend/src", "backend/backups", "ui/node_modules"]) {
    await mkdir(join(from, dir), { recursive: true });
    await mkdir(join(to, dir), { recursive: true });
  }
  const mine = ["backend/.env", "backend/profile.json", "backend/answers.json", "backend/resume.txt", "backend/backups/db.sql", "ui/node_modules/x.js"];
  for (const f of mine) { await writeFile(join(to, f), "MINE"); await writeFile(join(from, f), "NEW"); }
  await writeFile(join(from, "backend/src/main.ts"), "NEW CODE");
  await copyOver(from, to);
  for (const f of mine) assert.equal(await readFile(join(to, f), "utf8"), "MINE", f);
  assert.equal(await readFile(join(to, "backend/src/main.ts"), "utf8"), "NEW CODE");
});
