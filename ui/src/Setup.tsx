/*
 * The first screen for a new user
 *
 * In plain words: asks for the details that every application form needs, such as name, school and
 * resume.
 */

import { useState } from "react";
import { api } from "./api";
import { AiKeys, type KeyStatus } from "./Keys";
import { AboutApp } from "./About";

// First run of a new copy: the facts every application needs. Work
// permission is never pre-filled; voluntary questions offer "don't
// wish to answer". Everything else is on the Profile screen later.

type Value = string | number | boolean | null;
type Sections = Record<string, Record<string, Value>>;
// What the app already knows about the user
export type ProfileData = {
  sections: Sections;
  resume: string | null;
  setupNeeded: boolean;
  keys?: KeyStatus;
};

// The text fields: where each is saved, its name and an example
const TEXT: [string, string, string, string?][] = [
  ["personal", "firstName", "First name"],
  ["personal", "lastName", "Last name"],
  ["personal", "email", "Email"],
  ["personal", "phone", "Phone", "(312) 555-0100"],
  ["address", "street", "Street"],
  ["address", "city", "City"],
  ["address", "state", "State", "Illinois"],
  ["address", "stateCode", "State code", "IL"],
  ["address", "zipCode", "ZIP code"],
  ["address", "county", "County", "Cook"],
  ["preferences", "candidateLocation", "Where you live (as on forms)", "Chicago, Illinois, United States"],
  ["education", "university", "School"],
  ["education", "degree", "Degree", "Bachelor's Degree"],
  ["education", "major", "Major", "Computer Science"],
  ["education", "startMonth", "Start month", "August"],
  ["education", "startYear", "Start year", "2024"],
  ["education", "graduationMonth", "Graduation month", "May"],
  ["education", "graduationYear", "Graduation year", "2028"],
  ["links", "linkedin", "LinkedIn link"],
  ["links", "github", "GitHub link"]
];

// Fields that can't be left empty
const REQUIRED = [
  "firstName",
  "lastName",
  "email",
  "phone",
  "city",
  "state",
  "zipCode",
  "university",
  "graduationYear"
];

// Questions with yes or no. Nothing is chosen in advance: the user has to answer.
const YES_NO: [string, string, string][] = [
  ["workAuthorization", "authorizedToWorkInUS", "Can you work in the US?"],
  ["workAuthorization", "requiresSponsorshipNow", "Do you need visa sponsorship now?"],
  ["workAuthorization", "requiresSponsorshipInFuture", "Will you need visa sponsorship later?"],
  ["applicationInfo", "atLeast18", "Are you 18 or older?"]
];

// Greenhouse's standard wordings, which forms are matched against
const DECLINE = "Decline To Self Identify";
// Voluntary questions and their choices
const CHOICES: [string, string, string[]][] = [
  ["gender", "Gender", ["Male", "Female", DECLINE]],
  ["hispanicEthnicity", "Hispanic or Latino", ["Yes", "No", DECLINE]],
  [
    "race",
    "Race",
    [
      "American Indian or Alaska Native",
      "Asian",
      "Black or African American",
      "Hispanic or Latino",
      "Native Hawaiian or Other Pacific Islander",
      "White",
      "Two or More Races",
      DECLINE
    ]
  ],
  [
    "veteranStatus",
    "Veteran",
    [
      "I am not a protected veteran",
      "I identify as one or more of the classifications of protected veteran",
      "I don't wish to answer"
    ]
  ],
  [
    "disabilityStatus",
    "Disability",
    [
      "No, I do not have a disability and have not had one in the past",
      "Yes, I have a disability, or have had one in the past",
      "I do not want to answer"
    ]
  ],
  ["transgender", "Transgender", ["No", "Yes", "I don't wish to answer"]]
];

