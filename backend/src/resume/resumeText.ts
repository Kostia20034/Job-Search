/*
 * Reading the resume
 *
 * In plain words: takes the text out of the resume PDF, so the AI can use it.
 */

import { writeFile } from "node:fs/promises";

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

// The resume's text, which the AI reads (resume.txt). Made from the
// PDF whenever the resume is replaced, so the AI never reads an old one.

// All text in a PDF, page by page
export async function pdfText(data: Uint8Array): Promise<string> {
  const task = getDocument({ data, useSystemFonts: true });
  const pdf = await task.promise;
  const pages: string[] = [];

  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    let line = "";
    const lines: string[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      line += item.str;
      if (item.hasEOL) {
        lines.push(line.trim());
        line = "";
      }
    }
    if (line.trim()) lines.push(line.trim());
    pages.push(lines.filter(Boolean).join("\n"));
  }

  await task.destroy();
  return pages
    .join("\n\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

// Writes resume.txt; false when the PDF has no text (a scan)
export async function saveResumeText(data: Uint8Array, file = "resume.txt"): Promise<boolean> {
  const text = await pdfText(data);
  if (text.length < 200) return false;
  await writeFile(file, `${text}\n`, "utf8");
  return true;
}
