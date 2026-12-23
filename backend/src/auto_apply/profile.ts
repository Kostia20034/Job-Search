/*
 * The user's profile
 *
 * In plain words: describes which details the app knows about the user (name, school, jobs,
 * preferences) and reads them from a file on this computer.
 */

import { readFile } from "node:fs/promises";

// Everything the profile can hold
export type Profile = {
  personal: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    phoneCountry: string;
    phoneDialCode: string;
  };

  address: {
    street: string;
    apartment: string;
    city: string;
    state: string;
    stateCode: string;
    zipCode: string;
    country: string;
    countryCode: string;
    // Workday "County" ("Lake")
    county?: string;
  };

  education: {
    university: string;
    universityAliases: string[];
    degree: string;
    major: string;
    startMonth: string;
    startYear: number;
    graduationMonth: string;
    graduationYear: number;
  };

  preferences: {
    relocation: boolean;
    preferredLocation: string;
    candidateLocation: string;
    internSeason: string;
    idealStartDate: string;
    onsiteWorkAccepted: boolean;
    // Hours a week the user can work while still in school, and
    // whether they can start full-time after graduating (only true
    // is told to the AI; anything else stays for the user)
    hoursPerWeekDuringSchool?: number | null;
    fullTimeAfterGraduation?: boolean | null;
  };

  employment: {
    company: string;
    title: string;
    startMonth: string;
    startYear: string;
    endMonth: string;
    endYear: string;
    current: boolean;
  };

  links: {
    linkedin: string;
    github: string;
  };

  applicationInfo: {
    preferredName: string;
    pronouns: string;
    heardAboutCompany: Record<string, string>;
    processingConsent: boolean;
    // User-confirmed: accept application agreements, privacy
    // notices and codes of conduct (reviewed before submission)
    acceptAgreements?: boolean;
    // Internship pay expectation in USD per hour
    hourlyRate?: number;
    // Full-time salary expectation in USD per year, for annual
    // salary questions and range dropdowns ("$70,000 – $80,000")
    annualSalary?: number;
    // "Are you over 18 years of age?"
    atLeast18?: boolean;
    // Default answer to "How did you hear about us?"
    heardAbout?: string;
    // Questions answered "No" unless the app knows otherwise
    defaultNo?: {
      referred?: boolean;
      relativesAtCompany?: boolean;
      workedAtCompany?: boolean;
      appliedBefore?: boolean;
      // Non-compete, non-solicit or other restrictive agreements
      restrictiveAgreement?: boolean;
    };
  };

  workAuthorization: {
    authorizedToWorkInUS: boolean | null;
    requiresSponsorshipNow: boolean | null;
    requiresSponsorshipInFuture: boolean | null;
  };

  voluntaryIdentification: {
    gender: string | null;
    hispanicEthnicity: string | null;
    veteranStatus: string | null;
    race: string | null;
    disabilityStatus: string | null;
    // "I identify as transgender" ("No")
    transgender?: string | null;
  };

  documents: {
    resume: string;
    transcript: string;
  };
};

// Reads the profile from disk
export async function loadProfile(): Promise<Profile> {
  return JSON.parse(await readFile("profile.json", "utf8"));
}
