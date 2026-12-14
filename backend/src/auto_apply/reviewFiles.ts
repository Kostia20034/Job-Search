import type { Page } from "playwright";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { documentsDir } from "../config/account.js";

// Files the user attaches during review (e.g. a writing sample).
// Greenhouse drops the file input once it accepts a file, so the
// file is copied when the user picks it, saved outside the
// repository when review is done, and uploaded again on submit.

export type ReviewFile = { id: string; name: string; file: string };

const DOCUMENTS_DIR = documentsDir();
const MAX_BYTES = 10 * 1024 * 1024;

// Greenhouse shows the accepted file's name in the upload group
async function attachedName(page: Page, id: string): Promise<string> {
  return page.evaluate(id =>
    document.querySelector(`[aria-labelledby="upload-label-${id}"] .file-upload__filename`)
      ?.textContent?.trim() ?? "",
  id).catch(() => "");
}

// Starts copying every file the user picks. Call before review.
export async function captureReviewFiles(
  page: Page
): Promise<Map<string, { name: string; data: Buffer }>> {

  const picked = new Map<string, { name: string; data: Buffer }>();

  await page.exposeFunction(
    "__jobHunterFile",
    (id: string, name: string, base64: string) => {
      const data = Buffer.from(base64, "base64");
      if (data.length <= MAX_BYTES) picked.set(id, { name, data });
    }
  );

  // No named helper functions here: the TypeScript runner wraps
  // them in a helper that does not exist in the browser
  const listen = () => {
    const w = window as unknown as {
      __jobHunterFiles?: boolean;
      __jobHunterFile: (id: string, name: string, base64: string) => void;
    };

    if (w.__jobHunterFiles) return;
    w.__jobHunterFiles = true;

    document.addEventListener("change", event => {
      const input = event.target;

      if (!(input instanceof HTMLInputElement) || input.type !== "file" || !input.id) return;

      const file = input.files?.[0];

      if (!file) return;

      const reader = new FileReader();

      reader.onload = () => {
        const url = String(reader.result);
        w.__jobHunterFile(input.id, file.name, url.slice(url.indexOf(",") + 1));
      };

      reader.readAsDataURL(file);
    }, true);
  };

  await page.addInitScript(listen);
  await page.evaluate(listen);

  return picked;
}

// Saves picked files that are still attached when review is done
export async function saveReviewFiles(
  page: Page,
  url: string,
  picked: Map<string, { name: string; data: Buffer }>
): Promise<ReviewFile[]> {

  const saved: ReviewFile[] = [];
  const folder = path.join(
    DOCUMENTS_DIR,
    createHash("sha256").update(url).digest("hex").slice(0, 16)
  );

  for (const [id, { name, data }] of picked) {
    // Resume and transcript come from the profile
    if (id === "resume") continue;

    if (!(await attachedName(page, id)).includes(name)) continue;

    const safeName = name.replace(/[^\w.\- ]/g, "_").slice(-120);
    const file = path.join(folder, `${id}-${safeName}`);

    await mkdir(folder, { recursive: true });
    await writeFile(file, data);

    saved.push({ id, name, file });
    console.log(`Saved file attached during review for ${id}.`);
  }

  return saved;
}

// Uploads saved review files again. Returns the IDs verified.
export async function restoreReviewFiles(
  page: Page,
  files: ReviewFile[]
): Promise<Set<string>> {

  const restored = new Set<string>();

  for (const { id, file } of files) {
    try {
      if (!existsSync(file)) throw new Error("saved file is missing");

      const input = page.locator(`input[type="file"][id="${id}"]`);

      if (await input.count() !== 1) continue;

      await input.setInputFiles(file, { timeout: 5000 });

      await page.waitForFunction(({ id, name }) =>
        (document.querySelector(`[aria-labelledby="upload-label-${id}"] .file-upload__filename`)
          ?.textContent ?? "").includes(name),
      { id, name: path.basename(file) }, { timeout: 5000 });

      restored.add(id);
      console.log(`Restored file for ${id}.`);
    } catch (error) {
      console.log(`Could not restore file for ${id}:`, error instanceof Error ? error.message : error);
    }
  }

  return restored;
}
