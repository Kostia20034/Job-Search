/*
 * Answers that come straight from the profile
 *
 * In plain words: many form questions have a fixed, known answer, such as name, school or expected
 * pay. This file recognises them, however they are worded, and answers them without any AI. When a
 * question is unclear it gives no answer, and the user decides.
 */

import type { Question } from "./question.js";
import type { AIAnswer } from "./groq.js";
import type { Profile as ApplicantProfile } from "./profile.js";

// The user's own statements about their right to work; null means "not said"
type WorkAuthorization = {
  authorizedToWorkInUS?: boolean | null;
  requiresSponsorshipNow?: boolean | null;
  requiresSponsorshipInFuture?: boolean | null;
};

// Optional fields for future profile expansion.
// Compatible with the existing Profile type.
type ExtendedProfile = ApplicantProfile & {
  personal: {
    fullLegalName?: string;
    nativeLegalName?: string;
  };
  education: {
    gpa?: number | string | null;
    currentlyEnrolled?: boolean | null;
  };
};

// Simplifies a question so different spellings look the same
function normalizeLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/\(\s*(?:e\.g\.|for example:?).*?\)/g, "")
    .replace(/\bu\.s\.a?\.?/g, "us")
    .replace(/[?*.]/g, "")
    .replace(/[-–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// The same, and drops openings like "Please enter your..."
function normalizePersonalLabel(label: string): string {
  return normalizeLabel(label)
    .replace(/:/g, "")
    .replace(
      /^(please provide a link to your |please provide your |please provide |please enter your |please enter |what is your |what is the |your )/,
      ""
    )
    .trim();
}

// Return an answer only if it matches the actual field type
function createAnswer(question: Question, values: (string | number | null | undefined)[]): AIAnswer | null {
  const candidates = values
    .filter(value => value != null)
    .map(value => String(value).trim())
    .filter(Boolean);

  if (!candidates.length) return null;

  let value = candidates[0]!;

  if (["combobox", "radio", "select"].includes(question.type)) {
    const matching = question.options.filter(option =>
      candidates.some(candidate => candidate.toLowerCase() === option.trim().toLowerCase())
    );

    // Do not guess between multiple matching options
    if (matching.length !== 1) return null;

    value = matching[0]!;
  } else if (!["text", "textarea", "email", "tel", "url", "number"].includes(question.type)) {
    return null;
  }

  if (question.type === "number" && !/^\d+(\.\d+)?$/.test(value)) {
    return null;
  }

  if (question.type === "url" && !/^https?:\/\//i.test(value)) {
    value = `https://${value}`;
  }

  console.log(`Personal profile answer: ${question.label}`);

  return {
    id: question.id,
    value,
    status: "answered"
  };
}

// Resolve personal and academic information
export function resolvePersonalAnswer(question: Question, profile: ExtendedProfile): AIAnswer | null {
  const label = normalizePersonalLabel(question.label);

  const p = profile.personal;
  const a = profile.address;
  const e = profile.education;

  const fullName = `${p.firstName} ${p.lastName}`;
  const legalName = p.fullLegalName || fullName;

  const fullAddress = [a.street, a.apartment, `${a.city}, ${a.stateCode} ${a.zipCode}`, a.country]
    .filter(Boolean)
    .join(", ");

  const linkedin = profile.links.linkedin
    ? /^https?:\/\//i.test(profile.links.linkedin)
      ? profile.links.linkedin
      : `https://${profile.links.linkedin}`
    : "";

  const github = profile.links.github
    ? /^https?:\/\//i.test(profile.links.github)
      ? profile.links.github
      : `https://${profile.links.github}`
    : "";

  const fields: Record<string, (string | number | null | undefined)[]> = {
    // Personal information
    "first name": [p.firstName],
    "legal first name": [p.firstName],
    "last name": [p.lastName],
    "legal last name": [p.lastName],
    "full name": [fullName],
    "full legal name": [legalName],
    "legal name": [legalName],

    "full legal name in native language": [p.nativeLegalName],
    "legal name in native language": [p.nativeLegalName],

    "preferred name": [profile.applicationInfo.preferredName],
    "preferred first name": [profile.applicationInfo.preferredName],

    // Contact information
    email: [p.email],
    "email address": [p.email],
    phone: [p.phone],
    "phone number": [p.phone],
    "mobile phone": [p.phone],
    "mobile phone number": [p.phone],

    // Address
    address: [fullAddress],
    "legal address": [fullAddress],
    "home address": [fullAddress],
    "residential address": [fullAddress],
    "current address": [fullAddress],

    "street address": [a.street],
    "address line 1": [a.street],
    "address line 2": [a.apartment],

    city: [a.city],
    "city of residence": [a.city],
    "current city": [a.city],

    state: [a.state, a.stateCode],
    "state of residence": [a.state, a.stateCode],
    "current state": [a.state, a.stateCode],
    "which us state do you reside": [a.state, a.stateCode],
    "which us state do you reside in": [a.state, a.stateCode],
    "which state do you live in": [a.state, a.stateCode],
    "which state do you reside in": [a.state, a.stateCode],
    "what state do you live in": [a.state, a.stateCode],
    "what state do you reside in": [a.state, a.stateCode],

    "zip code": [a.zipCode],
    "postal code": [a.zipCode],
    "country of residence": [a.country, a.countryCode],

    location: [`${a.city}, ${a.state}, ${a.country}`],
    "current location": [`${a.city}, ${a.state}, ${a.country}`],

    // Professional links
    linkedin: [linkedin],
    "linkedin profile": [linkedin],
    "linkedin profile url": [linkedin],
    "linkedin url": [linkedin],
    "linkedin link": [linkedin],
    "link to your linkedin profile": [linkedin],

    github: [github],
    "github profile": [github],
    "github url": [github],
    "github profile url": [github],
    "github link": [github],
    "link to your github profile": [github],

    // A general link field: the GitHub profile is the user's own
    // public work (Twitter and the like stay empty)
    website: [github],
    "website url": [github],
    "personal website": [github],
    "personal website url": [github],
    "other website": [github],
    portfolio: [github],
    "portfolio url": [github],
    "portfolio link": [github],

    // Education
    school: [e.university, ...e.universityAliases],
    university: [e.university, ...e.universityAliases],
    college: [e.university, ...e.universityAliases],
    "school name": [e.university, ...e.universityAliases],
    "university name": [e.university, ...e.universityAliases],

    degree: [e.degree],
    "degree type": [e.degree],

    major: [e.major],
    discipline: [e.major],
    "field of study": [e.major],

    "graduation year": [e.graduationYear],
    "expected graduation year": [e.graduationYear],
    "anticipated graduation year": [e.graduationYear],

    "graduation month": [e.graduationMonth],
    "expected graduation month": [e.graduationMonth],

    gpa: [e.gpa],
    "current gpa": [e.gpa],
    "most recent gpa": [e.gpa],
    "gpa (undergraduate)": [e.gpa],
    "undergraduate gpa": [e.gpa],
    "cumulative gpa": [e.gpa],
    "please indicate your most recent gpa": [e.gpa]
  };

  // Direct profile mapping. Lever labels may read "Title | hint"
  // ("Preferred Name | What would you like us to call you?")
  const values = fields[label] ?? fields[label.split("|")[0]!.trim()];

  if (values) {
    return createAnswer(question, values);
  }

  // Graduation date
  if (
    /^(expected |anticipated )?graduation date$/.test(label) ||
    /^(when do you expect to graduate|when will you graduate)$/.test(label) ||
    /^please select and confirm your anticipated graduation date(?: \(please note you must be currently enrolled in a program\))?$/.test(
      label
    )
  ) {
    const month = e.graduationMonth;
    const year = e.graduationYear;

    if (!month || !year) return null;

    const months = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December"
    ];

    const monthIndex = months.findIndex(m => m.toLowerCase() === month.toLowerCase());

    const candidates = [`${month} ${year}`, `${month}, ${year}`, `${month.slice(0, 3)} ${year}`];

    if (monthIndex !== -1) {
      candidates.push(`${String(monthIndex + 1).padStart(2, "0")}/${year}`, `${monthIndex + 1}/${year}`);
    }

    return createAnswer(question, candidates);
  }

  // Current enrollment
  if (
    /^(are you currently enrolled|are you currently a student|are you a current college student)( in (a|an|the) (college|university|degree program))?$/.test(
      label
    )
  ) {
    if (typeof e.currentlyEnrolled !== "boolean") {
      return null;
    }

    return createAnswer(question, [e.currentlyEnrolled ? "Yes" : "No"]);
  }

  // Current computer science student
  if (
    /^(are you a current college student majoring in computer science or related field|are you currently studying computer science)$/.test(
      label
    )
  ) {
    if (e.currentlyEnrolled === true && e.major.toLowerCase().trim() === "computer science") {
      return createAnswer(question, ["Yes"]);
    }

    if (e.currentlyEnrolled === false) {
      return createAnswer(question, ["No"]);
    }
  }

  return null;
}

// Detect legal and immigration-related questions
// Legal status questions the profile does not answer.
// These always stay manual, even when work authorization is known.
export function isImmigrationStatusQuestion(label: string): boolean {
  return /citizen|refugee|asylee|green card|permanent resident|u\.?s\.? person|export.control|clearance|\bitar\b/i.test(
    label
  );
}

// "I certify that ..." attests to the application; "certifications"
// (credentials) must not match, so only the verb forms count.
const AGREEMENT_LABEL =
  /consent|agree|acknowledg|attest|\bI (?:hereby )?certify\b|\bcertify that\b|privacy (?:statement|notice|policy)|code of conduct|terms (?:and|&) conditions|terms of (?:use|service)|data (?:protection|processing)/i;

// Factual questions about agreements, not requests to agree.
// Only checked when the label asks something: long legal
// statements often contain "subject to" or "signed" themselves.
const NOT_AGREEMENT =
  /bound by|subject to|party to|restrict|non.?compet|non.?solicit|confidentiality agreement|signed|any agreements?|have you (?:ever )?(?:entered|signed)/i;

// True when the text is a real question, not just a field name
function asksQuestion(label: string): boolean {
  return (
    label.includes("?") || /^\s*(?:are|have|do|does|did|is|was|were|will|would|can|could)\b/i.test(label)
  );
}

const AGREE_OPTION = /\b(?:agree|accept|acknowledge|consent|confirm|certify|attest|understand)\b/i;

const DECLINE_OPTION = /\b(?:not|don'?t|disagree|decline|refuse|withdraw|no)\b/i;

// Accept agreements and acknowledgements when the user has
// opted in. Picks the single affirmative option; anything
// ambiguous is left for manual review.
export function resolveAgreementAnswer(question: Question, profile: ApplicantProfile): AIAnswer | null {
  if (profile.applicationInfo.acceptAgreements !== true) {
    return null;
  }

  if (
    !["combobox", "radio", "select", "checkbox"].includes(question.type) ||
    !question.options.length ||
    (asksQuestion(question.label) && NOT_AGREEMENT.test(question.label))
  ) {
    return null;
  }

  const agreementLabel = AGREEMENT_LABEL.test(question.label);

  const affirmative = question.options.filter(
    option =>
      !DECLINE_OPTION.test(option) &&
      (AGREE_OPTION.test(option) || (agreementLabel && /^\s*yes\b/i.test(option)))
  );

  if (affirmative.length !== 1) {
    return null;
  }

  // Options like "I agree" only count when they are the
  // whole point of the question
  if (!agreementLabel && question.options.length > 2) {
    return null;
  }

  console.log(`Agreement accepted: ${question.label} -> ${affirmative[0]}`);

  return {
    id: question.id,
    value: affirmative[0]!,
    status: "answered"
  };
}

// True for questions about visas, citizenship or the right to work. The app never guesses these.
export function isWorkAuthorizationQuestion(label: string): boolean {
  return /sponsor|visa|citizen|refugee|export.control|clearance|work.authorization|authori[sz]ed to work|legally work|eligible to work|right to work|work permit|employment eligibility/i.test(
    label
  );
}

// Resolve confirmed work authorization information
export function resolveProfileAnswer(
  question: Question,
  profile: { workAuthorization?: WorkAuthorization }
): AIAnswer | null {
  const auth = profile.workAuthorization;

  if (!auth || !question.label.trim()) {
    return null;
  }

  if (!["combobox", "radio", "select"].includes(question.type)) {
    return null;
  }

  const label = normalizeLabel(question.label);

  let value: boolean | null | undefined;

  // Protect legally distinct or ambiguous questions
  if (
    /citizen|refugee|export control|clearance|renew|all employers|any employer|proof|restriction|permanent|unrestricted|h\s?1b|\bopt\b|\bcpt\b|without|not require|do not|don't|unless|\bif\b/.test(
      label
    )
  ) {
    return null;
  }

  // Sponsorship
  if (/\bsponsorship\b/.test(label)) {
    const asksForSponsorship = /^(will|do|would) you\b/.test(label) && /\b(require|need)\b/.test(label);

    if (!asksForSponsorship) return null;

    const asksAboutFuture = /\bfuture\b|at any point|\bever\b|\bnext\b|\bwithin\b/.test(label);

    const asksAboutNow = /\b(now|currently|current)\b/.test(label);

    if (asksAboutNow && asksAboutFuture) {
      if (auth.requiresSponsorshipNow === true || auth.requiresSponsorshipInFuture === true) {
        value = true;
      } else if (auth.requiresSponsorshipNow === false && auth.requiresSponsorshipInFuture === false) {
        value = false;
      }
    } else if (asksAboutFuture) {
      value = auth.requiresSponsorshipInFuture;
    } else if (asksAboutNow) {
      value = auth.requiresSponsorshipNow;
    } else if (auth.requiresSponsorshipNow === auth.requiresSponsorshipInFuture) {
      value = auth.requiresSponsorshipNow;
    }

    // US work authorization
  } else if (
    /^(are you (currently )?(legally |lawfully )?(authori[sz]ed|eligible) to work( legally| lawfully)?|can you legally work|do you have (the )?legal right to work) in (the )?(us|usa|united states)$/.test(
      label
    )
  ) {
    value = auth.authorizedToWorkInUS;
  }

  if (typeof value !== "boolean") {
    return null;
  }

  const expected = value ? "yes" : "no";

  const options = question.options.filter(option => option.trim().toLowerCase() === expected);

  if (options.length !== 1) {
    return null;
  }

  console.log(`Profile answer: ${question.label} -> ${options[0]}`);

  return {
    id: question.id,
    value: options[0]!,
    status: "answered"
  };
}

// Facts about this application that the default answers depend on
export type ApplicationContext = {
  company: string;
  // An earlier application to the same company was submitted
  appliedBefore: boolean;
};

// Fields where one of the given options is picked, and fields where text is typed
const CHOICE_TYPES = ["combobox", "radio", "select", "checkbox"];
const TEXT_TYPES = ["text", "textarea"];

// Makes one finished answer and writes the reason to the log
function answer(question: Question, value: string, reason: string): AIAnswer {
  console.log(`Default answer (${reason}): ${question.label} -> ${value}`);
  return { id: question.id, value, status: "answered" };
}

// The single option meaning "No" ("No", "No, I have not"), if any
function noOption(options: string[]): string | null {
  const matches = options.filter(o => /^\s*no\b/i.test(o));
  return matches.length === 1 ? matches[0]! : null;
}

// The question names this company, or asks about "us" / "here"
function mentionsCompany(label: string, company: string): boolean {
  const name = company.trim().toLowerCase();
  const text = label.toLowerCase();

  // "IMC Trading" is often written "IMC"
  const first = name.split(/\s+/)[0] ?? "";

  return (
    (name.length >= 3 && text.includes(name)) ||
    (first.length >= 3 && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text)) ||
    /\b(?:this company|our company|the company|us|here|our team)\b/.test(text)
  );
}

