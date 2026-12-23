/*
 * Tool: try the form filler on saved forms
 *
 * In plain words: a tool for the developer. It fills old forms again with made-up details and
 * compares the previous code with the new code, to be sure that a change made things better, not
 * worse.
 */

import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser } from "playwright";

// Fills the saved forms (logs/forms) with made-up details, with the
// committed filler and with the one in the folder now, and compares them:
//   npm run replay               against the last commit
//   npm run replay -- main       against another commit or branch
// Writes logs/replay.md. A saved form is the page's structure only: a list
// that opens on a click has no choices here, so for those it only counts
// whether the question was seen. Exit code 1: the new filler is worse.

type Node = {
  tag: string;
  attrs: [string, string][];
  hidden: boolean;
  children: (Node | string)[];
  shadow: Node | null;
};

// The text pageStructure() in extension/common.js writes, back to a tree
export function parseForm(source: string): { url: string; body: Node } {
  const lines = source.split("\n");
  const start = lines.findIndex(l => l.startsWith("<body"));
  if (start < 0) throw new Error("No form in this file");
  const root: Node = { tag: "root", attrs: [], hidden: false, children: [], shadow: null };
  const stack: { depth: number; node: Node }[] = [{ depth: -1, node: root }];
  for (const line of lines.slice(start)) {
    const depth = line.length - line.trimStart().length;
    const body = line.trim();
    if (!body) continue;
    while (stack.length > 1 && stack.at(-1)!.depth >= depth) stack.pop();
    const parent = stack.at(-1)!.node;
    const open = body.match(/^<([\w-]+)((?: [\w:.-]+="[\s\S]*?"(?= [\w:.-]+="|>))*)>( \(not visible\))?$/);
    if (body === "#shadow") {
      parent.shadow = { tag: "#shadow", attrs: [], hidden: false, children: [], shadow: null };
      stack.push({ depth, node: parent.shadow });
    } else if (open) {
      const attrs = [...open[2]!.matchAll(/ ([\w:.-]+)="([\s\S]*?)"(?= [\w:.-]+="|$)/g)].map(
        m => [m[1]!, m[2]!] as [string, string]
      );
      const node: Node = { tag: open[1]!, attrs, hidden: Boolean(open[3]), children: [], shadow: null };
      parent.children.push(node);
      stack.push({ depth, node });
    } else if (body.startsWith('"')) {
      parent.children.push(body.slice(1, body.endsWith('"') ? -1 : undefined));
    }
  }
  return { url: lines[0]!.trim(), body: root.children[0] as Node };
}

// A made-up applicant, so no real personal details are used
const PROFILE = {
  firstName: "Testfirst",
  lastName: "Testlast",
  email: "test@example.com",
  phone: "3125550142",
  linkedin: "https://www.linkedin.com/in/example",
  github: "https://github.com/example",
  address: { street: "1 Main St", city: "Chicago", state: "IL", zipCode: "60601", country: "United States" },
  education: {
    university: "Example University",
    degree: "Bachelor of Science",
    major: "Computer Science",
    startMonth: "August",
    startYear: 2023,
    graduationMonth: "May",
    graduationYear: 2027
  },
  employment: {
    company: "Initech",
    title: "Software Intern",
    startMonth: "June",
    startYear: 2025,
    endMonth: "August",
    endYear: 2025,
    current: false
  },
  eeo: {
    gender: "Male",
    hispanicEthnicity: "No",
    race: "White",
    veteranStatus: "I am not a protected veteran",
    disabilityStatus: "No, I do not have a disability and have not had one in the past"
  }
};

type Result = {
  fields: { label: string; type: string; required: boolean; outcome: string }[];
  unseen: { label: string; type: string }[];
  values: Record<string, string>;
  error?: string;
};

// Fills one saved form in a hidden test browser and notes what happened to each field
async function replay(
  browser: Browser,
  form: { url: string; body: Node },
  scripts: string[]
): Promise<Result> {
  const page = await browser.newPage();
  try {
    // Nothing leaves this computer: every address gives an empty page
    await page.route("**/*", r =>
      r.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" })
    );
    await page.goto(form.url);
    await page.evaluate(`globalThis.__name = f => f`);
    await page.evaluate(
      ([tree, profile]) => {
        const seen = (n: any): boolean =>
          n.children.some((c: any) => typeof c !== "string" && (!c.hidden || seen(c))) || Boolean(n.shadow);
        const build = (n: any, into: ParentNode & { append(...x: any[]): void }) => {
          for (const c of n.children) {
            if (typeof c === "string") {
              into.append(c + " ");
              continue;
            }
            const el = c.tag === "iframe" ? document.createElement("div") : document.createElement(c.tag);
            for (const [k, v] of c.attrs) {
              try {
                el.setAttribute(k, v);
              } catch {
                /* a name a page may not set */
              }
            }
            // A slot has no box of its own, but what it shows does
            if (c.hidden && c.tag !== "option" && c.tag !== "slot" && !seen(c)) el.style.display = "none";
            // An icon or a drawn box keeps its place without the site's styles
            else if (el.hasAttribute("role") || c.tag.includes("-"))
              el.style.cssText = "display:block;min-width:12px;min-height:12px";
            into.append(el);
            if (c.shadow) build(c.shadow, el.attachShadow({ mode: "open" }));
            build(c, el);
          }
        };
        build(tree, document.body);
        // Drawn choices react to a click, as the site's own code would do
        document.addEventListener("click", event => {
          const el = event
            .composedPath()
            .find(
              x =>
                x instanceof Element &&
                x.tagName !== "INPUT" &&
                x.matches('[role="radio"], [role="checkbox"], [role="switch"], [aria-pressed]')
            ) as Element | undefined;
          if (!el) return;
          const name = el.hasAttribute("aria-pressed") ? "aria-pressed" : "aria-checked";
          if (el.getAttribute("role") === "checkbox" || el.getAttribute("role") === "switch") {
            el.setAttribute(name, String(el.getAttribute(name) !== "true"));
            return;
          }
          const group = el.closest('[role="radiogroup"]') ?? el.parentElement!;
          for (const other of group.querySelectorAll(`[${name}]`))
            other.setAttribute(name, String(other === el));
        });
        const w = window as any;
        w.messages = [];
        const reply = (m: any) =>
          m.type === "pg-profile"
            ? profile
            : m.type === "pg-resume"
              ? { error: "test" }
              : m.type === "pg-answers"
                ? {
                    id: 1,
                    unanswered: [],
                    answers: m.questions.map((q: any) => ({
                      id: q.id,
                      value: q.options?.[0] || "Test answer"
                    }))
                  }
                : { ok: true };
        Object.defineProperty(w, "chrome", {
          configurable: true,
          value: {
            runtime: {
              sendMessage: (m: any, cb: any) => {
                w.messages.push(m);
                setTimeout(() => cb?.(reply(m)), 2);
              }
            }
          }
        });
      },
      [form.body, PROFILE] as any
    );
    for (const script of scripts) await page.evaluate(script);

    const done = () =>
      page
        .waitForFunction(
          () => {
            const w = window as any;
            return w.messages.some((m: any) => m.type === "pg-report" || m.type === "pg-log")
              ? "filled"
              : /not eligible/.test(document.getElementById("jh-host")?.shadowRoot?.textContent ?? "")
                ? "warned"
                : null;
          },
          null,
          { timeout: 120000 }
        )
        .then(h => h.jsonValue());
    // "Probably not eligible" stops the first try, as it does for the user
    if ((await done()) === "warned") {
      await page.evaluate(() => {
        document.getElementById("jh-host")!.shadowRoot!.querySelector('[data-jh="status"]')!.textContent = "";
        (window as any).__jobHunterPage.run();
      });
      await done();
    }
    await page.waitForTimeout(50);
    return await page.evaluate(() => {
      const report = (window as any).messages.find((m: any) => m.type === "pg-report");
      const values: Record<string, string> = {};
      let n = 0;
      const walk = (root: ParentNode) => {
        for (const el of root.querySelectorAll<any>("*")) {
          if (el.id === "jh-host") continue;
          if (/^(?:INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
            n++;
            const value = /^(?:radio|checkbox)$/.test(el.type) ? (el.checked ? "chosen" : "") : el.value;
            if (value)
              values[`${el.getAttribute("aria-label") || el.name || el.id || el.type} [${n}]`] = value;
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        }
      };
      walk(document);
      return { fields: report?.fields ?? [], unseen: report?.unseen ?? [], values };
    });
  } catch (error) {
    return {
      fields: [],
      unseen: [],
      values: {},
      error: error instanceof Error ? error.message.split("\n")[0]! : String(error)
    };
  } finally {
    await page.close();
  }
}

// The scripts being compared
const FILES = ["extension/common.js", "extension/page-fill.js"];
const REPO = path.resolve("..");
// How many questions the form has
const total = (r: Result) => r.fields.length + r.unseen.length;
// A list without its choices can't be filled here: seeing it is enough
const good = (r: Result) =>
  r.fields.filter(
    f => ["filled", "draft", "already"].includes(f.outcome) || f.type === "combobox" || f.type === "file"
  ).length;

// The newest saved copy of each page
async function savedForms() {
  const dir = path.resolve("logs", "forms");
  const names = (await readdir(dir).catch(() => [] as string[])).filter(f => f.endsWith(".txt"));
  const newest = new Map<string, { name: string; form: ReturnType<typeof parseForm> }>();
  // Copies saved by themselves are read before filling: they win
  for (const name of names.sort(
    (a, b) => Number(a.startsWith("auto-")) - Number(b.startsWith("auto-")) || a.localeCompare(b)
  )) {
    try {
      const form = parseForm(await readFile(path.join(dir, name), "utf8"));
      newest.set(form.url, { name, form });
    } catch (error) {
      console.log(`Skipped ${name}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return [...newest.values()];
}

// Fills every saved form with the old and the new code and writes the comparison
async function main() {
  const base = process.argv[2] ?? "HEAD";
  const forms = await savedForms();
  if (!forms.length) {
    console.log("No saved forms yet. Fill a form with the extension first.");
    return;
  }
  const before = FILES.map(f =>
    execFileSync("git", ["show", `${base}:${f}`], { cwd: REPO, encoding: "utf8", maxBuffer: 1e7 })
  );
  const after = await Promise.all(FILES.map(f => readFile(path.join(REPO, f), "utf8")));
  const same = before.every((b, i) => b.replace(/\r\n/g, "\n") === after[i]!.replace(/\r\n/g, "\n"));

  const browser = await chromium.launch();
  const results: { name: string; url: string; old: Result; now: Result }[] = [];
  try {
    const queue = [...forms];
    // Three forms at a time
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const old = await replay(browser, next.form, before);
          results.push({
            name: next.name,
            url: next.form.url,
            old,
            now: same ? old : await replay(browser, next.form, after)
          });
        }
      })
    );
  } finally {
    await browser.close();
  }

  const lines: string[] = [];
  let worse = 0;
  const sum = { old: 0, now: 0, oldAll: 0, nowAll: 0 };
  for (const { name, url, old, now } of results.sort((a, b) => a.name.localeCompare(b.name))) {
    sum.old += good(old);
    sum.now += good(now);
    sum.oldAll += total(old);
    sum.nowAll += total(now);
    lines.push(
      `## ${new URL(url).hostname}: ${good(old)} of ${total(old)} -> ${good(now)} of ${total(now)}`,
      `logs/forms/${name}`
    );
    if (now.error) {
      lines.push(`- ERROR: ${now.error}`);
      if (!old.error) worse++;
    }
    const had = new Set(old.fields.map(f => f.label));
    const has = new Set(now.fields.map(f => f.label));
    const lost = [...had].filter(l => !has.has(l));
    for (const label of lost) lines.push(`- LOST: ${label}`);
    if (good(now) < good(old)) worse++;
    for (const label of [...has].filter(l => !had.has(l))) lines.push(`- new: ${label}`);
    for (const key of new Set([...Object.keys(old.values), ...Object.keys(now.values)])) {
      if (old.values[key] !== now.values[key])
        lines.push(`- value: ${key}: ${old.values[key] ?? "(empty)"} -> ${now.values[key] ?? "(empty)"}`);
    }
    for (const u of now.unseen) lines.push(`- still not seen: ${u.label || "(no name)"} (${u.type})`);
    for (const f of now.fields.filter(
      f => ["empty", "could_not_fill"].includes(f.outcome) && f.type !== "combobox" && f.type !== "file"
    )) {
      lines.push(`- still ${f.outcome === "empty" ? "empty" : "not put in"}: ${f.label} (${f.type})`);
    }
    lines.push("");
  }
  const head =
    `${forms.length} saved form(s), compared with ${base}${same ? " (the filler is unchanged)" : ""}\n` +
    `Fields seen and filled: ${sum.old} of ${sum.oldAll} -> ${sum.now} of ${sum.nowAll}` +
    (worse ? `\nWORSE on ${worse} form(s)` : "");
  const text = `${head}\n\n${lines.join("\n")}\n`;
  await writeFile("logs/replay.md", text);
  console.log(text);
  if (worse) process.exitCode = 1;
}

if (process.argv[1] && /replayForms\.ts$/.test(process.argv[1])) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
