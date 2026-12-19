// Company replies and verification codes
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../src/services/gmailResponses.js";
import { waitForCode, giveCode, pendingCodes } from "../src/services/codeRequests.js";

// Gmail's per-minute limit: wait and go on; other refusals stop at once
test("Gmail reading limit", async () => {
  const { get, GmailQuotaError } = await import("../src/services/gmailCodes.js");
  const real = globalThis.fetch;
  let answers: Response[] = [];
  let asked = 0;
  globalThis.fetch = (async () => { asked++; return answers.shift()!; }) as typeof fetch;
  const refused = (status: number, reason: string) => new Response(JSON.stringify({ error: { errors: [{ reason }] } }), { status });
  try {
    answers = [refused(403, "rateLimitExceeded"), refused(429, ""), new Response('{"id":"1"}')];
    assert.deepEqual(await get("t", "/x", [1, 1]), { id: "1" });
    answers = [refused(403, "rateLimitExceeded"), refused(403, "userRateLimitExceeded")];
    await assert.rejects(get("t", "/x", [1]), GmailQuotaError);
    asked = 0;
    answers = [refused(403, "insufficientPermissions")];
    await assert.rejects(get("t", "/x", [1, 1]), /Gmail request failed \(403\)/);
    assert.equal(asked, 1);
  } finally {
    globalThis.fetch = real;
  }
});

test("the email is checked every 2 hours", async () => {
  const { emailCheckDue } = await import("../src/services/gmailResponses.js");
  const now = Date.parse("2026-12-19T12:00:00Z");
  assert.equal(emailCheckDue(null, now), true);
  assert.equal(emailCheckDue("2026-12-19T10:01:00Z", now), false);
  assert.equal(emailCheckDue("2026-12-19T10:00:00Z", now), true);
});

// Company reply labels (wordings seen in real emails)
test("reply labels", () => {
  const cases: [string, string][] = [
    // A confirmation describing the process is not a test (Wolverine)
    ["Thank you for your interest in Wolverine Trading. We wanted to let you know we received your application. Our interview process unfolds in five essential stages: A technical assessment to showcase your problem-solving skills and coding abilities. Manual review of your full application. Technical virtual interview with one of our engineers.", "confirmation"],
    ["Thanks for applying! Please complete your HackerRank assessment within 7 days.", "assessment"],
    ["Thank you for your application. As a next step, we invite you to complete the online assessment linked below.", "assessment"],
    ["The next step is an online assessment. You will find the link in this email.", "assessment"],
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

// A test's deadline from its email, by fixed phrases (only the date is kept)
test("assessment deadlines", async () => {
  const { assessmentDeadline } = await import("../src/services/gmailResponses.js");
  const got = new Date(2026, 11, 10, 9, 0); // Thu Dec 10, 2026
  const day = (text: string) => { const d = assessmentDeadline(text, got); return d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  assert.equal(day("Please complete the HackerRank assessment within 7 days."), "2026-12-17");
  assert.equal(day("The link expires in 72 hours."), "2026-12-13");
  assert.equal(day("You have five days to complete the challenge."), "2026-12-15");
  assert.equal(day("Please complete it by Monday, December 14."), "2026-12-14");
  assert.equal(day("Deadline: 12/20/2026"), "2026-12-20");
  assert.equal(day("Submit before 5 January 2027 at noon."), "2027-1-5");
  // No year and earlier in the year: next year
  assert.equal(day("Complete by Jan 4."), "2027-1-4");
  // Not a deadline, or too far off
  assert.equal(day("We received your application on December 1."), null);
  assert.equal(day("Thanks! Take the test when you're ready."), null);
  assert.equal(day("Complete by June 30, 2027."), null);
});
