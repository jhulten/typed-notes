import { loadConfig as loadMdbaseConfig, getType } from "@callumalpass/mdbase";
import type { MdbaseConfig } from "@callumalpass/mdbase";
import type { LLMClient } from "./llm-client.js";
import { readFrontmatter, writeFieldValue } from "./frontmatter-editor.js";
import { readFile } from "node:fs/promises";
import matter from "gray-matter";

const DEFAULT_MDBASE_CONFIG: MdbaseConfig = {
  spec_version: "0.2.1",
  settings: {
    extensions: [],
    exclude: [".git", "node_modules"],
    include_subfolders: true,
    types_folder: "_types",
    migrations_folder: "_types/_migrations",
    explicit_type_keys: ["type"],
    default_validation: "warn",
    default_strict: false,
    id_field: "id",
    write_nulls: "omit",
    write_empty_lists: true,
    write_defaults: true,
    rename_update_refs: true,
    cache_folder: ".mdbase",
  },
};

export interface FleshResult {
  written: string[];
  skipped: string[];
}

const SYSTEM_PROMPT = `You are a knowledge assistant. Given a markdown note body and a list of empty fields from a typed schema, infer the best value for each field from the note content.

Respond ONLY with a JSON object where:
- Keys are field names
- Values are inferred values
- If you are confident, provide the value as-is
- If you are uncertain, prefix the value string with "~" (e.g., "~Technology")
- If you cannot infer a value, use null

Example response: {"name": "Acme Corp", "sector": "~Technology", "founded": null}`;

/**
 * Flesher — LLM-assisted Field inference for Instance frontmatter.
 * Identifies empty Fields from the Resolved Schema, constructs a prompt,
 * and writes inferred values. Uses ~ prefix for uncertain values.
 * Never overwrites non-empty Fields.
 */
export async function flesh(
  filePath: string,
  vaultRoot: string,
  llmClient: LLMClient
): Promise<FleshResult> {
  const fm = await readFrontmatter(filePath);

  const typeName = fm["type"];
  if (!typeName || typeof typeName !== "string") {
    throw new Error(
      `Instance at "${filePath}" is missing a \`type\` field in frontmatter.`
    );
  }

  const configResult = await loadMdbaseConfig(vaultRoot);
  const mdbaseConfig =
    configResult.valid && configResult.config
      ? configResult.config
      : DEFAULT_MDBASE_CONFIG;

  const typeResult = await getType(vaultRoot, mdbaseConfig, typeName);
  if (!typeResult.valid || !typeResult.type) {
    throw new Error(
      `Type "${typeName}" not found: ${typeResult.error?.message ?? "unknown error"}`
    );
  }

  const fields = typeResult.type.fields ?? {};

  // Find empty fields (null, undefined, or empty string)
  const emptyFields = Object.entries(fields)
    .filter(([key]) => {
      const v = fm[key];
      return v === null || v === undefined || v === "";
    })
    .map(([key, def]) => ({ key, type: def.type }));

  if (emptyFields.length === 0) {
    return { written: [], skipped: [] };
  }

  // Read note body
  const raw = await readFile(filePath, "utf8");
  const parsed = matter(raw);
  const body = parsed.content.trim();

  // Build prompt
  const fieldList = emptyFields
    .map(({ key, type }) => `- ${key} (type: ${type})`)
    .join("\n");
  const userContent = `Note body:\n${body}\n\nEmpty fields to fill:\n${fieldList}`;

  // Call LLM
  const response = (await llmClient.complete(SYSTEM_PROMPT, userContent)) as Record<string, unknown>;

  // Write values back — only for empty fields, never overwrite
  const written: string[] = [];
  const skipped: string[] = [];

  for (const { key } of emptyFields) {
    const value = response[key];
    if (value === null || value === undefined) {
      skipped.push(key);
      continue;
    }
    await writeFieldValue(filePath, key, value);
    written.push(key);
  }

  return { written, skipped };
}
