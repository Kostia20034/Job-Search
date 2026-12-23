/*
 * Automatic checks: answers to form questions
 *
 * In plain words: tests give the app example questions and check that it answers them correctly,
 * or leaves them alone when it should.
 */

// How application answers are found and checked
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveProfileAnswer,
  resolveVoluntaryAnswer,
  resolveDefaultAnswer,
  resolvePersonalAnswer,
  currentCompanyValue,
  resolveSchoolOrAddress
} from "../src/auto_apply/profileAnswers.js";
import type { Profile } from "../src/auto_apply/profile.js";
import { checkLetter } from "../src/coverLetter/coverLetter.js";
import { learnable } from "../src/api/learnAnswers.js";
import { fieldName } from "../src/api/sentDetails.js";
import { valid, isSensitive } from "../src/auto_apply/resolveAnswers.js";

// Profile answers for wordings seen on real forms (Smartsheet,
// Alarm.com). A fixed profile, not profile.json.
test("profile answers", () => {
  const profile = {
    employment: { company: "Acme" },
    applicationInfo: {
      hourlyRate: 30,
      annualSalary: 75000,
      atLeast18: true,
      heardAbout: "LinkedIn",
      defaultNo: { restrictiveAgreement: true }
    },
    voluntaryIdentification: {
      gender: "Male",
      hispanicEthnicity: "No",
      veteranStatus: "I am not a protected veteran",
      race: "White",
      disabilityStatus: "No, I do not have a disability and have not had one in the past",
      transgender: "No"
    }
  } as unknown as Profile;
  const context = { company: "Alarm.com", appliedBefore: false };
  const q = (label: string, options: string[], type = "combobox") => ({
    id: "q",
    label,
    type,
    options,
    required: true
  });
  const age = q("Are you over the age of eighteen (18)?", ["Yes", "No"], "radio");
  assert.equal(resolveDefaultAnswer(age, profile, context)?.value, "Yes");
  const visa = q(
    "Will you now, or in the future, require visa sponsorship to maintain legal employment status at Bombardier in the United States?",
    ["Yes", "No"],
    "radio"
  );
  const auth = { workAuthorization: { requiresSponsorshipNow: false, requiresSponsorshipInFuture: true } };
  assert.equal(resolveProfileAnswer(visa, auth)?.value, "Yes");
  assert.equal(resolveProfileAnswer(visa, {}), null);
  assert.ok(isSensitive(q("Are you eligible to obtain ITAR clearance?", ["Yes", "No"], "radio")));
  const voluntary = (label: string, options: string[]) =>
    resolveVoluntaryAnswer(q(label, options), profile)?.value ?? null;
  const fallback = (label: string, options: string[], type?: string) =>
    resolveDefaultAnswer(q(label, options, type), profile, context)?.value ?? null;

  assert.equal(
    voluntary("I identify my gender as:*", ["Female", "Male", "Non-binary", "I don't wish to answer"]),
    "Male"
  );
  assert.equal(voluntary("I identify as transgender:*", ["Yes", "No", "I don't wish to answer"]), "No");
  assert.equal(
    voluntary("I identify my race / ethnicity as (select all that apply):*", [
      "Black / African American",
      "White / European",
      "Hispanic / Latinx",
      "I don't wish to answer"
    ]),
    "White / European"
  );
  assert.equal(
    voluntary("My veteran status is:*", [
      "Yes, I am a veteran",
      "No, I am not a veteran",
      "I don't wish to answer"
    ]),
    "No, I am not a veteran"
  );
  assert.equal(
    voluntary("What is your race and ethnicity?", [
      "Asian - A person having origins in ...",
      "White - A person having origins in any of the original peoples of Europe, North Africa, or the Middle East.",
      "Decline to self identify"
    ]),
    "White - A person having origins in any of the original peoples of Europe, North Africa, or the Middle East."
  );
  assert.equal(
    voluntary("Are you a military veteran with one of the United States armed forces?", [
      "Yes",
      "No",
      "Prefer not to say"
    ]),
    "No"
  );
  assert.equal(voluntary("I identify my gender as", ["Man", "Woman", "Decline"]), "Man");
  assert.equal(voluntary("Are you Hispanic or Latino?", ["Yes", "No", "Decline to self identify"]), "No");
  // Unclear wording stays for the user
  assert.equal(voluntary("Gender", ["Option A", "Option B"]), null);

  assert.equal(fallback("Are you over 18 years of age?*", ["Yes", "No"]), "Yes");
  assert.equal(
    fallback(
      "Are you currently subject to any restrictive covenant, non-compete, non-solicit, confidentiality or any other agreement that may limit or restrict your scope and ability to work for Alarm.com (or its subsidiaries)?*",
      ["Yes", "No"]
    ),
    "No"
  );
  assert.equal(
    fallback("What are your compensation expectations for this role? *", [
      "$50,000 – $60,000",
      "$60,000 – $70,000",
      "$70,000 – $80,000",
      "$80,000 – $90,000"
    ]),
    "$70,000 – $80,000"
  );
  assert.equal(fallback("What is your desired salary?*", [], "text"), "$30/hour");
  assert.equal(
    fallback("Expected hourly pay range", ["$20 - $25/hr", "$26 - $35/hr", "$36+/hr"]),
    "$26 - $35/hr"
  );
  assert.equal(fallback("What is your expected annual base salary?", [], "text"), "$75,000");
  // No option names LinkedIn: it is the job board option (Wolverine)
  assert.equal(
    fallback("How did you hear about this job?", [
      "Job board or job site",
      "Our careers website",
      "Contacted by one of our recruiters",
      "Social media or online content",
      "Other"
    ]),
    "Job board or job site"
  );
  assert.equal(
    fallback("How did you hear about us?", [
      "LinkedIn - Job Posting",
      "LinkedIn - Company Post",
      "Job board"
    ]),
    "LinkedIn - Job Posting"
  );
  assert.equal(fallback("Where did you originally hear about this role?", [], "text"), "LinkedIn");
});

