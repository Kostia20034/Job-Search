/*
 * The Profile screen
 *
 * In plain words: the user's details, resume and the answers the app has learned. Everything can
 * be changed here.
 */

import { useEffect, useState } from "react";
import { api } from "./api";

type Value = string | number | boolean | null;
// What the app sends for this screen
type ProfileData = { sections: Record<string, Record<string, Value>>; resume: string | null };
type Answers = { total: number; reusable: { question: string; answer: string }[] };

// Section titles and field names in plain words
const SECTIONS: [string, string, Record<string, string>][] = [
  [
    "personal",
    "About you",
    { firstName: "First name", lastName: "Last name", email: "Email", phone: "Phone" }
  ],
  [
    "applicationInfo",
    "For applications",
    {
      preferredName: "Preferred name",
      pronouns: "Pronouns",
      hourlyRate: "Expected hourly pay ($)",
      heardAbout: "How you heard about jobs (e.g. LinkedIn)",
      acceptAgreements: "Accept privacy notices and agreements for me (you still check before sending)"
    }
  ],
  [
    "address",
    "Address",
    {
      street: "Street",
      apartment: "Apartment",
      city: "City",
      state: "State",
      stateCode: "State code",
      zipCode: "ZIP code",
      country: "Country"
    }
  ],
  ["links", "Links", { linkedin: "LinkedIn", github: "GitHub" }],
  [
    "education",
    "Education",
    {
      university: "School",
      degree: "Degree",
      major: "Major",
      startMonth: "Start month",
      startYear: "Start year",
      graduationMonth: "Graduation month",
      graduationYear: "Graduation year"
    }
  ],
  [
    "employment",
    "Latest job",
    {
      company: "Company",
      title: "Job title",
      startMonth: "Start month",
      startYear: "Start year",
      endMonth: "End month",
      endYear: "End year",
      current: "I still work there"
    }
  ],
  [
    "preferences",
    "Preferences",
    {
      relocation: "Open to moving",
      onsiteWorkAccepted: "OK with working in the office",
      preferredLocation: "Preferred location",
      candidateLocation: "Where you live now",
      internSeason: "Internship season",
      idealStartDate: "Earliest start date",
      hoursPerWeekDuringSchool: "Hours a week I can work while in school",
      fullTimeAfterGraduation: "I can start full-time after graduating"
    }
  ],
  [
    "workAuthorization",
    "Work permission (answered exactly as set here)",
    {
      authorizedToWorkInUS: "I can work in the US",
      requiresSponsorshipNow: "I need visa sponsorship now",
      requiresSponsorshipInFuture: "I will need visa sponsorship later"
    }
  ],
  [
    "voluntaryIdentification",
    "Voluntary questions (exact wording from the forms)",
    {
      gender: "Gender",
      hispanicEthnicity: "Hispanic or Latino",
      race: "Race",
      veteranStatus: "Veteran status",
      disabilityStatus: "Disability"
    }
  ]
];

// The screen itself
export default function Profile() {
  const [data, setData] = useState<ProfileData | null>(null);
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [showAnswers, setShowAnswers] = useState(false);

  useEffect(() => {
    api<ProfileData>("/profile")
      .then(setData)
      .catch(() => setMessage("Can't load your profile."));
    api<Answers>("/answers")
      .then(setAnswers)
      .catch(() => {});
  }, []);

  const flash = (text: string) => {
    setMessage(text);
    setTimeout(() => setMessage(""), 3000);
  };

  if (!data) return <div className="muted">{message || "Loading…"}</div>;

  const set = (section: string, key: string, value: Value) =>
    setData({
      ...data,
      sections: { ...data.sections, [section]: { ...data.sections[section], [key]: value } }
    });

  const save = async () => {
    try {
      setData(await api<ProfileData>("/profile", { method: "PUT", body: JSON.stringify(data.sections) }));
      flash("Saved. New applications use it right away.");
    } catch {
      flash("Could not save.");
    }
  };

  const uploadResume = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    try {
      setData(
        await api<ProfileData>("/profile/resume", {
          method: "POST",
          body: JSON.stringify({ name: file.name, base64: btoa(binary) })
        })
      );
      flash("New resume saved.");
    } catch {
      flash("Please choose a PDF under 8 MB.");
    }
  };

  const forget = async (question: string) => {
    if (!confirm(`Forget this answer?\n\n${question}`)) return;
    setAnswers(await api<Answers>("/answers/forget", { method: "POST", body: JSON.stringify({ question }) }));
  };

  const shown =
    answers?.reusable.filter(a => `${a.question} ${a.answer}`.toLowerCase().includes(search.toLowerCase())) ??
    [];

  return (
    <div className="settings">
      <section className="card">
        <h2>Resume</h2>
        <p>
          {data.resume ? (
            <>
              Now using: <b>{data.resume}</b>
            </>
          ) : (
            "No resume yet."
          )}
        </p>
        <label className="upload">
          Choose a new PDF{" "}
          <input type="file" accept="application/pdf" onChange={e => uploadResume(e.target.files?.[0])} />
        </label>
      </section>

      {SECTIONS.map(([section, title, labels]) => (
        <section className="card" key={section}>
          <h2>{title}</h2>
          <div className="grid2">
            {Object.entries(labels).map(([key, label]) => {
              const value = data.sections[section]?.[key];
              return typeof value === "boolean" ? (
                <label key={key} className="toggle">
                  <input
                    type="checkbox"
                    checked={value}
                    onChange={e => set(section, key, e.target.checked)}
                  />{" "}
                  {label}
                </label>
              ) : (
                <label key={key}>
                  {label}
                  <input value={value ?? ""} onChange={e => set(section, key, e.target.value)} />
                </label>
              );
            })}
          </div>
        </section>
      ))}

      <div className="row sticky-save">
        <button className="primary" onClick={save}>
          Save profile
        </button>
        <span>{message}</span>
      </div>

      <section className="card">
        <h2>Answers I learned from you</h2>
        <button onClick={() => setShowAnswers(v => !v)} aria-expanded={showAnswers}>
          {showAnswers
            ? "Hide answers"
            : `Show answers I learned${answers ? ` (${answers.reusable.length})` : ""}`}
        </button>
        {showAnswers && (
          <>
            <p className="muted small">
              When you fix an answer during review, I remember it for similar questions. Remove one if it's
              wrong.
            </p>
            <input
              className="search"
              placeholder="Search answers"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <table>
              <tbody>
                {shown.slice(0, 200).map(a => (
                  <tr key={a.question}>
                    <td>{a.question}</td>
                    <td>
                      <b>{a.answer}</b>
                    </td>
                    <td className="buttons">
                      <button className="small-button" onClick={() => forget(a.question)}>
                        Forget
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <p className="muted">No learned answers{search ? " match" : " yet"}.</p>}
          </>
        )}
      </section>
    </div>
  );
}