// Amounts in an option: "$70,000 – $80,000" -> [70000, 80000],
// "$70K+" -> [70000], "$25 - $35/hr" -> [25, 35]
function amounts(option: string): number[] {
  return [...option.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)]
    .map(m => Number(m[1]!.replace(/,/g, "")) * (m[2] ? 1000 : 1))
    .filter(n => Number.isFinite(n) && n > 0);
}

// The one option whose range contains the amount, among options
// of the same scale (hourly below 1000, yearly from 1000)
function fittingRange(options: string[], amount: number): string | null {
  const yearly = amount >= 1000;
  const fitting = options.filter(option => {
    const numbers = amounts(option);
    if (!numbers.length || numbers.some(n => n >= 1000 !== yearly)) return false;
    if (numbers.length === 1) {
      return /\+|or more|and above|above/i.test(option) ? amount >= numbers[0]! : amount === numbers[0];
    }
    return amount >= Math.min(...numbers) && amount <= Math.max(...numbers);
  });
  return fitting.length === 1 ? fitting[0]! : null;
}

// Expected pay, as an hourly or yearly amount or as a range from a list
function salaryAnswer(question: Question, rate?: number, annual?: number): AIAnswer | null {
  const yearly = /annual|per year|yearly|\bbase salary\b|\/\s*yr\b/i.test(question.label);

  // "Is this range acceptable?" asks for agreement, not a number
  if (/acceptable|comfortable|okay with|ok with|agree|meet your/i.test(question.label)) return null;

  if (TEXT_TYPES.includes(question.type)) {
    // Annual salary questions cannot be answered with an hourly rate
    if (yearly) return annual ? answer(question, `$${annual.toLocaleString("en-US")}`, "salary") : null;
    return rate ? answer(question, `$${rate}/hour`, "salary") : null;
  }

  if (!CHOICE_TYPES.includes(question.type)) return null;

  // Hourly ranges ("$25 - $35/hr") first, then yearly ranges
  const option =
    (rate && !yearly ? fittingRange(question.options, rate) : null) ??
    (annual ? fittingRange(question.options, annual) : null);

  return option ? answer(question, option, "salary") : null;
}

