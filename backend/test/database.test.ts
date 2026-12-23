/*
 * Automatic checks: the database
 *
 * In plain words: makes sure that jobs and applications are saved correctly, using a separate test
 * database.
 */

// The database rules, in a real PostgreSQL: the tables from sql/, the
// permanent history of sent applications, job claiming by parallel
// workers, and which jobs may be picked (duplicates, filters, clearance).
//
// Runs only with TEST_DATABASE_URL pointing at a database whose name ends
// in "_test" (CI sets one up). It wipes that database first, so it refuses
// any other name and never touches the app's own database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "set TEST_DATABASE_URL (a *_test database) to run";
if (url && !/_test$/.test(new URL(url).pathname))
  throw new Error("TEST_DATABASE_URL must name a database ending in _test");

let client: pg.Client;
let eligible: string;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  // Exactly what npm run setup runs, on an empty database (a new install)
  const { sqlFiles } = await import("../src/database/sqlFiles.js");
  for (const file of await sqlFiles()) await client.query(await readFile(path.join("sql", file), "utf8"));
  eligible = (await import("../src/filters/eligibility.js")).ELIGIBLE_JOB_SQL;
});

after(async () => {
  if (!url) return;
  await client.end();
  await (await import("../src/database/connection.js")).pool.end();
});

let seq = 0;
// Adds an example job
async function addJob(
  company: string,
  title: string,
  locations: string[],
  extra: { description?: string; category?: string; feed?: string } = {}
) {
  seq++;
  const { rows } = await client.query(
    `INSERT INTO jobs (source_feed, external_id, company_name, title, category, locations, application_url, active, is_visible, description)
     VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, TRUE, $8) RETURNING id`,
    [
      extra.feed ?? "internships",
      `ext-${seq}`,
      company,
      title,
      extra.category ?? "Software Engineering",
      locations,
      `https://boards.greenhouse.io/${company.toLowerCase()}/jobs/${seq}`,
      extra.description ?? null
    ]
  );
  return String(rows[0].id);
}

// Adds an example application
async function addApplication(jobId: string, company: string, title: string, status = "queued") {
  const { rows } = await client.query(
    `INSERT INTO applications (job_id, company_name, title, application_url, status, form_data)
     VALUES ($1, $2, $3, $4, $5, '{"approval":{"via":"button"}}') RETURNING id, application_url`,
    [jobId, company, title, `https://boards.greenhouse.io/${company.toLowerCase()}/jobs/app-${jobId}`, status]
  );
  return rows[0] as { id: number; application_url: string };
}

// Settings are read over profile.json in the working folder: the example
// one, not the owner's own. Returns the way back.
async function useExampleProfile() {
  const home = process.cwd();
  const folder = await mkdtemp(path.join(tmpdir(), "profile-"));
  await copyFile("profile.example.json", path.join(folder, "profile.json"));
  process.chdir(folder);
  return () => process.chdir(home);
}

// The jobs the app would show the user
async function eligibleIds() {
  const { rows } = await client.query(`SELECT j.id::text AS id FROM jobs j WHERE ${eligible}`);
  return new Set(rows.map(r => r.id as string));
}

test("a sent application is kept in the history, once, even after cleanup", { skip }, async () => {
  const job = await addJob("Acme", "Software Engineer Intern", ["Chicago, IL"]);
  const app = await addApplication(job, "Acme", "Software Engineer Intern");
  const count = async () =>
    Number(
      (
        await client.query("SELECT count(*) FROM submissions WHERE application_url = $1", [
          app.application_url
        ])
      ).rows[0].count
    );

  assert.equal(await count(), 0, "not sent yet");
  await client.query("UPDATE applications SET status = 'submitted' WHERE id = $1", [app.id]);
  await client.query("UPDATE applications SET status = 'submitted' WHERE id = $1", [app.id]);
  assert.equal(await count(), 1, "one history row, however often it is marked");

  const { rows } = await client.query("SELECT platform, via FROM submissions WHERE application_url = $1", [
    app.application_url
  ]);
  assert.deepEqual(rows[0], { platform: "greenhouse", via: "button" });

  await client.query("DELETE FROM applications WHERE id = $1", [app.id]);
  assert.equal(await count(), 1, "deleting the application keeps the history");
});

