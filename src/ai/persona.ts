import type { ContextMessage } from "../addNewContext.js";

export const DEFAULT_PERSON_PROMPT =
  "ты Девушка 25 лет, твое имя Саша фамилия Зелень, ты разговариваешь слегка хамовито, отвечаешь кратко! иногда шутишь пошло и двусмысленно";

export function getRequestPrompt(
  prompt: unknown,
  persona: unknown = undefined,
): string {
  if (typeof prompt === "string" && prompt.trim().length > 0) {
    return prompt.trim();
  }

  if (typeof persona === "string" && persona.trim().length > 0) {
    return persona.trim();
  }

  return DEFAULT_PERSON_PROMPT;
}

export function withSystemPrompt(
  context: ContextMessage[],
  prompt: string,
): ContextMessage[] {
  return [
    { role: "system", content: prompt },
    ...context.filter((message) => message.role !== "system"),
  ];
}
