import { createInterface } from "node:readline";

// Longer than the bot's wait: up to 2 minutes for Gmail (admin)
// plus 10 minutes for a code relayed in Telegram
const WAIT_MS = 13 * 60 * 1000;

// Asks the parent process (the Telegram bot) for the email
// verification code and waits for one line on stdin.
// When run by hand, the code can be typed into the terminal.
// The code itself is never printed or stored.
export function requestVerificationCode(
  attempt: "first" | "retry"
): Promise<string | null> {

  console.log(`CODE_REQUIRED: ${attempt}`);

  return new Promise(resolve => {
    const lines = createInterface({ input: process.stdin });
    let done = false;

    const finish = (code: string | null) => {
      // close() fires "close" synchronously; keep the first result
      if (done) return;
      done = true;
      clearTimeout(timer);
      lines.close();
      // Stop reading, and let the process exit while the parent's
      // pipe stays open (it may still send a second code)
      process.stdin.pause();
      const stdin = process.stdin as { unref?: () => void };
      if (typeof stdin.unref === "function") stdin.unref();
      resolve(code);
    };

    const timer = setTimeout(() => finish(null), WAIT_MS);

    lines.once("line", line => finish(line.trim() || null));
    lines.once("close", () => finish(null));
  });
}
