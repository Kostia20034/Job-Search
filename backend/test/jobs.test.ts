// Which jobs are picked and how they are scored
import { test } from "node:test";
import assert from "node:assert/strict";
import { requiresClearance } from "../src/filters/eligibility.js";
import { matchJob, onResume } from "../src/filters/matchScore.js";
import { serverOf } from "../src/services/candidateDescriptions.js";
import { jobKey } from "../src/database/manualApplications.js";
import { cleanTitle, smartRecruitersCompany, boardTitle } from "../src/api/pageApplications.js";
import { skillsIn } from "../src/filters/skills.js";
import { cleanJobFilters } from "../src/filters/jobFilters.js";
import { pickJobs, rankJob } from "../src/filters/ranking.js";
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
  const resume = "Skills: Java, TypeScript, Node.js, PostgreSQL, React, C++, Playwright, Linux";
  // Only the job's skills count: the share that is on the resume
  const match = matchJob(["TypeScript", "Node.js", "Playwright", "Go"], resume);
  assert.equal(match.score, 75);
  assert.deepEqual(match.newSkills, ["Go"]);
  assert.deepEqual(match.reasons, ["You have 3 of 4 skills: TypeScript, Node.js, Playwright"]);
  assert.equal(matchJob(["Scala", "Spark", "Kafka"], resume).score, 0);
  // One named skill is not a full match; no known skills, no score
  assert.equal(matchJob(["Java"], resume).score, 33);
  assert.equal(matchJob([], resume).score, null);
  assert.equal(matchJob(null, resume).score, null);
  // A tester job scores like any other job with these skills
  const row = { id: 1, company_name: "A", application_url: "", locations: [], is_new: false, required_skills: null, description: "Java, Playwright and Linux" };
  assert.equal(rankJob({ ...row, title: "Software Tester" }, { resumeText: resume }).score, 100);
  assert.equal(rankJob({ ...row, title: "Backend Engineer" }, { resumeText: resume }).score, 100);

  // "Java" is not "JavaScript"; "C++" is not "C"
  assert.equal(onResume("Java", "JavaScript only"), false);
  assert.equal(onResume("C++", "We use C++ and Rust"), true);
  assert.deepEqual(
    skillsIn("You will build REST APIs in Java and Spring Boot on AWS, deployed with Docker. Located in Washington, D.C. Spring 2027 start."),
    ["Java", "Spring Boot", "REST", "AWS", "Docker"]
  );
});

// Descriptions: one server's "too many requests" doesn't stop the others
test("servers for rate limits", () => {
  assert.equal(serverOf("https://acme.wd1.myworkdayjobs.com/en-US/x/job/1"), "wd1.myworkdayjobs.com");
  assert.equal(serverOf("https://globex.wd1.myworkdayjobs.com/x/job/2"), "wd1.myworkdayjobs.com");
  assert.equal(serverOf("https://globex.wd501.myworkdayjobs.com/x/job/2"), "wd501.myworkdayjobs.com");
  assert.equal(serverOf("https://wd5.myworkdaysite.com/recruiting/a/b/job/3"), "wd5.myworkdaysite.com");
  assert.equal(serverOf("https://job-boards.greenhouse.io/acme/jobs/1"), "greenhouse.io");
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
  assert.deepEqual(boardTitle("https://boards.greenhouse.io/acme/jobs/1", "Job Application for Engineer Intern at Acme"), { title: "Engineer Intern", company: "Acme" });
  assert.deepEqual(boardTitle("https://jobs.lever.co/acme/1b2c/apply", "Acme - Engineer Intern - Chicago"), { title: "Engineer Intern - Chicago", company: "Acme" });
  assert.equal(boardTitle("https://careers.acme.com/jobs/1", "Acme - Engineer"), null);
  const smart = "https://jobs.smartrecruiters.com/oneclick-ui/company/Intuitive/publication/ffc9";
  assert.equal(jobKey(`${smart}/screening`), jobKey(smart));
  assert.equal(smartRecruitersCompany(`${smart}/screening`), "Intuitive");
  assert.equal(smartRecruitersCompany("https://jobs.smartrecruiters.com/NorthwesternMedicine/744"), "Northwestern Medicine");
  assert.equal(smartRecruitersCompany("https://careers.acme.com/jobs/1"), null);
});

// The daily run's pick: new first, then by score, minimum score
test("daily job pick", () => {
  const job = (id: number, score: number | null, isNew = false) => ({ id, score, is_new: isNew });
  const jobs = [job(1, 40, true), job(2, 90, true), job(3, 70), job(4, 95), job(5, 60), job(6, 30), job(7, null, true)];
  const ids = (list: { id: number }[]) => list.map(j => j.id);
  // limit 3, score at least 50: the new one, then the best older ones
  assert.deepEqual(ids(pickJobs(jobs, 3, { minScore: 50 })), [2, 4, 3]);
  // Without a minimum, new jobs always come first, even beyond the limit
  assert.deepEqual(ids(pickJobs(jobs, 1, { minScore: 0 })), [2, 1, 7], "unknown skills last, and only without a minimum");
});

test("pay in a posting", () => {
  assert.equal(payIn("Compensation: $48.35/hour, paid weekly"), "$48.35/hour");
  assert.equal(payIn("Base salary $120,000 - $150,000 per year plus equity"), "$120,000 - $150,000 per year");
  assert.equal(payIn("Competitive pay"), null);
});

test("technologies named in a posting", async () => {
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
  assert.deepEqual([cleanJobFilters({}).usOnly, cleanJobFilters({ usOnly: false }).usOnly, cleanJobFilters({ hideClearance: false }).hideClearance], [true, false, false]);
});

test("oldest job setting: 14 days unless changed, 0 = any age", () => {
  const age = (maxAgeDays?: unknown) => validSettings({ dailyRun: { maxAgeDays } }, DEFAULT_SETTINGS).dailyRun.maxAgeDays;
  assert.deepEqual([age(), age(0), age(30), age(-5), age("x")], [14, 0, 30, 0, 14]);
});

