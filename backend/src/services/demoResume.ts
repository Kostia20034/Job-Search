import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { chromium } from "playwright";

// The made-up person's resume as a PDF, made from resume.txt (no real data)
export async function makeDemoResumePdf(textFile: string, pdfFile: string): Promise<void> {
  if (existsSync(pdfFile)) return;
  const text = await readFile(textFile, "utf8");
  const escape = (v: string) => v.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<pre style="font:12pt/1.45 Georgia,serif;white-space:pre-wrap;margin:48px">${escape(text)}</pre>`);
    await page.pdf({ path: pdfFile, format: "Letter" });
  } finally {
    await browser.close();
  }
}
