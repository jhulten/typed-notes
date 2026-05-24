import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface LLMConfig {
  endpoint: string;
  model: string;
  apiKey: string;
}

const CONFIG_FILE = "typed-notes.config.json";

/**
 * Reads LLM configuration from `typed-notes.config.json` at the vault root,
 * with environment variable overrides.
 *
 * Environment variables:
 *   TYPED_NOTES_LLM_ENDPOINT  — overrides config.endpoint
 *   TYPED_NOTES_LLM_MODEL     — overrides config.model
 *   TYPED_NOTES_LLM_API_KEY   — overrides config.apiKey
 *
 * Throws if any required field is missing after applying overrides.
 */
export async function loadConfig(vaultRoot: string): Promise<LLMConfig> {
  let fileConfig: Partial<LLMConfig> = {};

  try {
    const raw = await readFile(join(vaultRoot, CONFIG_FILE), "utf8");
    fileConfig = JSON.parse(raw) as Partial<LLMConfig>;
  } catch {
    // Config file missing or unreadable — env vars may still supply all values
  }

  const endpoint =
    process.env["TYPED_NOTES_LLM_ENDPOINT"] ?? fileConfig.endpoint;
  const model = process.env["TYPED_NOTES_LLM_MODEL"] ?? fileConfig.model;
  const apiKey = process.env["TYPED_NOTES_LLM_API_KEY"] ?? fileConfig.apiKey;

  const missing: string[] = [];
  if (!endpoint) missing.push("endpoint");
  if (!model) missing.push("model");
  if (!apiKey) missing.push("apiKey");

  if (missing.length > 0) {
    throw new Error(
      `LLM configuration is missing required fields: ${missing.join(", ")}. ` +
        `Provide them in ${CONFIG_FILE} or via environment variables ` +
        `TYPED_NOTES_LLM_ENDPOINT, TYPED_NOTES_LLM_MODEL, TYPED_NOTES_LLM_API_KEY.`
    );
  }

  return { endpoint: endpoint!, model: model!, apiKey: apiKey! };
}
