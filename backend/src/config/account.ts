/*
 * Where personal documents are kept
 *
 * In plain words: resumes and cover letters are stored in the user's own folder, away from the
 * code.
 */

import os from "node:os";
import path from "node:path";

// Uploaded documents and cover letters, outside the repository
export function documentsDir(): string {
  return process.env.DOCUMENTS_DIR || path.join(os.homedir(), ".ai-job-hunter", "documents");
}
