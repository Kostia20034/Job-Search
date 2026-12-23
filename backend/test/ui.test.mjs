/*
 * Automatic checks: the website
 *
 * In plain words: opens the Today screen in a real browser and presses its buttons like a user
 * would.
 */

// The Search bar on Today, in the real page (built from ui/) in Chromium,
// with a pretend app behind it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";

const UI = fileURLToPath(new URL("../../ui/", import.meta.url));
const VITE = path.join(UI, "node_modules", "vite", "bin", "vite.js");
const skip = existsSync(VITE) ? false : "run npm install in ui/ to run";
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml" };

let dist, browser;
before(async () => {
  if (skip) return;
  dist = await mkdtemp(path.join(tmpdir(), "ui-test-"));
  await promisify(execFile)(process.execPath, [VITE, "build", "--outDir", dist, "--emptyOutDir"], {
    cwd: UI
  });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (dist) await rm(dist, { recursive: true, force: true });
});

const job = (id, title) => ({
  id,
  company: `Company ${id}`,
  title,
  url: `https://x.com/${id}`,
  platform: "site",
  location: "Chicago, IL",
  isNew: false,
  postedAt: null
});
const JOBS = [job(1, "Backend Engineer Intern"), job(2, "Data Engineer Intern")];
const wait = ms => new Promise(done => setTimeout(done, ms));

// app: { failSave, failToday (status codes), slow (keyword → ms) }, changed by the tests
async function openToday(app) {
  const page = await browser.newPage();
  let filters = { types: ["internships", "newGrad"], days: 7, place: "", remote: false, keyword: "" };
  const fits = keyword => JOBS.filter(j => j.title.toLowerCase().includes(keyword.toLowerCase()));
  await page.addInitScript(() => localStorage.setItem("token", "test"));
  await page.route("http://127.0.0.1:4999/**", async route => {
    const url = new URL(route.request().url());
    const send = (value, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) }).catch(() => {});
    if (!url.pathname.startsWith("/api/")) {
      const file = path.join(dist, url.pathname === "/" ? "index.html" : url.pathname);
      return existsSync(file)
        ? route.fulfill({
            contentType: TYPES[path.extname(file)] ?? "application/octet-stream",
            body: await readFile(file)
          })
        : route.fulfill({ status: 404 });
    }
    const name = url.pathname.replace("/api/ui", "");
    if (name === "/job-filters") {
      if (route.request().method() === "PUT") {
        if (app.failSave) return send({ error: "x" }, app.failSave);
        filters = { ...filters, ...route.request().postDataJSON() };
      }
      return send({ filters });
    }
    if (name === "/today") {
      if (app.failToday) return send({ error: "x" }, app.failToday);
      const jobs = fits(filters.keyword);
      await wait(app.slow?.[filters.keyword] ?? 0);
      return send({
        summary: null,
        counts: { preparing: 0, ready: 0, need_you: 0, submitted_today: 0, submitted: 0 },
        replies: [],
        jobs,
        later: [],
        applied: []
      });
    }
    if (name === "/profile") return send({ setupNeeded: false, profile: {} });
    if (name === "/needs-you") return send({ count: 0 });
    if (name === "/progress") return send({ running: false, step: null, since: null });
    return send({});
  });
  await page.goto("http://127.0.0.1:4999/");
  await page.locator("article.job .title").waitFor({ timeout: 10000 });
  return page;
}

const search = async (page, keyword) => {
  await page.getByLabel("Keyword").fill(keyword);
  await page.getByRole("button", { name: "Search" }).click();
};
const status = page => page.locator(".filter-status");
const has = (locator, text) => locator.filter({ hasText: text }).waitFor({ timeout: 5000 });

test("Search shows only matching jobs and says how many", { skip }, async () => {
  const page = await openToday({});
  await has(status(page), "2 jobs match");
  assert.doesNotMatch(await page.locator("body").innerText(), /swipe/i, "the buttons say it all");
  await search(page, "data");
  await has(status(page), "1 job matches");
  assert.equal(await page.locator("article.job .title").innerText(), "Data Engineer Intern");
  await page.close();
});

test("Search with no match says so and offers to clear the filters", { skip }, async () => {
  const page = await openToday({});
  await search(page, "zookeeper");
  await has(status(page), "No jobs match");
  assert.equal(await page.locator("article.job").count(), 0, "no old job is left on screen");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await has(status(page), "2 jobs match");
  assert.equal(await page.getByLabel("Keyword").inputValue(), "");
  await page.close();
});

test("a search that fails shows an error, not the old jobs as if they were found", { skip }, async () => {
  const app = {};
  const page = await openToday(app);
  for (const failure of [{ failSave: 500 }, { failToday: 500 }]) {
    Object.assign(app, { failSave: 0, failToday: 0 }, failure);
    await search(page, "data");
    await has(page.getByRole("alert"), "The search didn't work");
    assert.equal(await page.locator("article.job").count(), 0, "the old jobs are hidden");
    assert.equal(await page.getByLabel("Keyword").inputValue(), "data", "what was typed stays");
    // Pressing Search again works once the app is back
    Object.assign(app, { failSave: 0, failToday: 0 });
    await page.getByRole("button", { name: "Search" }).click();
    await has(status(page), "1 job matches");
    assert.equal(await page.getByRole("alert").count(), 0);
  }
  await page.close();
});

test("a slow older search never replaces a newer one", { skip }, async () => {
  const page = await openToday({ slow: { backend: 1200 } });
  await search(page, "backend");
  await wait(300);
  await search(page, "data");
  await has(status(page), "1 job matches");
  await wait(1500);
  assert.equal(await page.locator("article.job .title").innerText(), "Data Engineer Intern");
  await page.close();
});