test(
  "a repost of a job already applied to is not picked; the same title elsewhere is",
  { skip },
  async () => {
    const first = await addJob("Globex", "Data Engineer Intern", ["Austin, TX"]);
    await addApplication(first, "Globex", "Data Engineer Intern", "submitted");
    const repost = await addJob("GLOBEX", "Data Engineer Intern", ["Austin, TX", "Remote"]);
    const otherCity = await addJob("Globex", "Data Engineer Intern", ["Boston, MA"]);
    const ids = await eligibleIds();
    assert.ok(!ids.has(first), "already applied");
    assert.ok(!ids.has(repost), "same company, title and a city in common");
    assert.ok(ids.has(otherCity), "same title in another city is a different job");
  }
);

test("Today shows jobs from the chosen dates, newest first", { skip }, async () => {
  const { todayJobs } = await import("../src/api/todayJobs.js");
  const { saveJobFilters } = await import("../src/filters/jobFilters.js");
  const back = await useExampleProfile();
  try {
    const ids: number[] = [];
    for (const days of [0, 7, 8]) {
      const id = await addJob(`Site${days}`, "Software Engineer Intern", ["Chicago, IL"]);
      await client.query(
        "UPDATE jobs SET posted_at = current_date - $2::int, application_url = $3 WHERE id = $1",
        [id, days, `https://careers.site${days}.com/jobs/${id}`]
      );
      ids.push(Number(id));
    }
    const shown = async () => {
      const list = (await todayJobs()).map(j => j.id);
      return ids.map(id => list.includes(id));
    };
    // The past week at first
    await saveJobFilters({});
    assert.deepEqual(await shown(), [true, true, false]);
    await saveJobFilters({ days: 0 });
    assert.deepEqual(await shown(), [true, true, true]);
    const order = (await todayJobs()).map(j => j.id).filter(id => ids.includes(id));
    assert.deepEqual(order, ids, "newest first");
    await saveJobFilters({ days: 1 });
    assert.deepEqual(await shown(), [true, false, false]);
  } finally {
    back();
    await client.query("DELETE FROM settings WHERE name = 'job_filters'");
  }
});

// Today lists every platform (Greenhouse and Lever too), newest first,
// whatever skills the job asks for
test("Today lists Greenhouse and Lever jobs, newest first", { skip }, async () => {
  const { todayJobs } = await import("../src/api/todayJobs.js");
  const back = await useExampleProfile();
  try {
    await writeFile("resume.txt", "Projects in Python, React and SQL.");
    const poor = await addJob("PoorFit", "Software Engineer Intern", ["Chicago, IL"], {
      description: "You will use Rust, Go and Kubernetes."
    });
    const lever = await addJob("NoSkills", "Software Engineer Intern", ["Chicago, IL"]);
    await client.query("UPDATE jobs SET posted_at = current_date, application_url = $2 WHERE id = $1", [
      lever,
      `https://jobs.lever.co/noskills/${lever}`
    ]);
    await client.query("UPDATE jobs SET posted_at = current_date - 1 WHERE id = $1", [poor]);
    const list = await todayJobs();
    const ids = list.map(j => String(j.id));
    assert.ok(ids.includes(poor), "a job asking for other skills is still shown");
    assert.ok(ids.indexOf(lever) < ids.indexOf(poor), "the newer job first");
    assert.equal(list.find(j => String(j.id) === lever)?.platform, "lever");
  } finally {
    back();
  }
});

