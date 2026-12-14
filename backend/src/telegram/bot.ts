import "dotenv/config";
import { Telegraf } from "telegraf";
import { pairingMatches, writeEnv } from "../api/keysApi.js";

const token = process.env.TELEGRAM_BOT_TOKEN;
const userId = Number(process.env.TELEGRAM_USER_ID);
const chatId = Number(process.env.TELEGRAM_CHAT_ID);

// Telegram is optional: without a token the app runs from the website
// only, and every message is skipped (see below).
export const telegramOn = Boolean(token);

// A new copy does not know its owner yet: the bot then only tells
// whoever writes to it their ID, for TELEGRAM_USER_ID and
// TELEGRAM_CHAT_ID in .env. Nothing else answers until both are set.
export const ownerKnown = telegramOn && Boolean(userId && chatId);

export const bot = new Telegraf(token || "0:telegram-off");

bot.use(async (ctx, next) => {
  if (!ownerKnown) {
    if (!ctx.from || !ctx.chat) return;
    const text = ctx.message && "text" in ctx.message ? ctx.message.text : "";

    // The code shown in the app (Settings → Telegram) connects this chat
    if (pairingMatches(text)) {
      await writeEnv({ TELEGRAM_USER_ID: String(ctx.from.id), TELEGRAM_CHAT_ID: String(ctx.chat.id) });
      const { restartBot } = await import("../services/botControl.js");
      const restart = await restartBot().catch(() => ({ ok: false }));
      await ctx.reply(restart.ok
        ? "✅ Connected! I'm restarting; in a few seconds I'll send your updates here."
        : "✅ Connected! Restart the bot in the app (More → Settings → Restart bot) to finish.").catch(() => {});
      return;
    }

    await ctx.reply("👋 To connect me, open the Job Hunter app: More → Settings → Telegram, and send me the 6-digit code shown there.").catch(() => {});
    return;
  }

  if (ctx.from?.id !== userId) return;
  if (ctx.chat?.id !== chatId) return;

  await next();
});

// Without an owner there is nobody to message: sends are skipped (and
// logged) instead of failing everywhere they are used
if (!ownerKnown) {
  const skip = async () => {
    if (telegramOn) console.log("Telegram message skipped: set TELEGRAM_USER_ID and TELEGRAM_CHAT_ID in .env");
    return { message_id: 0 } as never;
  };
  Object.assign(bot.telegram, { sendMessage: skip, editMessageText: skip, sendDocument: skip, deleteMessage: skip });
}