// "How did you hear about us?"
function heardAboutAnswer(question: Question, source: string): AIAnswer | null {
  if (TEXT_TYPES.includes(question.type)) {
    return answer(question, source, "source");
  }

  if (!CHOICE_TYPES.includes(question.type)) return null;

  const key = source.toLowerCase();
  let matches = question.options.filter(o => o.toLowerCase().includes(key));

  // "LinkedIn - Job Posting" over "LinkedIn - Company Post"
  if (matches.length > 1) {
    matches = matches.filter(o => /job|posting|listing|ad\b/i.test(o));
  }

  // No option names the site: a job board (LinkedIn, Indeed, ...) is
  // the one "Job board or job site" option
  if (!matches.length && JOB_BOARDS.test(source)) {
    matches = question.options.filter(o =>
      /job (?:board|site|posting|search)|online job|job listing/i.test(o)
    );
  }

  return matches.length === 1 ? answer(question, matches[0]!, "source") : null;
}

// Well-known job websites
const JOB_BOARDS =
  /linkedin|indeed|handshake|glassdoor|ziprecruiter|simplify|monster|dice|wellfound|built ?in/i;

// Answers "No", but only when the form has one clear "No"
function noAnswer(question: Question, reason: string): AIAnswer | null {
  if (CHOICE_TYPES.includes(question.type)) {
    const no = noOption(question.options);
    return no ? answer(question, no, reason) : null;
  }

  return TEXT_TYPES.includes(question.type) ? answer(question, "No", reason) : null;
}