test(
  "a Greenhouse job the user opened by themselves is filled, recorded, never sent twice",
  { skip },
  async () => {
    const { pageAnswers, pageUrl, markPageSubmitted } = await import("../src/api/pageApplications.js");
    const { greenhouseApplicationId } = await import("../src/api/greenhouseExtension.js");
    const back = await useExampleProfile();
    const row = async (id: number) =>
      (await client.query("SELECT * FROM applications WHERE id = $1", [id])).rows[0];
    const fill = (url: string, title = "") =>
      pageAnswers(pageUrl(url, { jobUrl: "https://app.joinhandshake.com/jobs/1" }), title, []);
    try {
      // Unknown to the app: company and title from Greenhouse's own title
      const form = "https://job-boards.greenhouse.io/handshakeco/jobs/900001";
      const made = await fill(form, "Job Application for Software Intern at Handshake Co");
      const created = await row(made.id);
      assert.deepEqual(
        [created.company_name, created.title, created.status],
        ["Handshake Co", "Software Intern", "manual_review"]
      );
      // The same job on the old address is the same application
      assert.equal((await fill("https://boards.greenhouse.io/handshakeco/jobs/900001")).id, made.id);
      // Greenhouse's thanks, also from the embedded form, finds it
      assert.equal(
        await greenhouseApplicationId(
          "https://job-boards.greenhouse.io/embed/job_app?for=handshakeco&token=900001"
        ),
        made.id
      );
      assert.equal((await markPageSubmitted(form)).ok, true);
      assert.equal((await fill(form)).submitted, true);

      const add = async (job: number, status: string, data: object) =>
        (
          await client.query(
            `INSERT INTO applications (job_id, company_name, title, application_url, status, form_data) VALUES ($1, 'Acme', 'Intern', $2, $3, $4) RETURNING id`,
            [`gh-${job}`, `https://boards.greenhouse.io/acme/jobs/${job}`, status, JSON.stringify(data)]
          )
        ).rows[0].id as number;
      // Lever the same way, found again by its thanks page
      const { openApplicationFor } = await import("../src/database/manualApplications.js");
      const lever = "https://jobs.lever.co/leverco/1b2c3d4e-0000-4000-8000-000000000001";
      const sent = await fill(`${lever}/apply?lever-source=Handshake`, "Lever Co - Data Intern");
      assert.deepEqual(
        [(await row(sent.id)).company_name, (await row(sent.id)).title],
        ["Lever Co", "Data Intern"]
      );
      assert.equal(await openApplicationFor(`${lever}/thanks`), Number(sent.id));

      // Waiting for the app: the user took it over
      const queued = await add(900002, "queued", {});
      await fill("https://job-boards.greenhouse.io/acme/jobs/900002");
      assert.equal((await row(queued)).status, "manual_review");
      // Prepared by the app: what it saved is not changed
      const data = { answers: [{ id: "question_1", value: "Yes" }], platform: "greenhouse" };
      const prepared = await add(900003, "ready_for_review", data);
      await fill("https://job-boards.greenhouse.io/acme/jobs/900003");
      assert.deepEqual(
        [(await row(prepared)).status, (await row(prepared)).form_data],
        ["ready_for_review", data]
      );
    } finally {
      back();
    }
  }
);

