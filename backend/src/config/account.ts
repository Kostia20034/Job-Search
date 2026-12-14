import os from "node:os";
import path from "node:path";

// Which account this process serves. The Demo account (src/demoAccount.ts)
// is a second copy of the app for a made-up person, with its own
// database and folder (backend/demo/); it can fill forms but never
// submits, creates site accounts, backs up, or changes keys or phone access.
export function isDemoAccount(): boolean {
  return process.env.JH_ACCOUNT === "demo";
}

export const DEMO_REFUSED = "This is the Demo account: nothing is submitted or created on real sites.";

// Uploaded documents and cover letters, outside the repository; the
// Demo account keeps its own so it never touches the real files
export function documentsDir(): string {
  return process.env.DOCUMENTS_DIR || path.join(os.homedir(), ".ai-job-hunter", "documents");
}