// Answers "Yes", but only when the form has one clear "Yes"
function yesAnswer(question: Question, reason: string): AIAnswer | null {
  if (CHOICE_TYPES.includes(question.type)) {
    const yes = question.options.filter(o => /^\s*yes\b/i.test(o));
    return yes.length === 1 ? answer(question, yes[0]!, reason) : null;
  }

  return TEXT_TYPES.includes(question.type) ? answer(question, "Yes", reason) : null;
}

// Answers from the user's application defaults: pay expectation,
// how they heard about the job, and questions that are "No"
// unless the app knows otherwise. Returns null when unsure.
export function resolveDefaultAnswer(
  question: Question,
  profile: ApplicantProfile,
  context: ApplicationContext
): AIAnswer | null {
  const info = profile.applicationInfo;
  const defaults = info.defaultNo ?? {};
  const label = question.label;

  if (!label.trim()) return null;

  // Follow-up text like "If yes, please explain" stays empty
  if (/^\s*if (?:yes|so|you (?:were|answered))\b/i.test(label)) return null;

  if (
    (info.hourlyRate || info.annualSalary) &&
    /salary|compensation|pay (?:expectation|rate|range)|hourly rate|desired (?:pay|rate|wage)|expected (?:pay|rate|wage|compensation)|wage expectation/i.test(
      label
    )
  ) {
    return salaryAnswer(question, info.hourlyRate, info.annualSalary);
  }

  if (
    info.atLeast18 &&
    /\b(?:over|at least|older than)\s+(?:the age of\s+)?(?:18|eighteen)\b|\b18 years (?:of age|old|or older)|\bage of 18\b|\b18 or older\b/i.test(
      label
    )
  ) {
    return yesAnswer(question, "age");
  }

  if (defaults.restrictiveAgreement && /restrictive covenant|non-?compet|non-?solicit/i.test(label)) {
    return noAnswer(question, "restrictive agreement");
  }

  if (
    info.heardAbout &&
    /how did you (?:first |originally )?(?:hear|learn|find out|come across)|how you (?:first |originally )?(?:heard|learned|found out|came across)|where did you (?:first |originally )?(?:hear|see|find|learn)|how did you find (?:this|the|our|us)|source of (?:this )?(?:application|job|posting)/i.test(
      label
    )
  ) {
    return heardAboutAnswer(question, info.heardAbout);
  }

  if (
    defaults.referred &&
    /were you referred|did (?:someone|anyone|an employee) refer|referred by (?:an? |any )?(?:current )?(?:employee|someone)|do you have (?:a|an employee) referral|employee referral\?/i.test(
      label
    )
  ) {
    return noAnswer(question, "referral");
  }

  if (!mentionsCompany(label, context.company)) return null;

  if (
    defaults.relativesAtCompany &&
    /(?:family|relative|spouse|partner|related to|friend)/i.test(label) &&
    /(?:employ|work)/i.test(label)
  ) {
    return noAnswer(question, "relatives");
  }

  if (
    defaults.workedAtCompany &&
    /(?:have you (?:ever )?(?:been )?(?:employed|worked)|previously (?:been )?(?:employed|worked)|former employee|current or former employee|are you (?:a )?current(?:ly)? (?:an )?employee|currently employed (?:by|with|at))/i.test(
      label
    )
  ) {
    // The user's own past employer is answered by a person
    const past = profile.employment.company.trim().toLowerCase();
    if (past && context.company.toLowerCase().includes(past)) return null;
    return noAnswer(question, "past employment");
  }

  if (
    defaults.appliedBefore &&
    /have you (?:previously |ever |already )?applied|applied (?:to|for|with) .{0,60}(?:before|previously|in the (?:last|past))/i.test(
      label
    )
  ) {
    return context.appliedBefore ? null : noAnswer(question, "previous application");
  }

  return null;
}