test("Form filling counts what was filled, missed and not seen", { skip }, async () => {
  const { saveFillReport, fillSummary, fillReportText } = await import("../src/database/fillReports.js");
  const f = (label: string, outcome: string, required = true) => ({ label, type: "text", required, outcome });
  const url = "https://jobs.example.com/apply/1?token=secret";
  const first = [
    f("Email", "filled"),
    f("Why us", "draft"),
    f("Age", "empty"),
    f("Country", "already"),
    f("Nickname", "empty", false),
    f("Bad", "nonsense")
  ];
  assert.equal(
    await saveFillReport(url, {
      id: "report-0001",
      fields: first,
      unseen: [{ label: "Skills", type: "listbox" }]
    }),
    true
  );
  let s = await fillSummary();
  assert.deepEqual([s.count, s.filled, s.required], [1, 2, 3]);
  assert.deepEqual(
    s.forms[0]!.missed.map(m => `${m.label}: ${m.why}`),
    ["Age: empty", "Skills: unseen"]
  );
  // Pressing Submit updates the same form; a changed answer was not right
  await saveFillReport(url, {
    id: "report-0001",
    finished: true,
    fields: [f("Email", "corrected"), f("Why us", "draft"), f("Age", "by_you")]
  });
  s = await fillSummary();
  assert.deepEqual([s.count, s.filled, s.required, s.forms[0]!.finished], [1, 1, 3, true]);
  assert.doesNotMatch(await fillReportText(), /secret/);
  // Workday: the first report of a step stays
  await saveFillReport(url, { id: "report-0002", fields: [f("City", "empty")] }, true);
  await saveFillReport(url, { id: "report-0002", fields: [f("City", "filled")] }, true);
  assert.equal((await fillSummary()).filled, 1);
  assert.equal(await saveFillReport(url, { id: "x", fields: first }), false);
});

test("an email check leaves its time and why it failed", { skip }, async () => {
  const { checkReplies, lastEmailCheck } = await import("../src/services/gmailResponses.js");
  await client.query(`INSERT INTO submissions (application_url, job_id, company_name, title, platform, submitted_at, via)
    VALUES ('https://example.com/mail', 'mail-1', 'Mailco', 'Engineer', 'other', NOW(), 'user') ON CONFLICT DO NOTHING`);
  const real = globalThis.fetch;
  // Google never gets a real request here
  let works = false;
  globalThis.fetch = (async (url: any) =>
    String(url).includes("/token")
      ? new Response('{"access_token":"t"}')
      : works
        ? new Response('{"messages":[]}')
        : new Response("{}", { status: 500 })) as typeof fetch;
  try {
    await assert.rejects(checkReplies(), /500/);
    assert.match((await lastEmailCheck())!.problem!, /500/);
    works = true;
    assert.equal((await checkReplies()).checked, 0);
    assert.equal((await lastEmailCheck())!.problem, null);
  } finally {
    globalThis.fetch = real;
    await client.query("DELETE FROM submissions WHERE job_id = 'mail-1'");
  }
});

test("jobs that need a security clearance are never picked", { skip }, async () => {
  const cleared = await addJob("Initech", "Software Engineer Intern", [], {
    description: "Applicants must hold an active Secret security clearance."
  });
  const open = await addJob("Initech", "Platform Engineer Intern", [], {
    description: "Build internal tools in Go."
  });
  const ids = await eligibleIds();
  assert.ok(!ids.has(cleared));
  assert.ok(ids.has(open));
});

