import {
  addToContext,
  getContext,
  type ContextMessage,
} from "./addNewContext.js";
import { getAIProvider } from "./ai/index.js";
import { withSystemPrompt } from "./ai/persona.js";
import { AIProviderError } from "./ai/types.js";
import { ENGLISH_CHAT_ID, WATCHED_CHAT_ID } from "./config/runtime.js";
import { bot, botOwnerId } from "./initializers.js";
import { reportError } from "./lib/error-handler.js";
import { getPersonaPromptForMessage } from "./services/persona-service.js";
import type { TextCtx } from "./types/context.js";
import {
  deleteUserMessage,
  setPersonAi,
  type TelegramParseMode,
} from "./utils.js";

export function calendarReply(input: string, now = new Date()): string | null {
  const q = input.trim().toLowerCase().replace(/[.?!\s]+$/u, "").replace(/\s+/gu, " ");
  const ru = /^(?:какой сегодня день(?: недели)?|какой день(?: недели)? сегодня|какое сегодня число|какое число сегодня|какая сегодня дата|сегодня какой день)$/u.test(q);
  const uk = /^(?:який сьогодні день(?: тижня)?|який день(?: тижня)? сьогодні|яке сьогодні число|яка сьогодні дата)$/u.test(q);
  if (!ru && !uk) return null;
  const date = new Intl.DateTimeFormat(ru ? "ru-UA" : "uk-UA", {
    timeZone: "Europe/Kyiv", weekday: "long", day: "numeric", month: "long", year: "numeric",
  }).format(now);
  return (ru ? "Сегодня " : "Сьогодні ") + date;
}

const textLimit =
  "Я курю калик и мне все равно, что ты там хочешь. Я в отпуске";

interface GetDataFromAiParams {
  userId: number | string;
  textMessage: string;
  ctx: TextCtx;
  startParams?: ContextMessage;
}

export interface AiResponse {
  text: string;
  parseMode?: TelegramParseMode;
}

export async function getDataFromAi({
  userId,
  textMessage,
  startParams,
  ctx,
}: GetDataFromAiParams): Promise<AiResponse | null> {
  if (!userId) {
    throw new Error("userId not transferred");
  }

  try {
    const message: ContextMessage = {
      role: "user",
      content: textMessage || "Message is empty",
    };

    const local = !startParams && String(ctx.chat.id) !== String(ENGLISH_CHAT_ID)
      ? calendarReply(textMessage) : null;
    if (local) {
      await addToContext(message, userId, { role: "assistant", content: local });
      return { text: local };
    }

    const context = await getContext(userId);

    const personAiConfig = setPersonAi(ctx, "Markdown");
    const prompt = await getPersonaPromptForMessage(ctx, botOwnerId);
    const messages: ContextMessage[] = withSystemPrompt(
      context,
      String(ctx.chat.id) === String(ENGLISH_CHAT_ID)
        ? personAiConfig.prompt
        : prompt,
    );

    if (startParams) {
      messages.push(startParams);
    }

    messages.push(message);

    const answerContent = await getAIProvider().complete(messages);

    if (!answerContent) {
      return null;
    }

    const answer: ContextMessage = {
      role: "assistant",
      content: answerContent,
    };

    await addToContext(message, userId, answer);

    deleteUserMessage(ctx, ENGLISH_CHAT_ID);

    return {
      text: answer.content,
      parseMode: personAiConfig.parseMode,
    };
  } catch (error: unknown) {
    reportError("Error in getDataFromAi", error, { userId });

    const status =
      error instanceof AIProviderError
        ? error.status
        : typeof error === "object" && error !== null && "response" in error
          ? (error as { response?: { status?: number } }).response?.status
          : undefined;

    if (status === 429) {
      await bot.telegram.sendMessage(WATCHED_CHAT_ID, textLimit);
    }

    throw error;
  }
}
