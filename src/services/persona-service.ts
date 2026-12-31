import { DEFAULT_PERSON_PROMPT } from "../ai/persona.js";
import { bot, client } from "../initializers.js";
import { reportError } from "../lib/error-handler.js";
import type { AnyMessageCtx } from "../types/guards.js";
import { isText } from "../types/guards.js";
import { safeReply } from "../utils.js";

const AUTO_PERSONA_KEY_PREFIX = "persona:auto";
const BOT_DM_PERSONA_KEY_PREFIX = "persona:botdm";
const BUSINESS_CONNECTION_KEY_PREFIX = "business_connection";
const GROUP_PERSONA_KEY_PREFIX = "persona:group";
const PRIVATE_PERSONA_KEY_PREFIX = "persona:private";
const MAX_PERSONA_LENGTH = 4000;

interface TelegramBusinessConnectionResponse {
  ok?: boolean;
  result?: {
    id: string;
    user_chat_id?: number;
    user?: {
      id?: number;
    };
  };
}

function autoPersonaKey(userId: number | string): string {
  return `${AUTO_PERSONA_KEY_PREFIX}:${userId}`;
}

function botDmPersonaKey(userId: number | string): string {
  return `${BOT_DM_PERSONA_KEY_PREFIX}:${userId}`;
}

function businessConnectionKey(businessConnectionId: string): string {
  return `${BUSINESS_CONNECTION_KEY_PREFIX}:${businessConnectionId}`;
}

function groupPersonaKey(chatId: number | string): string {
  return `${GROUP_PERSONA_KEY_PREFIX}:${chatId}`;
}

function legacyPrivatePersonaKey(userId: number | string): string {
  return `${PRIVATE_PERSONA_KEY_PREFIX}:${userId}`;
}

function isGroupChat(ctx: AnyMessageCtx): boolean {
  return ctx.chat.type === "group" || ctx.chat.type === "supergroup";
}

async function getPersona(key: string): Promise<string | null> {
  const persona = await client.get<string>(key);
  return typeof persona === "string" && persona.trim().length > 0
    ? persona
    : null;
}

export async function saveBusinessConnectionOwner(
  businessConnectionId: string,
  userChatId: number | string,
): Promise<void> {
  await client.set(
    businessConnectionKey(businessConnectionId),
    String(userChatId),
  );
}

async function getBusinessConnectionOwner(
  businessConnectionId: string,
): Promise<string | null> {
  return await client.get<string>(businessConnectionKey(businessConnectionId));
}

