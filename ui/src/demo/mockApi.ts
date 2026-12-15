import sample from "./data.json";

// The demo website's stand-in for the app: every API call is answered
// here, in the browser, from sample data (a made-up student, Alex
// Rivera, and real public job postings). Changes last until the page
// is reloaded; nothing is sent anywhere.

type Any = any;
const data: Any = structuredClone(sample);
let paused = false;
const NOT_IN_DEMO = { ok: false, message: "That's for the full version. In the demo nothing runs or is saved." };

export const DEMO_DOWNLOAD = "https://github.com/Kostia20034/Job-Search#readme";

function jobOf(id: number) {
  return data.today.jobs.find((j: Any) => j.id === id) ?? data.today.later.find((j: Any) => j.id === id);
}

function removeJob(id: number) {
  data.today.jobs = data.today.jobs.filter((j: Any) => j.id !== id);
  data.today.later = data.today.later.filter((j: Any) => j.id !== id);
}

// An Apply in the demo: a new row on Applications
function addApplication(job: Any) {
  const id = 200 + data.applications.length;
  const byApp = job.platform === "greenhouse" || job.platform === "lever";
  data.applications.unshift({
    id, company: job.company, title: job.title, url: job.url, platform: job.platform,
    status: byApp ? "ready_for_review" : "manual_review", outcome: null, filled: 11, required: 12,
    updatedAt: new Date().toISOString(), submittedAt: null, problem: byApp ? null : "Press Submit on the company's page",
    coverLetter: false, actions: byApp ? ["review", "submit"] : ["sent"]
  });
  data.sentDetails[id] = { ...data.sentDetails[101], company: job.company, title: job.title, status: "manual_review", sentAt: null, approval: null, coverLetter: false, byExtension: !byApp };
  data.today.counts.need_you++;
  return id;
}

export async function mockApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const body = options.body ? JSON.parse(String(options.body)) : {};
  const route = `${method} ${path.split("?")[0]}`;
  const id = Number(path.match(/\/(\d+)/)?.[1]);
  // A short wait, like a real app
  await new Promise(r => setTimeout(r, 120));
  return answer(route, id, body) as T;
}

function answer(route: string, id: number, body: Any): unknown {
  switch (route) {
    case "GET /profile": return data.profile;
    case "GET /today": return { ...data.today, paused };
    case "GET /settings": return data.settings;
    case "PUT /settings": {
      if (body.setMode) {
        data.settings.mode = body.setMode;
        data.settings.dailyRun.pick = body.setMode === "manual" ? "you" : "app";
        data.settings.autoSubmit.greenhouse = body.setMode === "autopilot";
        if (body.setMode === "manual") data.settings.autoSubmit.workday = false;
      } else {
        data.settings.dailyRun = { ...data.settings.dailyRun, ...body.dailyRun };
        data.settings.autoSubmit = { ...data.settings.autoSubmit, ...body.autoSubmit };
      }
      data.today.mode = data.settings.mode;
      return data.settings;
    }
    case "GET /applications": return data.applications;
    case "GET /stats": return data.stats;
    case "GET /learning": case "POST /learning/forget": {
      if (body.key) data.learning.learned = data.learning.learned.filter((l: Any) => l.key !== body.key);
      return data.learning;
    }
    case "GET /answers": return data.answers;
    case "GET /job-filters": case "PUT /job-filters": {
      if (route.startsWith("PUT")) data.jobFilters.filters = { ...data.jobFilters.filters, ...body };
      return data.jobFilters;
    }
    case "GET /jobs/hidden": return { jobs: [] };
    case "GET /pause": case "POST /pause": {
      if (route.startsWith("POST")) paused = Boolean(body.on);
      return { paused };
    }
    case "GET /notifications": return { notifications: [] };
    case "GET /codes": return { codes: [] };
    case "GET /gmail": return { connected: false, available: false };
    case "GET /keys": return data.profile.keys;
    case "GET /update": return { running: false, step: "", message: "", current: "demo", latest: "demo", available: false, clone: false };
    case "GET /account": return { account: "me" };
    case "GET /phone": return { enabled: false };
    case "POST /applications/manual": return { results: [], more: false };
  }

  if (route === `GET /jobs/${id}`) return data.jobDetails[id] ?? { ...jobOf(id), description: "", locations: [], pay: null, postedAt: null, haveSkills: [], missingSkills: [] };
  if (route === `POST /jobs/${id}/apply`) {
    const job = jobOf(id);
    removeJob(id);
    return job ? { queued: true, applicationId: addApplication(job) } : { queued: false, applicationId: null };
  }
  if (route === `POST /jobs/${id}/later`) {
    const job = jobOf(id);
    if (job) { removeJob(id); data.today.later.unshift({ ...job, savedAt: new Date().toISOString() }); }
    return { ok: true };
  }
  if (route === `POST /jobs/${id}/skip`) { removeJob(id); return { ok: true }; }
  if (route === `POST /jobs/${id}/restore`) return { ok: true };
  if (route === `GET /applications/${id}/details`) return data.sentDetails[id] ?? null;
  if (route === `GET /applications/${id}/cover-letter`) return { id, ...data.coverLetter };
  if (route === `POST /applications/${id}/reply`) {
    const a = data.applications.find((x: Any) => x.id === id);
    if (a) a.outcome = body.outcome;
    return { ok: true };
  }
  if (/^POST \/applications\/\d+\/(submit|review|retry|sent|not-sent)$/.test(route)) {
    const a = data.applications.find((x: Any) => x.id === id);
    if (a && /submit|sent$/.test(route) && !route.endsWith("not-sent")) {
      Object.assign(a, { status: "submitted", submittedAt: new Date().toISOString(), actions: [], problem: null, outcome: "applied" });
      data.today.counts.need_you = Math.max(0, data.today.counts.need_you - 1);
      return { ok: true, message: "In the full version this sends it. In the demo it's only marked as sent." };
    }
    return NOT_IN_DEMO;
  }
  return NOT_IN_DEMO;
}
