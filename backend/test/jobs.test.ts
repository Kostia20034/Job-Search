// Which jobs are picked and how they are scored
import { test } from "node:test";
import assert from "node:assert/strict";
import { requiresClearance } from "../src/filters/eligibility.js";
import { matchJob, onResume } from "../src/filters/matchScore.js";
import { jobKey } from "../src/database/manualApplications.js";
import { cleanTitle } from "../src/api/pageApplications.js";
import { skillsIn } from "../src/filters/skills.js";
import { cleanJobFilters } from "../src/filters/jobFilters.js";
import { learnFrom, adjustFor, titleWords } from "../src/filters/learning.js";
import { pickJobs } from "../src/filters/ranking.js";
import { validSettings, DEFAULT_SETTINGS } from "../src/settings.js";
import { payIn } from "../src/api/todayJobs.js";

// Jobs the user is not eligible for
test("eligibility", () => {
  for (const text of ["Must be a U.S. citizen.", "U.S. Citizenship is required", "Active Secret clearance", "TS/SCI preferred", "ability to obtain a security clearance"]) {
    assert.equal(requiresClearance(text), true, text);
  }
  for (const text of ["Applicants must be U.S. persons under ITAR", "No sponsorship available", "Clear communication skills"]) {
    assert.equal(requiresClearance(text), false, text);
  }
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

// The daily run's pick: new first, then by score, minimum score
test("daily job pick", () => {
  const job = (id: number, score: number, isNew = false) => ({ id, score, is_new: isNew });
  const jobs = [job(1, 40, true), job(2, 90, true), job(3, 70), job(4, 95), job(5, 60), job(6, 30)];
  const ids = (list: { id: number }[]) => list.map(j => j.id);
  // limit 3, score at least 50: the new one, then the best older ones
  assert.deepEqual(ids(pickJobs(jobs, 3, { minScore: 50 })), [2, 4, 3]);
  // Without a minimum, new jobs always come first, even beyond the limit
  assert.deepEqual(ids(pickJobs(jobs, 1, { minScore: 0 })), [2, 1]);
});

test("pay in a posting", () => {
  assert.equal(payIn("Compensation: $48.35/hour, paid weekly"), "$48.35/hour");
  assert.equal(payIn("Base salary $120,000 - $150,000 per year plus equity"), "$120,000 - $150,000 per year");
  assert.equal(payIn("Competitive pay"), null);
});

test("skill trends count postings only", async () => {
  const { skillsIn } = await import("../src/filters/skills.js");
  assert.deepEqual(skillsIn("We use Python, React and AWS. Experience with Docker is a plus."), ["Python", "React", "AWS", "Docker"]);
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

test("oldest job setting: 14 days unless changed, 0 = any age", () => {
  const age = (maxAgeDays?: unknown) => validSettings({ dailyRun: { maxAgeDays } }, DEFAULT_SETTINGS).dailyRun.maxAgeDays;
  assert.deepEqual([age(), age(0), age(30), age(-5), age("x")], [14, 0, 30, 0, 14]);
});

// Learning from Apply / Skip: needs repeated choices, never one click
test("learning from choices", () => {
  assert.deepEqual(titleWords("Software Engineer Intern, QA Automation (Summer 2027)"), ["qa", "automation"]);
  // Words from the application page, not the job
  assert.deepEqual(titleWords("Easy apply - New Application | Backend Intern"), ["backend"]);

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