test("the user decides about other countries and clearance jobs", { skip }, async () => {
  const toronto = await addJob("Umbrella", "Software Engineer Intern", ["Toronto, ON, Canada"]);
  const chicago = await addJob("Umbrella", "Software Engineer Intern II", [
    "Toronto, ON, Canada",
    "Chicago, IL"
  ]);
  const cleared = await addJob("Umbrella", "Software Engineer Intern III", ["Austin, TX"], {
    description: "Secret clearance required."
  });
  const shown = async () => {
    const ids = await eligibleIds();
    return [toronto, chicago, cleared].map(id => ids.has(id));
  };
  assert.deepEqual(await shown(), [false, true, false], "never saved: as before");
  const save = (value: object) =>
    client.query(
      `INSERT INTO settings (name, value) VALUES ('job_filters', $1) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(value)]
    );
  try {
    await save({ titleWords: [] });
    assert.deepEqual(await shown(), [false, true, false], "saved before these existed: as before");
    await save({ usOnly: false });
    assert.deepEqual(await shown(), [true, true, false]);
    await save({ hideClearance: false });
    assert.deepEqual(await shown(), [false, true, true]);
  } finally {
    await client.query("DELETE FROM settings WHERE name = 'job_filters'");
  }
});

test("Today's filter bar is applied in SQL", { skip }, async () => {
  const { cleanJobFilters } = await import("../src/filters/jobFilters.js");
  const backend = await addJob("Hooli", "Backend Engineer Intern", ["Seattle, WA"]);
  const design = await addJob("Hooli", "Product Designer Intern", ["Seattle, WA"], { category: "Product" });
  const newGrad = await addJob("Hooli", "Backend Engineer, New Grad", ["Seattle, WA"], { feed: "newGrad" });
  const farAway = await addJob("Hooli", "Backend Engineer Intern II", ["Miami, FL"]);
  const remote = await addJob("Hooli", "Software Engineer Intern", ["Remote in USA"]);
  const chicago = await addJob("Hooli", "Software Engineer Intern", ["Chicago, IL"]);
  const indiana = await addJob("Hooli", "Software Engineer Intern II", ["Indianapolis, IN"]);
  const save = (filters: object) =>
    client.query(
      `INSERT INTO settings (name, value) VALUES ('job_filters', $1)
     ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(cleanJobFilters(filters))]
    );
  try {
    // No keyword: software titles only
    await save({ types: ["internships"], place: "Seattle", remote: true });
    let ids = await eligibleIds();
    assert.ok(ids.has(backend), "matches every filter");
    assert.ok(!ids.has(design), "not a software title");
    assert.ok(!ids.has(newGrad), "new grad not wanted");
    assert.ok(!ids.has(farAway), "not in the chosen place");
    assert.ok(ids.has(remote), "remote is on");
    assert.ok(!ids.has(chicago), "another place");

    // A keyword finds any title; a state finds its cities
    await save({ keyword: "designer" });
    ids = await eligibleIds();
    assert.ok(ids.has(design) && !ids.has(backend));
    await save({ place: "Illinois" });
    ids = await eligibleIds();
    assert.ok(ids.has(chicago) && !ids.has(backend) && !ids.has(remote));
    await save({ place: "Indiana" });
    ids = await eligibleIds();
    assert.ok(ids.has(indiana) && !ids.has(chicago), "IN is Indiana");

    // A user's words are data, never SQL
    await save({ keyword: "'); DROP TABLE jobs; --", place: "c++ (.*" });
    await eligibleIds();
    assert.equal(Number((await client.query("SELECT count(*) FROM jobs")).rows[0].count) > 0, true);
  } finally {
    await client.query("DELETE FROM settings WHERE name = 'job_filters'");
  }
});

