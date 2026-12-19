import { useEffect, useState } from "react";
import { api } from "./api";

type Filters = {
  types: string[]; fields: string[]; titleWords: string[]; excludeWords: string[];
  places: string[]; needSponsorship: boolean; degree: string | null; usOnly: boolean; hideClearance: boolean;
};
type View = { filters: Filters; matching: number; fields: Record<string, number> };

const TYPES: [string, string][] = [["internships", "Internships"], ["newGrad", "New grad jobs"]];
const FIELDS = ["Software", "AI/ML/Data", "Hardware", "Product", "Quant", "Other"];
const words = (text: string) => text.split(",").map(w => w.trim()).filter(Boolean);

// Settings: which jobs the app shows and applies to
export function JobFiltersCard() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Filters | null>(null);
  const [text, setText] = useState({ titleWords: "", excludeWords: "", places: "" });
  const [saved, setSaved] = useState("");

  const show = (v: View) => {
    setView(v);
    setDraft(v.filters);
    setText({ titleWords: v.filters.titleWords.join(", "), excludeWords: v.filters.excludeWords.join(", "), places: v.filters.places.join(", ") });
  };
  useEffect(() => { api<View>("/job-filters").then(show).catch(() => {}); }, []);
  if (!view || !draft) return null;

  const toggle = (key: "types" | "fields", value: string) =>
    setDraft({ ...draft, [key]: draft[key].includes(value) ? draft[key].filter(v => v !== value) : [...draft[key], value] });
  const save = async () => {
    const next = { ...draft, titleWords: words(text.titleWords), excludeWords: words(text.excludeWords), places: words(text.places) };
    const v = await api<View>("/job-filters", { method: "PUT", body: JSON.stringify(next) }).catch(() => null);
    if (!v) { setSaved("Couldn't save."); return; }
    show(v);
    setSaved(`Saved: ${v.matching} open jobs match.`);
  };

  return (
    <section className="card">
      <h2>Which jobs I look for</h2>
      <p className="muted">Only jobs that pass these filters are shown on Today and picked by the morning routine. Nothing is deleted: change them any time. <b>{view.matching}</b> open jobs match now.</p>

      <div className="filter-group">
        <span className="small muted">Job type</span>
        {TYPES.map(([v, label]) => (
          <label key={v} className="toggle"><input type="checkbox" checked={draft.types.includes(v)} onChange={() => toggle("types", v)} /> {label}</label>
        ))}
      </div>

      <div className="filter-group">
        <span className="small muted">Fields</span>
        {FIELDS.map(f => (
          <label key={f} className="toggle"><input type="checkbox" checked={draft.fields.includes(f)} onChange={() => toggle("fields", f)} /> {f} <span className="muted small">({view.fields[f] ?? 0} open)</span></label>
        ))}
      </div>

      <label>Title must have one of these words (comma separated; empty = any title in the fields above)
        <textarea rows={3} value={text.titleWords} onChange={e => setText({ ...text, titleWords: e.target.value })} placeholder="software engineer, backend, frontend, data engineer" />
      </label>
      <label>Skip titles with these words
        <input value={text.excludeWords} onChange={e => setText({ ...text, excludeWords: e.target.value })} placeholder="senior, staff, manager, phd" />
      </label>
      <label>Only these places (comma separated; empty = anywhere)
        <input value={text.places} onChange={e => setText({ ...text, places: e.target.value })} placeholder="Chicago, IL, Remote, New York" />
      </label>
      <label>My highest degree (hides jobs that ask only for a higher one)
        <select value={draft.degree ?? ""} onChange={e => setDraft({ ...draft, degree: e.target.value || null })}>
          <option value="">Don't filter by degree</option>
          <option>Bachelor's</option><option>Master's</option><option>PhD</option>
        </select>
      </label>
      <label className="toggle"><input type="checkbox" checked={draft.needSponsorship} onChange={e => setDraft({ ...draft, needSponsorship: e.target.checked })} /> I need visa sponsorship (hide jobs that say they don't sponsor)</label>
      <label className="toggle"><input type="checkbox" checked={draft.usOnly} onChange={e => setDraft({ ...draft, usOnly: e.target.checked })} /> Only jobs in the U.S.</label>
      <label className="toggle"><input type="checkbox" checked={draft.hideClearance} onChange={e => setDraft({ ...draft, hideClearance: e.target.checked })} /> Hide jobs that need a security clearance or U.S. citizenship</label>
      <p className="muted small">With the second one off, I also stop warning you about this on job pages. I still never answer clearance or citizenship questions for you.</p>

      <div className="row">
        <button className="primary" onClick={save}>Save filters</button>
        {saved && <span className="muted small">{saved}</span>}
      </div>
    </section>
  );
}