async function fetchBusinessConnectionOwner(
  businessConnectionId: string,
): Promise<string | null> {
  const token = process.env.BOT_TOKEN;

  if (!token) {
    return null;
  }

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/getBusinessConnection`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          business_connection_id: businessConnectionId,
        }),
      },
    );

    if (!response.ok) {
      return null;
    }

    const payload =
      (await response.json()) as TelegramBusinessConnectionResponse;
    const userChatId = payload.result?.user_chat_id ?? payload.result?.user?.id;

    if (!payload.ok || typeof userChatId !== "number") {
      return null;
    }

    await saveBusinessConnectionOwner(businessConnectionId, userChatId);
    return String(userChatId);
  } catch (error) {
    reportError("Failed to fetch business connection owner", error, {
      businessConnectionId,
    });
    return null;
  }
}

async function resolveBusinessConnectionOwner(
  businessConnectionId: string,
): Promise<string | null> {
  return (
    (await getBusinessConnectionOwner(businessConnectionId)) ??
    (await fetchBusinessConnectionOwner(businessConnectionId))
  );
}

function getBusinessConnectionId(ctx: AnyMessageCtx): string | null {
  return "business_connection_id" in ctx.message &&
    typeof ctx.message.business_connection_id === "string"
    ? ctx.message.business_connection_id
    : null;
}

export async function getGroupPersona(
  chatId: number | string,
): Promise<string | null> {
  try {
    return await getPersona(groupPersonaKey(chatId));
  } catch (error) {
    reportError("Error reading group persona", error, { chatId });
    return null;
  }
}

export async function getAutoPersona(
  userId: number | string,
): Promise<string | null> {
  try {
    return (
      (await getPersona(autoPersonaKey(userId))) ??
      (await getPersona(legacyPrivatePersonaKey(userId)))
    );
  } catch (error) {
    reportError("Error reading auto persona", error, { userId });
    return null;
  }
}

export async function getBotDmPersona(
  userId: number | string,
): Promise<string | null> {
  try {
    return await getPersona(botDmPersonaKey(userId));
  } catch (error) {
    reportError("Error reading bot dm persona", error, { userId });
    return null;
  }
}

export async function getPersonaPromptForMessage(
  ctx: AnyMessageCtx,
  ownerId: number | string,
): Promise<string> {
  if (isGroupChat(ctx)) {
    return (await getGroupPersona(ctx.chat.id)) ?? DEFAULT_PERSON_PROMPT;
  }

  const businessConnectionId = getBusinessConnectionId(ctx);

  if (businessConnectionId) {
    const autoUserId = await resolveBusinessConnectionOwner(businessConnectionId);
    if (!autoUserId) {
      return DEFAULT_PERSON_PROMPT;
    }

    return (await getAutoPersona(autoUserId)) ?? DEFAULT_PERSON_PROMPT;
  }

  const userId = ctx.from?.id ?? ownerId;
  return (await getBotDmPersona(userId)) ?? DEFAULT_PERSON_PROMPT;
}

async function setGroupPersona(
  chatId: number | string,
  persona: string,
): Promise<void> {
  await client.set(groupPersonaKey(chatId), persona);
}

async function setAutoPersona(
  userId: number | string,
  persona: string,
): Promise<void> {
  await client.set(autoPersonaKey(userId), persona);
}

async function setBotDmPersona(
  userId: number | string,
  persona: string,
): Promise<void> {
  await client.set(botDmPersonaKey(userId), persona);
}

async function resetGroupPersona(chatId: number | string): Promise<void> {
  await client.del(groupPersonaKey(chatId));
}

async function resetAutoPersona(userId: number | string): Promise<void> {
  await client.del(autoPersonaKey(userId));
}

async function resetBotDmPersona(userId: number | string): Promise<void> {
  await client.del(botDmPersonaKey(userId));
}

function getCommandText(ctx: AnyMessageCtx): string | null {
  return isText(ctx) ? ctx.message.text.trim() : null;
}

function normalizeCommand(text: string): { command: string; payload: string } {
  const [rawCommand = "", ...rest] = text.split(/\s+/);
  const command = rawCommand.split("@")[0].toLowerCase();
  return {
    command,
    payload: rest.join(" ").trim(),
  };
}

function splitChatIdAndPersona(payload: string): {
  chatId: string | null;
  persona: string;
} {
  const [chatId = "", ...rest] = payload.split(/\s+/);
  return {
    chatId: /^-?\d+$/.test(chatId) ? chatId : null,
    persona: rest.join(" ").trim(),
  };
}

function isPrivateChat(ctx: AnyMessageCtx): boolean {
  return ctx.chat.type === "private";
}

async function canManageGroupPersona(
  ctx: AnyMessageCtx,
  chatId: string,
  ownerId: number | string,
): Promise<boolean> {
  if (String(ctx.from?.id) === String(ownerId)) {
    return true;
  }

  if (typeof ctx.from?.id !== "number") {
    return false;
  }

  try {
    const member = await bot.telegram.getChatMember(chatId, ctx.from.id);
    return member.status === "creator" || member.status === "administrator";
  } catch (error) {
    reportError("Failed to check group admin rights", error, {
      chatId,
      userId: ctx.from.id,
    });
    return false;
  }
}

const STYLE_HELP_TEXT = `Как настроить характер:

1. Личный чат с ботом:
/setbotstyle отвечай как спокойный ассистент
/mybotstyle
/resetbotstyle

2. Автоответы вместо тебя:
/setautostyle отвечай как я, коротко и дружелюбно
/myautostyle
/resetautostyle

3. Узнать ID группы:
/chatid

4. Задать стиль группы:
/setgroupstyle -1001234567890 отвечай дерзко и коротко

Посмотреть группу:
/mygroupstyle -1001234567890

Сбросить группу:
/resetgroupstyle -1001234567890`;

export async function handleOwnerPersonaCommand(
  ctx: AnyMessageCtx,
  ownerId: number | string,
): Promise<boolean> {
  const text = getCommandText(ctx);

  if (!text?.startsWith("/")) {
    return false;
  }

  const { command, payload } = normalizeCommand(text);
  const isPersonaCommand =
    command === "/setbotstyle" ||
    command === "/mybotstyle" ||
    command === "/resetbotstyle" ||
    command === "/setautostyle" ||
    command === "/myautostyle" ||
    command === "/resetautostyle" ||
    command === "/setprivatestyle" ||
    command === "/myprivatestyle" ||
    command === "/resetprivatestyle" ||
    command === "/setgroupstyle" ||
    command === "/mygroupstyle" ||
    command === "/resetgroupstyle" ||
    command === "/chatid" ||
    command === "/helpstyle";

  if (!isPersonaCommand) {
    return false;
  }

  if (command === "/chatid") {
    await safeReply(ctx, `ID этого чата: ${ctx.chat.id}`);
    return true;
  }

  if (command === "/helpstyle") {
    await safeReply(ctx, STYLE_HELP_TEXT);
    return true;
  }

  const isBotDmCommand =
    command === "/setbotstyle" ||
    command === "/mybotstyle" ||
    command === "/resetbotstyle";
  const isAutoCommand =
    command === "/setautostyle" ||
    command === "/myautostyle" ||
    command === "/resetautostyle" ||
    command === "/setprivatestyle" ||
    command === "/myprivatestyle" ||
    command === "/resetprivatestyle";

  if ((isBotDmCommand || isAutoCommand) && !isPrivateChat(ctx)) {
    await safeReply(
      ctx,
      "Эту настройку пиши в личке с ботом, чтобы не показывать характер в группе.",
    );
    return true;
  }

  const userId = ctx.from?.id;

  if (typeof userId !== "number") {
    return true;
  }

  if (command === "/setbotstyle") {
    if (!payload) {
      await safeReply(ctx, "Напиши так: /setbotstyle <характер бота в личке>");
      return true;
    }

    if (payload.length > MAX_PERSONA_LENGTH) {
      await safeReply(
        ctx,
        `Слишком длинный стиль. Лимит: ${MAX_PERSONA_LENGTH} символов.`,
      );
      return true;
    }

    await setBotDmPersona(userId, payload);
    await safeReply(ctx, "Ок, обновила стиль личного чата с ботом.");
    return true;
  }

  if (command === "/mybotstyle") {
    const persona = await getBotDmPersona(userId);
    await safeReply(
      ctx,
      persona
        ? `Стиль личного чата с ботом:\n${persona}`
        : `В личном чате с ботом используется дефолт:\n${DEFAULT_PERSON_PROMPT}`,
    );
    return true;
  }

  if (command === "/resetbotstyle") {
    await resetBotDmPersona(userId);
    await safeReply(ctx, "Ок, сбросила стиль личного чата с ботом.");
    return true;
  }

  if (command === "/setautostyle" || command === "/setprivatestyle") {
    if (!payload) {
      await safeReply(ctx, "Напиши так: /setautostyle <характер автоответов>");
      return true;
    }

    if (payload.length > MAX_PERSONA_LENGTH) {
      await safeReply(
        ctx,
        `Слишком длинный стиль. Лимит: ${MAX_PERSONA_LENGTH} символов.`,
      );
      return true;
    }

    await setAutoPersona(userId, payload);
    await safeReply(ctx, "Ок, обновила стиль автоответов.");
    return true;
  }

  if (command === "/myautostyle" || command === "/myprivatestyle") {
    const persona = await getAutoPersona(userId);
    await safeReply(
      ctx,
      persona
        ? `Стиль автоответов:\n${persona}`
        : `Для автоответов используется дефолт:\n${DEFAULT_PERSON_PROMPT}`,
    );
    return true;
  }

  if (command === "/resetautostyle" || command === "/resetprivatestyle") {
    await resetAutoPersona(userId);
    await safeReply(ctx, "Ок, сбросила стиль автоответов.");
    return true;
  }

  const { chatId, persona } = splitChatIdAndPersona(payload);

  if (!chatId) {
    await safeReply(
      ctx,
      "Нужен ID группы. Узнай его командой /chatid в группе, потом напиши сюда команду с этим ID.",
    );
    return true;
  }

  if (!(await canManageGroupPersona(ctx, chatId, ownerId))) {
    await safeReply(
      ctx,
      "Стиль группы может менять только владелец бота или администратор этой группы.",
    );
    return true;
  }

  if (command === "/setgroupstyle") {
    if (!persona) {
      await safeReply(
        ctx,
        "Напиши так: /setgroupstyle <chatId> <характер группы>",
      );
      return true;
    }

    if (persona.length > MAX_PERSONA_LENGTH) {
      await safeReply(
        ctx,
        `Слишком длинный стиль. Лимит: ${MAX_PERSONA_LENGTH} символов.`,
      );
      return true;
    }

    await setGroupPersona(chatId, persona);
    await safeReply(ctx, `Ок, обновила стиль группы ${chatId}.`);
    return true;
  }

  if (command === "/mygroupstyle") {
    const currentPersona = await getGroupPersona(chatId);
    await safeReply(
      ctx,
      currentPersona
        ? `Стиль группы ${chatId}:\n${currentPersona}`
        : `Для группы ${chatId} используется дефолт:\n${DEFAULT_PERSON_PROMPT}`,
    );
    return true;
  }

  await resetGroupPersona(chatId);
  await safeReply(ctx, `Ок, сбросила стиль группы ${chatId}.`);
  return true;
}