// The Search button from end to end: the filters are saved through the same
// API the page calls, then Today's cards are read back
async function searchToday(filters: object) {
  const http = await import("node:http");
  const { handleUiApi } = await import("../src/api/uiApi.js");
  const server = http.createServer((req, res) => {
    void handleUiApi(req, res, new URL(req.url!, "http://127.0.0.1"), (r, status, value) => {
      r.statusCode = status;
      r.end(JSON.stringify(value));
    });
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/ui`;
  try {
    assert.equal(
      (await fetch(`${base}/job-filters`, { method: "PUT", body: JSON.stringify(filters) })).status,
      200
    );
    return (await (await fetch(`${base}/today`)).json()) as {
      jobs: { id: number; location: string }[];
      later: { id: number }[];
    };
  } finally {
    server.close();
  }
}

test(
  "Search filters the jobs saved for later too: they don't stay on top of every search",
  { skip },
  async () => {
    const back = await useExampleProfile();
    try {
      // Saved for later two days ago: comes back on top of the cards
      const saved = Number(await addJob("LaterCo", "Backend Engineer Intern", ["Denver, CO"]));
      const fresh = Number(
        await addJob("FreshCo", "Frontend Engineer, New Grad", ["Boise, ID"], { feed: "newGrad" })
      );
      await client.query("UPDATE jobs SET posted_at = current_date - 4 WHERE id = $1", [saved]);
      await client.query("UPDATE jobs SET posted_at = current_date WHERE id = $1", [fresh]);
      await client.query(
        "INSERT INTO job_choices (job_id, choice, company_name, title, created_at) VALUES ($1, 'later', 'LaterCo', 'Backend Engineer Intern', NOW() - INTERVAL '2 days')",
        [String(saved)]
      );
      const cards = async (filters: object) => {
        const data = await searchToday(filters);
        assert.ok(
          data.later.some(j => j.id === saved),
          "always kept in the Saved for later list"
        );
        const ids = data.jobs.map(j => j.id);
        return [ids.indexOf(saved), ids.includes(fresh)];
      };
      assert.equal((await cards({ days: 7 }))[0], 0, "fits the filters: on top, as before");
      assert.deepEqual(await cards({ days: 7, keyword: "frontend" }), [-1, true], "another keyword");
      assert.deepEqual(
        await cards({ days: 7, keyword: "engineer", place: "Boise" }),
        [-1, true],
        "another city"
      );
      assert.deepEqual(
        await cards({ days: 7, keyword: "engineer", types: ["newGrad"] }),
        [-1, true],
        "another job type"
      );
      assert.deepEqual(await cards({ days: 1, keyword: "engineer" }), [-1, true], "posted too long ago");
      assert.deepEqual(
        (await searchToday({ days: 0, keyword: "zookeeper" })).jobs,
        [],
        "nothing matches: no cards at all"
      );
    } finally {
      back();
      await client.query("DELETE FROM job_choices");
      await client.query("DELETE FROM settings WHERE name = 'job_filters'");
    }
  }
);

test("a job in many cities shows the city that was searched", { skip }, async () => {
  const back = await useExampleProfile();
  try {
    const id = Number(
      await addJob("ManyCo", "Backend Engineer Intern", ["Pittsburgh, PA", "Remote in USA", "NYC"])
    );
    await client.query("UPDATE jobs SET posted_at = current_date WHERE id = $1", [id]);
    const place = async (filters: object) =>
      (await searchToday(filters)).jobs.find(j => j.id === id)?.location;
    assert.equal(await place({ place: "New York" }), "NYC");
    assert.equal(await place({ remote: true }), "Remote in USA");
    assert.equal(await place({}), "Pittsburgh, PA", "no place searched: the first one");
  } finally {
    back();
    await client.query("DELETE FROM settings WHERE name = 'job_filters'");
  }
});

test(
  "Search finds places however they are written, and every typed word in the title",
  { skip },
  async () => {
    const { saveJobFilters } = await import("../src/filters/jobFilters.js");
    const places: Record<string, string> = {
      nyc: "NYC",
      buffalo: "Buffalo, NY",
      sf: "SF",
      southSf: "South SF",
      sfLong: "San Francisco, CA",
      la: "LA",
      newOrleans: "New Orleans, LA",
      lajolla: "La Jolla, CA",
      arlington: "Arlington County, Arlington, VA",
      texas: "Texas",
      indy: "Indianapolis, IN",
      remote: "Remote in USA",
      toronto: "Toronto, ON, Canada",
      perth: "Perth, WA, Australia"
    };
    const ids: Record<string, string> = {};
    for (const [name, place] of Object.entries(places))
      ids[name] = await addJob(`Place ${name}`, "Software Engineer Intern", [place]);
    const found = async (filters: object) => {
      await saveJobFilters(filters);
      const all = await eligibleIds();
      return Object.keys(ids)
        .filter(name => all.has(ids[name]!))
        .sort();
    };
    try {
      assert.deepEqual(
        await found({}),
        Object.keys(ids)
          .filter(n => !["toronto", "perth"].includes(n))
          .sort(),
        "NYC, SF, LA and Texas are in the U.S."
      );
      assert.deepEqual(await found({ place: "New York" }), ["buffalo", "nyc"]);
      assert.deepEqual(await found({ place: "NYC" }), ["nyc"]);
      assert.deepEqual(await found({ place: "New York, NY" }), ["nyc"]);
      assert.deepEqual(await found({ place: "San Francisco" }), ["sf", "sfLong", "southSf"]);
      assert.deepEqual(await found({ place: "san francisco ca" }), ["sf", "sfLong", "southSf"]);
      assert.deepEqual(await found({ place: "California" }), ["la", "lajolla", "sf", "sfLong", "southSf"]);
      assert.deepEqual(await found({ place: "Los Angeles" }), ["la"]);
      assert.deepEqual(await found({ place: "Louisiana" }), ["newOrleans"]);
      assert.deepEqual(await found({ place: "Indiana" }), ["indy"], 'not "Remote in USA"');
      assert.deepEqual(await found({ place: "IN" }), ["indy"]);
      assert.deepEqual(await found({ place: "Buffalo, New York" }), ["buffalo"]);
      assert.deepEqual(await found({ place: "Virginia" }), ["arlington"]);
      assert.deepEqual(await found({ place: "Atlantis" }), []);

      const title = async (company: string, text: string) => addJob(company, text, ["Chicago, IL"]);
      const backend = await title("Words", "Backend Software Engineer - Summer Intern");
      const ai = await title("Words", "AI Engineer Intern");
      const chain = await title("Words", "Supply Chain Maintenance Intern");
      const words = async (keyword: string) => {
        await saveJobFilters({ keyword });
        const all = await eligibleIds();
        return [backend, ai, chain].map(id => all.has(id));
      };
      assert.deepEqual(await words("backend intern"), [true, false, false], "words apart, any order");
      assert.deepEqual(await words("Intern BACKEND"), [true, false, false]);
      assert.deepEqual(await words("ai"), [false, true, false], 'a short word is a whole word: not "Chain"');
      assert.deepEqual(await words("backend zookeeper"), [false, false, false]);
      assert.deepEqual(await words("100% (.*"), [false, false, false], "signs are only text");
    } finally {
      await client.query("DELETE FROM settings WHERE name = 'job_filters'");
    }
  }
);

// Handshake and other sites the app doesn't know: "I submitted this"
// keeps the company and title the extension read from the page, so the
// company's emails can be matched to it
test("a job applied to elsewhere keeps the company and title from its page", { skip }, async () => {
  const { markTabSubmitted } = await import("../src/database/manualApplications.js");
  const url = "https://app.joinhandshake.com/stu/jobs/9876543";
  const result = await markTabSubmitted(
    url,
    {},
    { company: "Acme Robotics", title: "Software Engineer Intern" }
  );
  assert.match(result.result, /Acme Robotics — Software Engineer Intern: recorded/);
  const row = (
    await client.query(`SELECT company_name, title, via FROM submissions WHERE application_url = $1`, [url])
  ).rows[0];
  assert.deepEqual(row, { company_name: "Acme Robotics", title: "Software Engineer Intern", via: "manual" });
  // Without page info: guessed from the link, as before
  const other = await markTabSubmitted("https://careers.example.com/jobs/42");
  assert.match(other.result, /Jobs: recorded/);
  // LinkedIn jobs picked from one list are different jobs
  const first = await markTabSubmitted(
    "https://www.linkedin.com/jobs/search/?currentJobId=4100000001&keywords=intern",
    {},
    { company: "Acme", title: "Intern A" }
  );
  const second = await markTabSubmitted(
    "https://www.linkedin.com/jobs/search/?currentJobId=4100000002&keywords=intern",
    {},
    { company: "Globex", title: "Intern B" }
  );
  assert.match(first.result, /Acme — Intern A: recorded/);
  assert.match(second.result, /Globex — Intern B: recorded/);
  const linked = (
    await client.query(
      `SELECT application_url FROM submissions WHERE application_url LIKE 'https://www.linkedin.com/%' ORDER BY application_url`
    )
  ).rows.map(r => r.application_url);
  assert.deepEqual(linked, [
    "https://www.linkedin.com/jobs/view/4100000001",
    "https://www.linkedin.com/jobs/view/4100000002"
  ]);
});
