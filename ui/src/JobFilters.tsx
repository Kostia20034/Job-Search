import { useEffect, useState } from "react";
import { api } from "./api";

// The filter bar on top of Today, like a job site's: date posted, job
// type, place (or remote) and a keyword. Saved in the app at once
// (backend: src/filters/jobFilters.ts); U.S. only and hiding clearance /
// citizenship jobs stay on without a switch.

type Filters = { types: string[]; days: number; place: string; remote: boolean; keyword: string };
type View = { filters: Filters; matching: number };

const DAYS: [number, string][] = [[1, "Past 24 hours"], [3, "Past 3 days"], [7, "Past week"], [30, "Past month"], [0, "Any time"]];
const TYPES: [string, string][] = [["internships", "Internships"], ["newGrad", "New grad"]];

export function FilterBar({ onChange }: { onChange: () => void }) {
  const [filters, setFilters] = useState<Filters | null>(null);
  const [text, setText] = useState({ place: "", keyword: "" });
  const [problem, setProblem] = useState("");

  const show = (v: View) => { setFilters(v.filters); setText({ place: v.filters.place, keyword: v.filters.keyword }); };
  useEffect(() => { api<View>("/job-filters").then(show).catch(() => setProblem("Can't load the filters.")); }, []);
  if (!filters) return problem ? <p className="muted small">{problem}</p> : null;

  const save = async (patch: Partial<Filters>) => {
    const next = { ...filters, ...text, ...patch };
    setFilters(next);
    const v = await api<View>("/job-filters", { method: "PUT", body: JSON.stringify(next) }).catch(() => null);
    if (!v) { setProblem("Couldn't save the filters. Is the app running?"); return; }
    setProblem("");
    show(v);
    onChange();
  };
  // Neither type ticked would show nothing: the other one stays on
  const toggleType = (type: string) => {
    const types = filters.types.includes(type) ? filters.types.filter(t => t !== type) : [...filters.types, type];
    if (types.length) void save({ types });
  };
  // Typed text is saved on Enter or when leaving the box
  const typed = (key: "place" | "keyword") => ({
    value: text[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setText({ ...text, [key]: e.target.value }),
    onBlur: () => { if (text[key] !== filters[key]) void save({}); },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }
  });

  return (
    <section className="filter-bar" aria-label="Filters">
      <input type="search" placeholder="Search job titles (empty: software jobs)" aria-label="Keyword" {...typed("keyword")} />
      <input type="search" placeholder="City or state" aria-label="Location" {...typed("place")} />
      <label className="toggle"><input type="checkbox" checked={filters.remote} onChange={e => void save({ remote: e.target.checked })} /> Remote</label>
      <select aria-label="Date posted" value={filters.days} onChange={e => void save({ days: Number(e.target.value) })}>
        {DAYS.map(([d, label]) => <option key={d} value={d}>{label}</option>)}
      </select>
      <div className="chips">
        {TYPES.map(([t, label]) => (
          <button key={t} className={filters.types.includes(t) ? "chip active" : "chip"} onClick={() => toggleType(t)}>{label}</button>
        ))}
      </div>
      {problem && <span className="warn small">{problem}</span>}
    </section>
  );
}
