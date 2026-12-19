import os from "node:os";
import path from "node:path";

// Uploaded documents and cover letters, outside the repository
export function documentsDir(): string {
  return process.env.DOCUMENTS_DIR || path.join(os.homedir(), ".ai-job-hunter", "documents");
}
