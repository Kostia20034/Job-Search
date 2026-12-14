
import { savedSettings, validSettings, DEFAULT_SETTINGS } from "../settings.js";
import { readFile } from "node:fs/promises";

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
    // Queue and prepare new jobs every day at a local time ("08:00")
    dailyRun?: {
      enabled: boolean;
      time: string;
      applications: number;
      // Share of queued jobs reserved for these locations (default
      // 0.3 for Chicago and Remote); the rest is any location
      preferredLocations?: string[];
      preferredShare?: number;
      // Set in the web UI (src/settings.ts): who picks jobs, lowest match score
      pick?: "app" | "you";
      minScore?: number;
    };
    // Standing approval: fully verified applications on these
    // platforms are submitted without a button press, up to the cap
    autoSubmit?: {
      greenhouse: boolean;
      // Workday: the extension clicks Submit on the review page when
      // no required field is empty (own daily cap of dailyCap)
      workday?: boolean;
      // Nothing is sent automatically (src/settings.ts)
      testMode?: boolean;
      dailyCap: number;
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

// profile.json with the settings changed in the web UI laid over
// applicationInfo (dailyRun, autoSubmit)
export async function loadProfile(): Promise<Profile> {
  const profile: Profile = JSON.parse(
    await readFile("profile.json", "utf8")
  );
  const saved = await savedSettings();
  const info = profile.applicationInfo;
  const base = validSettings({ dailyRun: info.dailyRun, autoSubmit: info.autoSubmit }, DEFAULT_SETTINGS);
  const settings = validSettings(saved, base);
  info.dailyRun = settings.dailyRun;
  info.autoSubmit = settings.autoSubmit;
  return profile;
}
