import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

// Absolute paths: the Demo account runs from backend/demo
const PIPELINE = fileURLToPath(new URL("./applyPipeline.ts", import.meta.url));
const TSX = import.meta.resolve("tsx");

export type ApplicationMode = "--batch" | "--review" | "--submit";

export type RunOptions = {
  // Asked when the submission needs the emailed verification code.
  // Resolves with the code, or null to stop.
  onCodeRequest?: (attempt: "first" | "retry") => Promise<string | null>;
  // The submission needs the user in the browser (e.g. a CAPTCHA)
  onHumanRequest?: (reason: string) => void;
};

// Runs one application in its own process (one browser per run).
// Resolves with the script's final "Completed: ..." line.
export function runApplication(
  url: string,
  mode: ApplicationMode,
  onProgress: (stage: string) => void = () => {},
  options: RunOptions = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    let errorOutput = "";
    let completed = "";

    const child = spawn(
      process.execPath,
      ["--import", TSX, PIPELINE, url, mode],
      {
        cwd: process.cwd(),
        // stdin carries the verification code, if one is needed
        stdio: [options.onCodeRequest ? "pipe" : "ignore", "pipe", "pipe"],
        env: process.env
      }
    );

    const lines = createInterface({ input: child.stdout! });

    lines.on("line", line => {
      console.log(line);

      if (line.startsWith("PROGRESS: ")) onProgress(line.slice(10).trim());
      if (line.startsWith("Completed: ")) completed = line.slice(11).trim();

      if (line.startsWith("HUMAN_REQUIRED: ")) {
        options.onHumanRequest?.(line.slice(16).trim());
      }

      if (line.startsWith("CODE_REQUIRED: ") && options.onCodeRequest) {
        const attempt = line.includes("retry") ? "retry" : "first";

        // The code is written to the child only, never logged
        void options.onCodeRequest(attempt)
          .catch(() => null)
          .then(code => {
            if (child.stdin?.writable) child.stdin.write(`${code ?? ""}\n`);
          });
      }
    });

    child.stderr?.on("data", data => {
      const message = data.toString();
      errorOutput = (errorOutput + message).slice(-8000);
      process.stderr.write(message);
    });

    child.once("error", reject);

    child.once("close", code => {
      lines.close();
      child.stdin?.end();

      if (code === 0) resolve(completed);
      else reject(new Error(errorOutput.trim() || `Application exited with code ${code}`));
    });
  });
}
