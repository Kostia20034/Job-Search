// Verification codes the app is waiting for (a Greenhouse submission
// that asks for the code it emailed). The user types it in the app (the
// code box) or replies in Telegram; whichever comes first is used.
// Held in memory only; a code is never logged or stored.

type Pending = {
  company: string;
  retry: boolean;
  resolve: (code: string | null) => void;
  timer: NodeJS.Timeout;
  telegramMessage?: number;
};

export const CODE_WAIT_MS = 10 * 60 * 1000;
const pending = new Map<number, Pending>();

function finish(id: number, code: string | null) {
  const request = pending.get(id);
  if (!request) return;
  clearTimeout(request.timer);
  pending.delete(id);
  request.resolve(code);
}

// Resolves with the code, or null after 10 minutes
export function waitForCode(id: number, company: string, retry: boolean): Promise<string | null> {
  finish(id, null);
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(id, null), CODE_WAIT_MS);
    pending.set(id, { company, retry, resolve, timer });
  });
}

export function attachTelegramMessage(id: number, messageId: number) {
  const request = pending.get(id);
  if (request) request.telegramMessage = messageId;
}

// For the app's code box
export function pendingCodes(): { id: number; company: string; retry: boolean }[] {
  return [...pending].map(([id, p]) => ({ id, company: p.company, retry: p.retry }));
}

export function pendingCount(): number {
  return pending.size;
}

// The application a Telegram reply belongs to: the request it replies
// to, else the only one waiting
export function applicationForTelegramReply(replyTo: number | undefined): number | undefined {
  for (const [id, p] of pending) if (replyTo !== undefined && p.telegramMessage === replyTo) return id;
  return pending.size === 1 ? [...pending.keys()][0] : undefined;
}

export function cleanCode(text: string): string | null {
  const code = text.replace(/[\s-]/g, "");
  return /^[A-Za-z0-9]{6,10}$/.test(code) ? code : null;
}

// "ok", "bad" (doesn't look like a code) or "none" (not waiting)
export function giveCode(id: number, text: string): "ok" | "bad" | "none" {
  if (!pending.has(id)) return "none";
  const code = cleanCode(text);
  if (!code) return "bad";
  finish(id, code);
  return "ok";
}
