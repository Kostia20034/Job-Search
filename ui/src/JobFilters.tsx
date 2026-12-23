/*
 * The search bar
 *
 * In plain words: the fields above the jobs on the Today screen: title, place, remote, date and
 * type of job.
 */

import { useEffect, useState } from "react";
import { api } from "./api";

// The filter bar on top of Today, like a job site's: date posted, job
// type, place (or remote) and a keyword. Saved in the app at once
// (backend: src/filters/jobFilters.ts); U.S. only and hiding clearance /
// citizenship jobs stay on without a switch.

// What the user is searching for
export type Filters = { types: string[]; days: number; place: string; remote: boolean; keyword: string };
type View = { filters: Filters };
// Where the last search is: running, answered, or why it failed
export type SearchState = "searching" | "done" | { failed: string };

// The search after pressing clear
const NO_FILTERS: Filters = {
  types: ["internships", "newGrad"],
  days: 7,
  place: "",
  remote: false,
  keyword: ""
};

// The choices for "Date posted"
const DAYS: [number, string][] = [
  [1, "Past 24 hours"],
  [3, "Past 3 days"],
  [7, "Past week"],
  [30, "Past month"],
  [0, "Any time"]
];
// The choices for the type of job
const TYPES: [string, string][] = [
  ["internships", "Internships"],
  ["newGrad", "New grad"]
];

// onSearch saves the filters and loads the jobs (Today.tsx); found: the jobs
// on the cards now; none: the search itself found nothing
export function FilterBar({
  onSearch,
  state,
  found,
  none
}: {
  onSearch: (filters: Filters) => void;
  state: SearchState;
  found: number;
  none: boolean;
}) {
  const [filters, setFilters] = useState<Filters | null>(null);
  const [text, setText] = useState({ place: "", keyword: "" });
  const [problem, setProblem] = useState("");

  const show = (v: View) => {
    setFilters(v.filters);
    setText({ place: v.filters.place, keyword: v.filters.keyword });
  };
  useEffect(() => {
    api<View>("/job-filters")
      .then(show)
      .catch(() => setProblem("Can't load the filters."));
  }, []);
  if (!filters) return problem ? <p className="muted small">{problem}</p> : null;

  const save = (patch: Partial<Filters>) => {
    const next = { ...filters, ...text, ...patch };
    show({ filters: next });
    onSearch(next);
  };
  // One job type, or both
  const both = filters.types.length > 1;
  // Typed text is used on Search or Enter
  const typed = (key: "place" | "keyword") => ({
    value: text[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setText({ ...text, [key]: e.target.value }),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") save({});
    }
  });

  return (
    <section className="filter-bar" aria-label="Filters">
      <input
        type="search"
        placeholder="Search job titles (empty: software jobs)"
        aria-label="Keyword"
        {...typed("keyword")}
      />
      <input type="search" placeholder="City or state" aria-label="Location" {...typed("place")} />
      <label className="toggle">
        <input type="checkbox" checked={filters.remote} onChange={e => save({ remote: e.target.checked })} />{" "}
        Remote
      </label>
      <select
        aria-label="Date posted"
        value={filters.days}
        onChange={e => save({ days: Number(e.target.value) })}
      >
        {DAYS.map(([d, label]) => (
          <option key={d} value={d}>
            {label}
          </option>
        ))}
      </select>
      <div className="chips segmented" role="radiogroup" aria-label="Job type">
        {TYPES.map(([t, label]) => (
          <button
            key={t}
            role="radio"
            aria-checked={!both && filters.types.includes(t)}
            disabled={both}
            className={!both && filters.types.includes(t) ? "chip active" : "chip"}
            onClick={() => save({ types: [t] })}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="toggle">
        <input
          type="checkbox"
          checked={both}
          onChange={e => save({ types: e.target.checked ? TYPES.map(([t]) => t) : [TYPES[0][0]] })}
        />{" "}
        Both
      </label>
      <button className="primary" onClick={() => save({})}>
        Search
      </button>
      {typeof state === "object" ? (
        <p className="filter-status warn small" role="alert">
          The search didn't work: {state.failed} Press Search to try again.
        </p>
      ) : (
        <p className="filter-status muted small" role="status">
          {state === "searching" ? (
            "Searching…"
          ) : none ? (
            <>
              No jobs match these filters. Try an earlier date, another place or fewer words.{" "}
              <button className="ghost small-button" onClick={() => save(NO_FILTERS)}>
                Clear filters
              </button>
            </>
          ) : found === 0 ? (
            "You went through every job that matches."
          ) : found >= 60 ? (
            `The newest ${found} jobs that match. Search to narrow them down.`
          ) : (
            `${found} ${found === 1 ? "job matches" : "jobs match"} your filters.`
          )}
        </p>
      )}
    </section>
  );
}
