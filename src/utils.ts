import type { FmtString } from "telegraf/format";
import type { ParseMode } from "telegraf/types";
import { DEFAULT_PERSON_PROMPT } from "./ai/persona.js";
import {
  AI_REPLY_DELAY_MS,
  ENABLE_AI_TYPING,
  ENGLISH_CHAT_ID,
} from "./config/runtime.js";
import { bot } from "./initializers.js";
import type { AnyMessageCtx } from "./types/guards.js";
import { reportError } from "./lib/error-handler.js";

type ReplyExtra = Parameters<AnyMessageCtx["reply"]>[1];
type SendMessageExtra = Parameters<typeof bot.telegram.sendMessage>[2];
type SendAnimationExtra = Parameters<typeof bot.telegram.sendAnimation>[2];
type SendPhotoExtra = Parameters<typeof bot.telegram.sendPhoto>[2];
type SendVoiceExtra = Parameters<typeof bot.telegram.sendVoice>[2];
type SendVideoNoteExtra = Parameters<typeof bot.telegram.sendVideoNote>[2];
type SendChatActionExtra = Parameters<typeof bot.telegram.sendChatAction>[2];
export type TelegramParseMode = ParseMode;

interface PersonAiConfig {
  prompt: string;
  parseMode?: TelegramParseMode;
}

const ENGLISH_PROMPT_PLAIN = `Проверь предложения на английском.
Ответ:
✅ <правильное предложение>
❌ <неправильное предложение>
пустая строка
Исправление: <правильный вариант>
пустая строка
Объяснение: <кратко на русском> + краткая суть времени, чтобы человек понимал, зачем так пишется
Подчеркивай ошибку и где исправлено`;

export async function safeReply(
  ctx: AnyMessageCtx,
  text: string,
  extra: ReplyExtra = {},
): Promise<void> {
  try {
    await ctx.reply(text, { ...extra });
  } catch (error: unknown) {
    const description =
      typeof error === "object" && error !== null && "description" in error
        ? String((error as { description?: string }).description)
        : "";

    if (description.includes("message to be replied not found")) {
      await ctx.reply(text);
      return;
    }

    reportError("Reply error", error);
  }
}

export async function safeSendMessage(
  chatId: number | string,
  text: string | FmtString,
  extra: SendMessageExtra = {},
) {
  try {
    return await bot.telegram.sendMessage(chatId, text, { ...extra });
  } catch (error) {
    reportError("safeSendMessage failed", error, { chatId });
    return null;
  }
}

export async function safeSendAnimation(
  chatId: number | string,
  animation: Parameters<typeof bot.telegram.sendAnimation>[1],
  extra: SendAnimationExtra = {},
) {
  try {
    return await bot.telegram.sendAnimation(chatId, animation, { ...extra });
  } catch (error) {
    reportError("safeSendAnimation failed", error, { chatId });
    return null;
  }
}

export async function safeSendPhoto(
  chatId: number | string,
  photo: Parameters<typeof bot.telegram.sendPhoto>[1],
  extra: SendPhotoExtra = {},
) {
  try {
    return await bot.telegram.sendPhoto(chatId, photo, { ...extra });
  } catch (error) {
    reportError("safeSendPhoto failed", error, { chatId });
    return null;
  }
}

export async function safeSendVoice(
  chatId: number | string,
  voice: Parameters<typeof bot.telegram.sendVoice>[1],
  extra: SendVoiceExtra = {},
) {
  try {
    return await bot.telegram.sendVoice(chatId, voice, { ...extra });
  } catch (error) {
    reportError("safeSendVoice failed", error, { chatId });
    return null;
  }
}

export async function safeSendVideoNote(
  chatId: number | string,
  videoNote: Parameters<typeof bot.telegram.sendVideoNote>[1],
  extra: SendVideoNoteExtra = {},
) {
  try {
    return await bot.telegram.sendVideoNote(chatId, videoNote, { ...extra });
  } catch (error) {
    reportError("safeSendVideoNote failed", error, { chatId });
    return null;
  }
}

export async function safeSendTyping(ctx: AnyMessageCtx): Promise<void> {
  if (!ENABLE_AI_TYPING) {
    return;
  }

  const businessConnectionId =
    "business_connection_id" in ctx.message
      ? String(ctx.message.business_connection_id)
      : undefined;

  try {
    await bot.telegram.sendChatAction(ctx.chat.id, "typing", {
      ...(businessConnectionId
        ? { business_connection_id: businessConnectionId }
        : {}),
    } as SendChatActionExtra);
  } catch (error) {
    reportError("safeSendTyping failed", error, { chatId: ctx.chat.id });
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function waitBeforeAiReply(): Promise<void> {
  if (AI_REPLY_DELAY_MS <= 0) {
    return;
  }

  await sleep(AI_REPLY_DELAY_MS);
}

export function setPersonAi(
  ctx: AnyMessageCtx,
  parseMode?: TelegramParseMode,
): PersonAiConfig {
  const chatId = String(ctx.chat.id);

  switch (chatId) {
    case String(ENGLISH_CHAT_ID):
      return {
        prompt: ENGLISH_PROMPT_PLAIN,
        parseMode,
      };
    default:
      return {
        prompt: DEFAULT_PERSON_PROMPT,
        parseMode,
      };
  }
}

export function deleteUserMessage(
  ctx: AnyMessageCtx,
  englishChatId: string | number,
) {
  if (String(ctx.chat?.id) !== String(englishChatId)) {
    return;
  }

  try {
    ctx?.deleteMessage(ctx.message.message_id);
  } catch (error) {
    console.log(error);
  }
}