// Website / portfolio links and Lever "Title | hint" labels
test("personal answers", () => {
  const profile = {
    personal: { firstName: "Ann", lastName: "Lee", email: "a@example.com", phone: "1" },
    address: {
      street: "",
      city: "Chicago",
      state: "Illinois",
      stateCode: "IL",
      zipCode: "60601",
      country: "United States"
    },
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

// Lever "Current company": current job, else latest, else school
test("current company", () => {
  assert.equal(currentCompanyValue({ employment: { company: "Initech", current: true } }), "Initech");
  assert.equal(
    currentCompanyValue({
      employment: { company: "Initech", current: false },
      education: { university: "State U" }
    }),
    "Initech"
  );
  assert.equal(
    currentCompanyValue({ employment: { company: "" }, education: { university: "State U" } }),
    "State U"
  );
});

// Typed answers: only safe, reusable kinds are learned
test("learning typed answers", () => {
  const a = (label: string, value = "Yes", options: string[] = []) =>
    learnable({ label, type: "text", value, options });
  assert.equal(a("How many years of Python experience do you have?", "3"), true);
  assert.equal(a("Do you require visa sponsorship?"), false);
  assert.equal(a("Gender"), false);
  assert.equal(a("Phone number", "555"), false);
  assert.equal(a("I agree to the privacy policy", "Yes", ["I agree"]), false);
  assert.equal(a("Anything else?", ""), false);
});

test("field names in What was sent", () => {
  assert.deepEqual(
    [
      "lever_urls_GitHub",
      "school--0",
      "candidate-location",
      "first_name",
      "start-date-month-0",
      "lever_eeo_race",
      "current-role-0_1"
    ].map(fieldName),
    ["GitHub", "School", "Location", "First name", "Start month", "Race", "Current job"]
  );
});

// Cover letters: only facts from the resume, no promises
test("cover letter checks", () => {
  const facts =
    "Built an HTTP/1.1 server in C with epoll. Spring Boot REST API with PostgreSQL and JWT. Automated 500+ UI tests with Selenium. Graduating 2027.";
  const body = (extra: string) => [
    "I am applying for the Backend Engineer role at Acme because it matches the backend projects I have built during my studies and the systems programming I enjoy most.",
    `In my Art Gallery project I built a Spring Boot REST API with PostgreSQL and JWT, and I also wrote an HTTP/1.1 server in C with epoll that handles GET and POST requests and returns the right error codes for bad input. ${extra}`,
    "I am a Computer Science student graduating in 2027, and I would be glad to bring this experience to the Acme engineering team and keep learning there from experienced engineers who build reliable services every day, while sharing what I learned from my own backend and testing work."
  ];
  assert.equal(checkLetter(body(""), facts, "Acme"), null);
  assert.match(
    String(checkLetter(body("I also used Kubernetes and Kafka daily."), facts, "Acme")),
    /skills not in the resume: Kafka, Kubernetes/
  );
  assert.match(String(checkLetter(body("It served 10,000 users."), facts, "Acme")), /numbers/);
  assert.equal(checkLetter(body("I automated 500+ UI tests with Selenium."), facts, "Acme"), null);
  assert.equal(
    checkLetter(body("I am happy to relocate to Austin."), facts, "Acme"),
    "location or start promise"
  );
  assert.equal(checkLetter(body(""), facts, "Globex"), "company");
  assert.equal(checkLetter(body("[Your Name]"), facts, "Acme"), "placeholder");
});

// An AI draft is used only when it is one of the form's own options
test("AI answers must match the form's real options", () => {
  const q = (type: string, options: string[] = []) => ({
    id: "q",
    label: "Question",
    type,
    options,
    required: true
  });
  const select = q("select", ["Yes", "No"]);
  assert.equal(valid(select, "Yes"), true);
  assert.equal(valid(select, "yes"), false, "close is not enough");
  assert.equal(valid(select, "Maybe"), false, "an invented option");
  assert.equal(valid(select, ""), false);
  assert.equal(valid(select, 3), false, "not text");

  const boxes = q("checkbox", ["Python", "Java", "Go"]);
  assert.equal(valid(boxes, JSON.stringify(["Python", "Go"])), true);
  assert.equal(valid(boxes, JSON.stringify(["Python", "Rust"])), false, "one invented choice spoils it");
  assert.equal(valid(boxes, JSON.stringify([])), false);

  assert.equal(valid(q("text"), "I like building APIs."), true, "free text has no options");
  assert.equal(valid(q("file"), "resume.pdf"), false, "files are never AI answers");
});

// Legal, consent and personal-identity questions are left for the user
test("sensitive questions are never answered automatically", () => {
  const q = (label: string, options: string[] = []) => ({
    id: "q",
    label,
    type: "select",
    options,
    required: true
  });
  for (const label of [
    "I acknowledge the privacy notice",
    "Do you consent to a background check?",
    "Are you a U.S. citizen?",
    "Please select your race",
    "Veteran status",
    "Will you sign a non-competition agreement?",
    "Can you obtain a security clearance?"
  ])
    assert.equal(isSensitive(q(label)), true, label);
  assert.equal(isSensitive(q("Please confirm", ["I agree", "I do not agree"])), true, "a consent option");
  assert.equal(isSensitive(q("How many years of Python experience do you have?", ["0-1", "2-3"])), false);
  assert.equal(isSensitive(q("Are you comfortable working in a team?", ["Yes", "No"])), false);
});

// NetJets (SuccessFactors) got the whole address in "Address Line 2"
test("address line 2 is only the apartment", () => {
  const address = {
    street: "1 Main St",
    apartment: "",
    city: "Deerfield",
    state: "Illinois",
    stateCode: "IL",
    zipCode: "60015",
    country: "United States"
  };
  const q = (label: string) => ({ id: "x", label, type: "text", options: [], required: false });
  const profile = (apartment: string) => ({ address: { ...address, apartment }, education: {} }) as never;
  assert.equal(resolveSchoolOrAddress(q("Address Line 2"), profile("")), null);
  assert.equal(resolveSchoolOrAddress(q("Address Line 2"), profile("Apt 4"))?.value, "Apt 4");
  assert.equal(
    resolveSchoolOrAddress(q("Home address"), profile(""))?.value,
    "1 Main St, Deerfield, IL 60015"
  );
});
