/*
 * Sorting the applications
 *
 * In plain words: puts the table in order when the user clicks a column, for example by company or
 * by date.
 */

// The order of the Applications table: click a column, click it again to
// reverse. No imports, so the tests can use it.

export type SortKey = "company" | "title" | "platform" | "status" | "reply" | "updated";
// The chosen column and direction
export type Sort = { key: SortKey; reverse: boolean };
// What is needed to sort a row
type Row = {
  company: string;
  title: string;
  platform: string;
  status: string;
  outcome: string | null;
  updatedAt: string;
  submittedAt?: string | null;
};

// The day it was sent, else its last change
const dateOf = (r: Row) => new Date(r.submittedAt || r.updatedAt);

// First click: names A to Z, what needs the user first, best reply
// first, newest first
const STATUS_ORDER = [
  "manual_review",
  "failed",
  "ready_for_review",
  "approved",
  "processing",
  "queued",
  "submitted",
  "job_closed"
];
// Best news first
const REPLY_ORDER = ["offer", "interview", "next_step", "assessment", "rejected"];
// The position in a list; unknown values go last
const place = (list: string[], value: string | null) => {
  const i = list.indexOf(value ?? "");
  return i < 0 ? list.length : i;
};

// How two applications are compared, for each column
const compare: Record<SortKey, (a: Row, b: Row) => number> = {
  company: (a, b) => a.company.localeCompare(b.company),
  title: (a, b) => a.title.localeCompare(b.title),
  platform: (a, b) => a.platform.localeCompare(b.platform),
  status: (a, b) => place(STATUS_ORDER, a.status) - place(STATUS_ORDER, b.status),
  reply: (a, b) => place(REPLY_ORDER, a.outcome) - place(REPLY_ORDER, b.outcome),
  updated: (a, b) => dateOf(b).getTime() - dateOf(a).getTime()
};

// The rows in the chosen order
export function sortApplications<T extends Row>(rows: T[], sort: Sort): T[] {
  const sign = sort.reverse ? -1 : 1;
  // Equal ones: newest first, whichever way the column goes
  return [...rows].sort((a, b) => sign * compare[sort.key](a, b) || compare.updated(a, b));
}

// Clicking the same column again turns the order around
export const nextSort = (now: Sort, key: SortKey): Sort =>
  now.key === key ? { key, reverse: !now.reverse } : { key, reverse: false };

// Rows already sorted by date, cut into one section per day (the
// computer's own days): "Today", "Yesterday", else "Mon, Dec 15"
export function byDay<T extends Row>(rows: T[], now: Date): { day: string; rows: T[] }[] {
  const dayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = dayOf(now);
  const name = (d: Date) => {
    const ago = Math.round((today - dayOf(d)) / 86_400_000);
    return ago === 0
      ? "Today"
      : ago === 1
        ? "Yesterday"
        : d.toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
            ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {})
          });
  };
  const groups: { day: string; rows: T[] }[] = [];
  for (const row of rows) {
    const day = name(dateOf(row));
    if (groups.at(-1)?.day === day) groups.at(-1)!.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups;
}
