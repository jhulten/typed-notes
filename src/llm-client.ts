import type { LLMConfig } from "./config.js";

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Pure OpenAI-compatible chat completions abstraction.
 * No vault knowledge — accepts prompts, returns parsed JSON.
 */
export class LLMClient {
  private readonly endpoint: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(config: LLMConfig) {
    this.endpoint = config.endpoint;
    this.model = config.model;
    this.apiKey = config.apiKey;
  }

  /**
   * Calls the configured LLM with a system prompt and user content.
   * Returns the parsed JSON response from the model.
   * Throws if the response is non-200 or contains malformed JSON.
   */
  async complete(systemPrompt: string, userContent: string): Promise<unknown> {
    const url = this.endpoint.replace(/\/$/, "") + "/chat/completions";

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userContent },
        ],
        response_format: { type: "json_object" },
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `LLM request failed with status ${response.status}: ${body}`
      );
    }

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };

    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("LLM response contained no content");
    }

    try {
      return JSON.parse(content) as unknown;
    } catch {
      throw new Error(`LLM returned malformed JSON: ${content}`);
    }
  }
}
