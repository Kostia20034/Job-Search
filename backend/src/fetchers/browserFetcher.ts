import { chromium, type Browser } from "playwright";
import { jobPostingDescription } from "./pageFetcher.js";

// Company job pages that build themselves with scripts (Oracle, UltiPro,
// Jobvite…) have no description in their HTML. A hidden Chromium opens
// them one at a time, only to read the posting for its skills: it types
// nothing and clicks nothing. It does not pretend to be a person: its
// browser name says it is headless, and a page that asks for a human
// check is left alone.

const HUMAN_CHECK = /captcha|verify (?:that )?you are (?:a )?human|are you a robot|access denied|attention required|unusual traffic/i;
const MIN_TEXT = 400;
const MAX_TEXT = 20000;

export type PageReader = { read(url: string): Promise<string>; close(): Promise<void> };

export async function openPageReader(): Promise<PageReader> {
  const browser: Browser = await chromium.launch();
  const context = await browser.newContext({ locale: "en-US" });
  // Pictures, fonts and videos are not needed to read the text
  await context.route("**/*", route =>
    ["image", "font", "media"].includes(route.request().resourceType()) ? route.abort() : route.continue());

  return {
    async read(url: string): Promise<string> {
      const page = await context.newPage();
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
        // Scripts draw the posting after the page loads
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
        const html = await page.content();
        const fromBlock = jobPostingDescription(html);
        if (fromBlock) return fromBlock;

        const { title, body, main } = await page.evaluate(() => {
          // The largest block that looks like the posting, else the page
          const parts = [...document.querySelectorAll<HTMLElement>(
            "main, article, [role='main'], [class*='description' i], [id*='description' i], [class*='job-details' i], [class*='jobdetail' i]")]
            .map(el => el.innerText.trim()).sort((a, b) => b.length - a.length);
          return { title: document.title, body: document.body?.innerText.trim() ?? "", main: parts[0] ?? "" };
        });
        if (HUMAN_CHECK.test(title) || (body.length < 3000 && HUMAN_CHECK.test(body))) throw new Error("Human check on the page");
        const text = main.length >= MIN_TEXT ? main : body;
        if (text.length < MIN_TEXT) throw new Error("No posting text on the page");
        return text.slice(0, MAX_TEXT);
      } finally {
        await page.close().catch(() => {});
      }
    },
    close: () => browser.close()
  };
}