// The screen itself
export default function Setup({ start, onDone }: { start: ProfileData; onDone: () => void }) {
  const [data, setData] = useState(start);
  const [message, setMessage] = useState("");

  const get = (section: string, key: string) => data.sections[section]?.[key];
  const set = (section: string, key: string, value: Value) =>
    setData({
      ...data,
      sections: { ...data.sections, [section]: { ...data.sections[section], [key]: value } }
    });

  const uploadResume = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    try {
      const saved = await api<ProfileData>("/profile/resume", {
        method: "POST",
        body: JSON.stringify({ name: file.name, base64: btoa(binary) })
      });
      setData({ ...data, resume: saved.resume });
      setMessage("");
    } catch {
      setMessage("That PDF can't be read. Use a text PDF (not a scan) under 8 MB.");
    }
  };

  const missing = [
    ...(!data.resume ? ["your resume"] : []),
    ...TEXT.filter(([, key]) => REQUIRED.includes(key))
      .filter(([s, k]) => !String(get(s, k) ?? "").trim())
      .map(([, , label]) => label.toLowerCase()),
    ...YES_NO.filter(([s, k]) => typeof get(s, k) !== "boolean").map(([, , label]) => `"${label}"`)
  ];

  const finish = async () => {
    if (missing.length) {
      setMessage(`Still needed: ${missing.join(", ")}.`);
      return;
    }
    try {
      const saved = await api<ProfileData>("/profile", {
        method: "PUT",
        body: JSON.stringify(data.sections)
      });
      if (saved.setupNeeded)
        setMessage(
          saved.keys && !saved.keys.groq && !saved.keys.gemini
            ? "Add an AI key first (top of the page)."
            : "Something is still missing. Check the fields above."
        );
      else onDone();
    } catch {
      setMessage("Could not save. Is the bot running?");
    }
  };

  return (
    <div className="settings">
      <section className="card">
        <h1>Let's set you up</h1>
        <p className="muted">
          Fill this in once. The app copies these answers into every application, so write them exactly as you
          would on a form. You can change everything later on the Profile screen.
        </p>
      </section>

      <AboutApp />

      <AiKeys />

      <section className="card">
        <h2>Resume (PDF)</h2>
        <p>
          {data.resume ? (
            <>
              Using <b>{data.resume}</b>
            </>
          ) : (
            "The AI reads it to answer questions about your experience."
          )}
        </p>
        <label className="upload">
          {data.resume ? "Choose another PDF" : "Choose your resume PDF"}{" "}
          <input type="file" accept="application/pdf" onChange={e => uploadResume(e.target.files?.[0])} />
        </label>
      </section>

      <section className="card">
        <h2>About you</h2>
        <div className="grid2">
          {TEXT.map(([section, key, label, example]) => (
            <label key={`${section}.${key}`}>
              {label}
              {REQUIRED.includes(key) ? " *" : ""}
              <input
                value={String(get(section, key) ?? "")}
                placeholder={example ?? ""}
                onChange={e => set(section, key, e.target.value)}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>Work permission *</h2>
        <p className="muted small">Answered on forms exactly as you set here. The app never guesses these.</p>
        <div className="grid2">
          {YES_NO.map(([section, key, label]) => {
            const value = get(section, key);
            return (
              <label key={key}>
                {label}
                <select
                  value={typeof value === "boolean" ? String(value) : ""}
                  onChange={e => set(section, key, e.target.value === "true")}
                >
                  <option value="" disabled>
                    Choose…
                  </option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </label>
            );
          })}
        </div>
      </section>

      <section className="card">
        <h2>Voluntary questions</h2>
        <p className="muted small">
          Companies ask these for diversity reports; they don't affect decisions. Leave a question empty to
          answer it yourself each time.
        </p>
        <div className="grid2">
          {CHOICES.map(([key, label, options]) => (
            <label key={key}>
              {label}
              <select
                value={String(get("voluntaryIdentification", key) ?? "")}
                onChange={e => set("voluntaryIdentification", key, e.target.value || null)}
              >
                <option value="">Ask me each time</option>
                {options.map(o => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </section>

      <div className="row sticky-save">
        <button className="primary" onClick={finish}>
          Done: start using the app
        </button>
        <span>{message}</span>
      </div>
    </div>
  );
}
