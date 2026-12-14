import { useEffect, useState } from "react";
import { api } from "./api";

type StatsData = {
  elsewhere?: number;
  days: { day: string; submitted: number }[];
  outcomes: { outcome: string; count: number }[];
  platforms: { platform: string; submitted: number; answered: number; positive: number }[];
  timing: { median_days: number | null; answered: number };
  fill?: { platform: string; week: string; percent: number; applications: number }[];
  skills?: { postings: number; groups: { group: string; skills: { skill: string; jobs: number; percent: number }[] }[] };
};

// What companies ask for: share of recent postings naming each skill.
// One series, ranked: horizontal bars with the share at the end;
// hover gives the count.
type SkillRow = { skill: string; jobs: number; percent: number };
function SkillBars({ rows, postings }: { rows: SkillRow[]; postings: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 640, label = 130, right = 44, row = 26, bar = 16;
  const height = rows.length * row;
  const max = Math.max(1, ...rows.map(r => r.percent));
  const w = (p: number) => ((width - label - right) * p) / max;
  return (
    <div className="chart skills-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Skills companies ask for, share of postings">
        {rows.map((r, i) => {
          const y = i * row + (row - bar) / 2;
          const len = Math.max(w(r.percent), 4);
          return (
            <g key={r.skill} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={0} y={i * row} width={width} height={row} fill="transparent" />
              <text x={label - 10} y={y + bar / 2 + 4} className="axis-strong" textAnchor="end">{r.skill}</text>
              <path className={hover === i ? "bar active" : "bar"}
                d={`M${label},${y} h${len - 4} q4,0 4,4 v${bar - 8} q0,4 -4,4 h${-(len - 4)} z`} />
              <text x={label + len + 6} y={y + bar / 2 + 4} className="axis">{r.percent}%</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && rows[hover] && (
        <div className="tooltip" style={{ left: `${((label + w(rows[hover].percent) / 2) / width) * 100}%`, top: `${(hover * row / height) * 100}%` }}>
          {rows[hover].skill}: <b>{rows[hover].jobs}</b> of {postings} postings
        </div>
      )}
    </div>
  );
}

const PLATFORM_NAME: Record<string, string> = { greenhouse: "Greenhouse", lever: "Lever", workday: "Workday", ashby: "Ashby", site: "Company sites" };

// Fill score: how much of each form I filled by myself, per platform and week
function FillScore({ rows }: { rows: NonNullable<StatsData["fill"]> }) {
  const weeks = [...new Set(rows.map(r => r.week))].sort().slice(-6);
  const platforms = [...new Set(rows.map(r => r.platform))];
  return (
    <section className="card">
      <h2>How much I filled by myself</h2>
      <p className="muted small">Share of each form's fields filled before you touched it, by week. Higher is better; a fix should raise it.</p>
      <div className="fill-grid" style={{ gridTemplateColumns: `140px repeat(${weeks.length}, 1fr)` }}>
        <span />
        {weeks.map(w => <span key={w} className="muted small">{new Date(w + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>)}
        {platforms.map(p => [
          <b key={p}>{PLATFORM_NAME[p] ?? p}</b>,
          ...weeks.map(w => {
            const r = rows.find(x => x.platform === p && x.week === w);
            return <span key={p + w} title={r ? `${r.applications} application(s)` : ""}>{r ? `${r.percent}%` : "–"}</span>;
          })
        ])}
      </div>
    </section>
  );
}

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "–");

const shortDay = (d: string) => new Date(d + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });

// Applications sent per day: one series, so one hue and no legend; a
// crosshair with the exact number on hover, and the table under it
function DailyLine({ days }: { days: StatsData["days"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 640, height = 200, left = 28, right = 8, bottom = 24, top = 12;
  const max = Math.max(1, ...days.map(d => d.submitted));
  const step = (width - left - right) / Math.max(days.length - 1, 1);
  const x = (i: number) => left + i * step;
  const y = (v: number) => top + (height - top - bottom) * (1 - v / max);
  const ticks = [...new Set([0, Math.ceil(max / 2), max])];
  const line = days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.submitted).toFixed(1)}`).join(" ");
  const area = `${line} L${x(days.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  // About six date labels, always the last day
  const every = Math.max(1, Math.ceil(days.length / 6));
  const labelled = days.map((_, i) => i).filter(i => (days.length - 1 - i) % every === 0);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * width;
    setHover(Math.min(days.length - 1, Math.max(0, Math.round((px - left) / step))));
  };
  const h = hover !== null ? days[hover] : null;

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Applications sent per day"
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={left - 6} y={y(t) + 4} className="axis" textAnchor="end">{t}</text>
          </g>
        ))}
        {labelled.map(i => (
          <text key={i} x={x(i)} y={height - 6} className="axis" textAnchor={i === days.length - 1 ? "end" : "middle"}>{shortDay(days[i]!.day)}</text>
        ))}
        <path d={area} className="area" />
        <path d={line} className="line" />
        {h && hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={top} y2={height - bottom} className="crosshair" />
            <circle cx={x(hover)} cy={y(h.submitted)} r={4.5} className="dot" />
          </g>
        )}
      </svg>
      {h && hover !== null && (
        <div className="tooltip" style={{ left: `${(x(hover) / width) * 100}%` }}>
          {new Date(h.day + "T00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: <b>{h.submitted}</b> sent
        </div>
      )}
    </div>
  );
}

// On the phone the technologies chart is left out (PC only)
export default function Stats({ phone = false }: { phone?: boolean }) {
  const [data, setData] = useState<StatsData | null>(null);
  const [showTable, setShowTable] = useState(false);

  useEffect(() => { api<StatsData>("/stats").then(setData).catch(() => {}); }, []);
  if (!data) return <div className="muted">Loading…</div>;

  const count = (o: string) => data.outcomes.find(x => x.outcome === o)?.count ?? 0;
  const total = data.outcomes.reduce((n, o) => n + o.count, 0);
  const answered = total - count("applied");

  return (
    <div className="today">
      <section className="cards">
        <div className="stat"><div className="big">{total}</div><div>applications sent</div></div>
        <div className="stat"><div className="big">{pct(answered, total)}</div><div>got an answer</div></div>
        <div className="stat"><div className="big">{count("next_step") + count("interview") + count("assessment") + count("offer") + (data.elsewhere ?? 0)}</div><div>next steps, interviews and tests{data.elsewhere ? ` (${data.elsewhere} for jobs applied elsewhere)` : ""}</div></div>
        <div className="stat"><div className="big">{count("rejected")}</div><div>said no</div></div>
        <div className="stat"><div className="big">{data.timing.median_days ?? "–"}</div><div>days until an answer (typical)</div></div>
      </section>

      {!phone && data.skills && data.skills.groups.length > 0 && (
        <section className="card">
          <h2>Technologies companies ask for</h2>
          <p className="muted small">Frameworks, databases, cloud and tools named in {data.skills.postings} job postings from the last 90 days (programming languages left out). Counted from the postings only, so it's the same for everyone.</p>
          {data.skills.groups.map(g => (
            <div key={g.group} className="tech-group">
              <h3>{g.group}</h3>
              <SkillBars rows={g.skills} postings={data.skills!.postings} />
            </div>
          ))}
        </section>
      )}

      {data.fill && data.fill.length > 0 && <FillScore rows={data.fill} />}

      <section className="card">
        <h2>Applications sent per day</h2>
        {data.days.length ? <DailyLine days={data.days} /> : <p className="muted">Nothing sent yet.</p>}
        <button className="chip" onClick={() => setShowTable(v => !v)}>{showTable ? "Hide numbers" : "Show numbers"}</button>
        {showTable && (
          <table>
            <thead><tr><th>Day</th><th>Sent</th></tr></thead>
            <tbody>{[...data.days].reverse().filter(d => d.submitted).map(d => <tr key={d.day}><td>{shortDay(d.day)}</td><td>{d.submitted}</td></tr>)}</tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2>Answers by platform</h2>
        <table>
          <thead><tr><th>Platform</th><th>Sent</th><th>Got an answer</th><th>Interviews / tests / offers</th></tr></thead>
          <tbody>
            {data.platforms.map(p => (
              <tr key={p.platform}>
                <td style={{ textTransform: "capitalize" }}>{p.platform}</td>
                <td>{p.submitted}</td>
                <td>{p.answered} <span className="muted">({pct(p.answered, p.submitted)})</span></td>
                <td>{p.positive}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Answers come from your Gmail. Companies that never wrote back count as no answer yet.</p>
      </section>
    </div>
  );
}
