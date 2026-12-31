import { inChat } from "../src/chat-queue.js";
import { once } from "../src/bot-resilience.js";
import { client as dedupRedis } from "../src/initializers.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bot } from "../src/initializers.js";
import { handleMessage } from "../src/handlers/message-handler.js";
import { handleStart } from "../src/handlers/start-handler.js";
import type { AnyMessageCtx } from "../src/types/guards.js";
import type { BotContext } from "../src/types/context.js";
import { reportError } from "../src/lib/error-handler.js";
import { saveBusinessConnectionOwner } from "../src/services/persona-service.js";

const BUSINESS_CONNECTION_UPDATE = "business_connection";
const BUSINESS_MESSAGE_UPDATE = "business_message";

type BusinessMessage = AnyMessageCtx["message"] & {
  business_connection_id?: string;
};

type BusinessMessageUpdate = {
  update_id: number;
  business_message: BusinessMessage;
};

type BusinessConnectionUpdate = {
  update_id: number;
  business_connection: {
    id: string;
    user_chat_id?: number;
    is_enabled?: boolean;
  };
};

function isBusinessConnectionUpdate(
  update: BotContext["update"],
): update is BotContext["update"] & BusinessConnectionUpdate {
  return BUSINESS_CONNECTION_UPDATE in update;
}

function isBusinessMessageUpdate(
  update: BotContext["update"],
): update is BotContext["update"] & BusinessMessageUpdate {
  return BUSINESS_MESSAGE_UPDATE in update;
}

function toMessageCtx(
  ctx: BotContext,
  businessMessage: BusinessMessage,
): AnyMessageCtx {
  Object.defineProperties(ctx, {
    message: { configurable: true, value: businessMessage },
    chat: { configurable: true, value: businessMessage.chat },
    from: { configurable: true, value: businessMessage.from },
    msgId: { configurable: true, value: businessMessage.message_id },
    text: {
      configurable: true,
      value: "text" in businessMessage ? businessMessage.text : undefined,
    },
  });

  if (businessMessage.business_connection_id) {
    const reply = ctx.reply.bind(ctx);

    Object.defineProperty(ctx, "reply", {
      configurable: true,
      value: (
        text: Parameters<AnyMessageCtx["reply"]>[0],
        extra: Parameters<AnyMessageCtx["reply"]>[1] = {},
      ) => {
        const replyExtra = {
          business_connection_id: businessMessage.business_connection_id,
          ...extra,
        } as Parameters<AnyMessageCtx["reply"]>[1];

        return reply(text, replyExtra);
      },
    });
  }

  return ctx as unknown as AnyMessageCtx;
}

function isStartCommand(ctx: AnyMessageCtx): boolean {
  return (
    "text" in ctx.message && /^\/start(?:@\w+)?(?:\s|$)/.test(ctx.message.text)
  );
}

bot.use(async (ctx, next) => {
  if (isBusinessConnectionUpdate(ctx.update)) {
    const businessConnection = ctx.update.business_connection;

    if (businessConnection.user_chat_id) {
      await saveBusinessConnectionOwner(
        businessConnection.id,
        businessConnection.user_chat_id,
      );
    }

    return;
  }

  if (!isBusinessMessageUpdate(ctx.update)) {
    await next();
    return;
  }

  const messageCtx = toMessageCtx(ctx, ctx.update.business_message);

  if (isStartCommand(messageCtx)) {
    await handleStart(messageCtx);
    return;
  }

  await handleMessage(messageCtx);
});

bot.start(async (ctx) => {
  await handleStart(ctx as AnyMessageCtx);
});

bot.on("message", async (ctx) => {
  await handleMessage(ctx as AnyMessageCtx);
});

export default async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const id = req.body?.update_id;
    if (!Number.isSafeInteger(id)) return res.status(400).json({ ok: false });
    const processUpdate = () => once(id,
      () => dedupRedis.set("tg:seen:" + (process.env.BOT_TOKEN || "").split(":")[0] + ":" + id, "1", { nx: true, ex: 86400 }),
      () => bot.handleUpdate(req.body)
    );
    const chat = (req.body.business_message ?? req.body.message)?.chat?.id;
    if (Number.isSafeInteger(chat)) {
      const botId = (process.env.BOT_TOKEN || "").split(":")[0];
      const handled = await inChat(
        "tg:queue:" + botId + ":" + chat, id,
        (script, keys, args) => dedupRedis.eval(script, keys, args),
        processUpdate
      );
      // Unclaimed updates can safely be redelivered by Telegram.
      if (!handled) return res.status(503).json({ ok: false });
    } else {
      await processUpdate();
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    reportError("Webhook error", error);
    return res.status(200).json({ ok: false });
  }
};
