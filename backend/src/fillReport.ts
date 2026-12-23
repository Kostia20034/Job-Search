/*
 * Report: how well forms were filled
 *
 * In plain words: a tool for the developer. It prints how many fields the app filled by itself on
 * real application forms.
 */

import { mkdir, writeFile } from "node:fs/promises";

import { pool } from "./database/connection.js";
import { fillReportText } from "./database/fillReports.js";

// How well forms were filled, for fixing the fillers.
//   npm run fills          last 30 days
//   npm run fills -- 7     last 7 days
// Writes logs/fill-report.md as well.

fillReportText(Number(process.argv[2]) || 30)
  .then(async text => {
    await mkdir("logs", { recursive: true });
    await writeFile("logs/fill-report.md", text);
    console.log(text);
  })
  .catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