// Lowercase, without "the", "at", dashes, punctuation and
// parenthetical abbreviations: "University of Illinois at Chicago
// (UIC)" and "University of Illinois - Chicago" compare equal.
function normalizeSchool(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[–—-]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(?:the|at)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Questions that mention school but don't ask for its name
const NOT_SCHOOL_NAME =
  /high school|school year|returning to school|enrolled|degree|major|gpa|graduat|organization|club|student|attending [a-z]+ university\?/i;

const ADDRESS_QUESTION = /\baddress\b/i;

const NOT_ADDRESS = /e-?mail|ip address|web|url|address you\b|properly address/i;

// University name questions (dropdowns with thousands of schools,
// and "If you selected Other, write your school") and postal
// address questions, answered from the profile.
export function resolveSchoolOrAddress(question: Question, profile: ApplicantProfile): AIAnswer | null {
  const label = question.label;
  const e = profile.education;
  const a = profile.address;

  // "If you selected Other above, please write your school below"
  if (
    TEXT_TYPES.includes(question.type) &&
    /if you (?:selected|chose|picked)\W+other/i.test(label) &&
    /school|college|university/i.test(label)
  ) {
    return answer(question, e.university, "school");
  }

  if (/\b(?:school|college|university)\b/i.test(label) && !NOT_SCHOOL_NAME.test(label)) {
    if (TEXT_TYPES.includes(question.type)) {
      return /\bname\b|which|what|attend|current/i.test(label)
        ? answer(question, e.university, "school")
        : null;
    }

    if (!CHOICE_TYPES.includes(question.type) || !question.options.length) return null;

    const names = new Set([e.university, ...e.universityAliases].map(normalizeSchool));
    const matches = question.options.filter(o => names.has(normalizeSchool(o)));

    if (matches.length === 1) return answer(question, matches[0]!, "school");
    if (matches.length > 1) return null;

    // Not listed: "Other" is the truthful choice, unless an option
    // contains all distinctive words of the school ("illinois",
    // "chicago") and may be a variant that normalizing missed
    const words = normalizeSchool(e.university)
      .split(" ")
      .filter(w => !["university", "of", "college", "institute"].includes(w));

    const looksLikeSchool =
      words.length > 0 &&
      question.options.some(o => {
        const n = ` ${normalizeSchool(o)} `;
        return words.every(w => n.includes(` ${w} `));
      });

    const other = question.options.filter(o => /^\s*other\b/i.test(o));

    return !looksLikeSchool && other.length === 1 ? answer(question, other[0]!, "school not listed") : null;
  }

  if (TEXT_TYPES.includes(question.type) && ADDRESS_QUESTION.test(label) && !NOT_ADDRESS.test(label)) {
    const cityStateZip = `${a.city}, ${a.stateCode} ${a.zipCode}`;

    // "Address Line 2" is the apartment, never the whole address again
    if (/line 2|\bapt\b|apartment|suite/i.test(label)) {
      return a.apartment ? answer(question, a.apartment, "address") : null;
    }

    // "Street Address" alone (city, state, zip are separate fields)
    if (/street address/i.test(label) && !/full|city|zip|postal/i.test(label)) {
      return answer(question, [a.street, a.apartment].filter(Boolean).join(", "), "address");
    }

    // "Permanent address (city, state, zip code)"
    if (/city/i.test(label) && !/street/i.test(label)) {
      return answer(question, cityStateZip, "address");
    }

    const full = [a.street, a.apartment, cityStateZip].filter(Boolean).join(", ");
    return answer(question, full, "address");
  }

  return null;
}

// Voluntary self-identification questions worded by the employer
// ("I identify my gender as", "I identify as transgender", "What is
// your race and ethnicity?"), answered from
// profile.voluntaryIdentification like the standard EEOC fields.
// Only an option that clearly means the profile value is chosen.
const NOT_ANSWER = /decline|don.?t wish|do not wish|prefer not|not to (?:answer|disclose|say)|choose not/i;

// The one option that fits; none when several do, so the app never picks by chance
function uniqueOption(options: string[], test: (option: string) => boolean): string | null {
  const found = options.filter(o => !NOT_ANSWER.test(o) && test(o));
  return found.length === 1 ? found[0]! : null;
}

// Same text, or one starts with the other ("White" -> "White /
// European", "No, I do not have a disability and ..." -> "No, I do
// not have a disability")
function sameMeaning(options: string[], value: string): string | null {
  const wanted = value.toLowerCase().trim();
  const lower = (o: string) => o.toLowerCase().trim();
  return (
    uniqueOption(options, o => lower(o) === wanted) ??
    uniqueOption(options, o =>
      new RegExp(`^${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower(o))
    ) ??
    uniqueOption(options, o => lower(o).length >= 2 && wanted.startsWith(lower(o).replace(/[.\s]+$/, "")))
  );
}

// "No" answers worded differently: "No", "No, I am not a veteran"
const isNo = (o: string) => /^\s*no\b/i.test(o) || /\bi am not\b|\bnot a\b/i.test(o);

// Voluntary questions (gender, race, veteran, disability): only what the user put in the profile,
// and only when one option clearly means the same
export function resolveVoluntaryAnswer(question: Question, profile: ApplicantProfile): AIAnswer | null {
  if (!CHOICE_TYPES.includes(question.type) || !question.options.length) return null;

  const v = profile.voluntaryIdentification;
  if (!v) return null;

  const label = question.label;
  let value: string | null = null;

  if (/transgender/i.test(label)) {
    if (v.transgender) {
      value =
        sameMeaning(question.options, v.transgender) ??
        (/^no\b/i.test(v.transgender) ? uniqueOption(question.options, isNo) : null);
    }
  } else if (/veteran|military|armed forces/i.test(label)) {
    if (v.veteranStatus) {
      value =
        sameMeaning(question.options, v.veteranStatus) ??
        (/\bnot\b|^no\b/i.test(v.veteranStatus) ? uniqueOption(question.options, isNo) : null);
    }
  } else if (/disabilit/i.test(label)) {
    if (v.disabilityStatus) value = sameMeaning(question.options, v.disabilityStatus);
  } else if (
    /hispanic|latin[oax]/i.test(label) &&
    question.options.every(o => NOT_ANSWER.test(o) || /^\s*(?:yes|no)\b/i.test(o))
  ) {
    if (v.hispanicEthnicity) value = sameMeaning(question.options, v.hispanicEthnicity);
  } else if (/\brace\b|ethnicit/i.test(label)) {
    if (v.race) value = sameMeaning(question.options, v.race);
  } else if (/\bgender\b|\bsex\b/i.test(label) && !/pronoun|orientation/i.test(label)) {
    if (v.gender) {
      value =
        sameMeaning(question.options, v.gender) ??
        (/^male$/i.test(v.gender)
          ? uniqueOption(question.options, o => /^\s*(?:male|man)\b/i.test(o))
          : null) ??
        (/^female$/i.test(v.gender)
          ? uniqueOption(question.options, o => /^\s*(?:female|woman)\b/i.test(o))
          : null);
    }
  }

  if (!value) return null;

  console.log(`Voluntary identification: ${label} -> ${value}`);
  return { id: question.id, value, status: "answered" };
}

// Lever's "Current company" field (often required): the current job,
// else the latest one (students usually have none now), else the school
export function currentCompanyValue(profile: {
  employment?: { company?: string; current?: boolean } | null;
  education?: { university?: string } | null;
}): string {
  return profile.employment?.company?.trim() || profile.education?.university?.trim() || "";
}
