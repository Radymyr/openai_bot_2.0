import { modelsWithinBudget } from "../../bot-resilience.js";
import type { ContextMessage } from "../../addNewContext.js";
import {
  GEMINI_FALLBACK_MODELS,
  GEMINI_MODEL,
} from "../../config/runtime.js";
import { AIProviderError, type AIProvider } from "../types.js";

interface GeminiPart {
  text?: string;
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiCandidate {
  content?: {
    parts?: GeminiPart[];
  };
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
}

const GEMINI_API_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/models";




export class GeminiProvider implements AIProvider {
  private readonly apiKey: string;

  constructor(apiKey: string | undefined) {
    if (!apiKey) {
      throw new AIProviderError("GEMINI_API_KEY is missing");
    }

    this.apiKey = apiKey;
  }

  async complete(messages: ContextMessage[]): Promise<string | null> {
    const system = this.extractSystemInstruction(messages);
    const contents = this.toGeminiContents(messages);
    return modelsWithinBudget([GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS],
      (model, signal) => this.fetchCompletion(GEMINI_API_BASE_URL + "/" + model + ":generateContent", system, contents, signal));
  }

  private async fetchCompletion(
    url: string,
    systemInstruction: string,
    contents: GeminiContent[],
    signal: AbortSignal,
  ): Promise<string | null> {
    const response = await fetch(url, {
      signal,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        contents,
        ...(systemInstruction
          ? {
              systemInstruction: {
                parts: [{ text: systemInstruction }],
              },
            }
          : {}),
        generationConfig: {
          maxOutputTokens: 1024,
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new AIProviderError(
        `Gemini completion failed: ${errorText || response.statusText}`,
        response.status,
      );
    }

    const data = (await response.json()) as GeminiResponse;
    return (
      data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? "")
        .join("")
        .trim() || null
    );
  }





  private extractSystemInstruction(messages: ContextMessage[]): string {
    return messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
  }

  private toGeminiContents(messages: ContextMessage[]): GeminiContent[] {
    return messages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      }));
  }
}
