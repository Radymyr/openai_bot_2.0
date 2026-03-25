import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getAIProvider } from "../src/ai/index.js";
import {
  addToContext,
  getContext,
  type ContextMessage,
} from "../src/addNewContext.js";
import { reportError } from "../src/lib/error-handler.js";
import { DEFAULT_PERSON_PROMPT } from "../src/utils.js";

const API_KEY = process.env.AI_ENDPOINT_KEY;

const getAuthKey = (req: VercelRequest): string | null => {
  const headerKey = req.headers["x-api-key"];
  if (typeof headerKey === "string" && headerKey.length > 0) return headerKey;

  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    return auth.slice("Bearer ".length);
  }

  return null;
};

export default async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  if (API_KEY) {
    const providedKey = getAuthKey(req);
    if (!providedKey || providedKey !== API_KEY) {
      return res.status(401).json({ error: "Unauthorized" });
    }
  }

  const userId = req.body?.userId;
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const prompt =
    typeof req.body?.prompt === "string" && req.body.prompt.trim().length > 0
      ? req.body.prompt.trim()
      : DEFAULT_PERSON_PROMPT;
  const parseMode =
    typeof req.body?.parseMode === "string" ? req.body.parseMode : undefined;

  if (!userId || !text) {
    return res.status(400).json({ error: "userId and text are required" });
  }

  try {
    const message: ContextMessage = {
      role: "user",
      content: text,
    };

    let context = await getContext(userId);
    if (!context.some((msg) => msg.role === "system")) {
      context = [{ role: "system", content: prompt }, ...context];
    }

    const messages: ContextMessage[] = [...context, message];
    const answerContent = await getAIProvider().complete(messages);

    if (!answerContent) {
      return res.status(200).json({ ok: true, text: "" });
    }

    const answer: ContextMessage = {
      role: "assistant",
      content: answerContent,
    };

    await addToContext(message, userId, answer);

    return res.status(200).json({
      ok: true,
      text: answerContent,
      ...(parseMode ? { parseMode } : {}),
    });
  } catch (error) {
    reportError("AI endpoint error", error);
    return res.status(500).json({ error: "AI endpoint failed" });
  }
};
