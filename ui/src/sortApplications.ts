// The order of the Applications table: click a column, click it again to
// reverse. No imports, so the tests can use it.

export type SortKey = "company" | "title" | "platform" | "status" | "reply" | "updated";
export type Sort = { key: SortKey; reverse: boolean };
type Row = { company: string; title: string; platform: string; status: string; outcome: string | null; updatedAt: string };

// First click: names A to Z, what needs the user first, best reply
// first, newest first
const STATUS_ORDER = ["manual_review", "failed", "ready_for_review", "approved", "processing", "queued", "submitted", "job_closed"];
const REPLY_ORDER = ["offer", "interview", "next_step", "assessment", "rejected"];
const place = (list: string[], value: string | null) => {
  const i = list.indexOf(value ?? "");
  return i < 0 ? list.length : i;
};

const compare: Record<SortKey, (a: Row, b: Row) => number> = {
  company: (a, b) => a.company.localeCompare(b.company),
  title: (a, b) => a.title.localeCompare(b.title),
  platform: (a, b) => a.platform.localeCompare(b.platform),
  status: (a, b) => place(STATUS_ORDER, a.status) - place(STATUS_ORDER, b.status),
  reply: (a, b) => place(REPLY_ORDER, a.outcome) - place(REPLY_ORDER, b.outcome),
  updated: (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
};

export function sortApplications<T extends Row>(rows: T[], sort: Sort): T[] {
  const sign = sort.reverse ? -1 : 1;
  // Equal ones: newest first, whichever way the column goes
  return [...rows].sort((a, b) => sign * compare[sort.key](a, b) || compare.updated(a, b));
}

export const nextSort = (now: Sort, key: SortKey): Sort =>
  now.key === key ? { key, reverse: !now.reverse } : { key, reverse: false };
