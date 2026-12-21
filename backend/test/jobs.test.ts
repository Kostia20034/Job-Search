// Which jobs are picked and how they are scored
import { test } from "node:test";
import assert from "node:assert/strict";
import { requiresClearance } from "../src/filters/eligibility.js";
import { matchJob, onResume } from "../src/filters/matchScore.js";
import { serverOf } from "../src/services/candidateDescriptions.js";
import { jobPostingDescription } from "../src/fetchers/pageFetcher.js";
import { jobKey } from "../src/database/manualApplications.js";
import { cleanTitle, smartRecruitersCompany, boardTitle } from "../src/api/pageApplications.js";
import { skillsIn } from "../src/filters/skills.js";
import { cleanJobFilters, placeWords } from "../src/filters/jobFilters.js";
import { rankJob } from "../src/filters/ranking.js";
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

test("pay in a posting", () => {
  assert.equal(payIn("Compensation: $48.35/hour, paid weekly"), "$48.35/hour");
  assert.equal(payIn("Base salary $120,000 - $150,000 per year plus equity"), "$120,000 - $150,000 per year");
  assert.equal(payIn("Competitive pay"), null);
});

test("technologies named in a posting", async () => {
  const { skillsIn } = await import("../src/filters/skills.js");
  assert.deepEqual(skillsIn("We use Python, React and AWS. Experience with Docker is a plus."), ["Python", "React", "AWS", "Docker"]);
});

test("Today's filter bar keeps only known values", () => {
  const f = cleanJobFilters({
    types: ["internships", "fullTime"], days: 3, place: "  Illinois ", remote: "yes",
    keyword: "  front\u0000end ", fields: ["Cooking"], titleWords: ["chef"], degree: "PhD"
  });
  assert.deepEqual(f.types, ["internships"]);
  assert.equal(f.days, 3);
  assert.deepEqual([f.place, f.placeMatch], ["Illinois", ["illinois", "il"]]);
  assert.equal(f.remote, false);
  assert.equal(f.keyword, "front end");
  // The old, longer filters are gone; the software titles stay for an empty keyword
  assert.ok(!("fields" in f) && !("degree" in f));
  assert.ok(f.titleWords.includes("software engineer"));
  // Nothing given: both types, the past week, anywhere
  assert.deepEqual([cleanJobFilters({}).types.length, cleanJobFilters({}).days, cleanJobFilters({ days: 5 }).days], [2, 7, 7]);
  assert.deepEqual(cleanJobFilters({ types: [] }).types, ["internships", "newGrad"]);
  assert.deepEqual(placeWords("IL"), ["il", "illinois"]);
  assert.deepEqual(placeWords("Chicago"), ["chicago"]);
  assert.deepEqual([cleanJobFilters({}).usOnly, cleanJobFilters({ usOnly: false }).usOnly, cleanJobFilters({ hideClearance: false }).hideClearance], [true, false, false]);
});


// Company sites: the posting block search engines read (JSON-LD), also
// inside @graph or a list; pages without one give nothing
test("job description from a company page's posting block", () => {
  const page = (ld: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>Apply</body></html>`;
  assert.equal(jobPostingDescription(page({ "@type": "JobPosting", description: "<p>Use <b>Python</b> and SQL.</p>" })), "Use Python and SQL.");
  assert.equal(jobPostingDescription(page({ "@graph": [{ "@type": "Organization" }, { "@type": ["JobPosting"], description: "React" }] })), "React");
  assert.equal(jobPostingDescription(page([{ "@type": "BreadcrumbList" }, { "@type": "JobPosting", description: "Go" }])), "Go");
  assert.equal(jobPostingDescription(page({ "@type": "Organization", description: "We make chips" })), null);
  assert.equal(jobPostingDescription('<script type="application/ld+json">{broken</script>'), null);
});

// Company pages that build themselves with scripts are read in the hidden
// browser; a page asking for a human check is left alone
test("job description from a page drawn by scripts", async () => {
  const { createServer } = await import("node:http");
  const { openPageReader } = await import("../src/fetchers/browserFetcher.js");
  const posting = "We build payment systems. You will use Python, React and PostgreSQL every day. ".repeat(8);
  const pages: Record<string, string> = {
    "/job": `<html><body><nav>Home Careers</nav><main id="m"></main><script>setTimeout(() => { document.getElementById("m").innerText = ${JSON.stringify(posting)}; }, 300)</script></body></html>`,
    "/check": "<html><head><title>Attention Required</title></head><body>Please complete the captcha.</body></html>"
  };
  const server = createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(pages[req.url ?? ""] ?? ""); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const reader = await openPageReader();
  try {
    assert.equal(await reader.read(`${base}/job`), posting.trim());
    await assert.rejects(reader.read(`${base}/check`), /Human check/);
    await assert.rejects(reader.read(`${base}/empty`), /No posting text/);
  } finally {
    await reader.close();
    server.close();
  }
});
