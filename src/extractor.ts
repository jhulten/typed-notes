import { readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { loadConfig as loadMdbaseConfig, loadTypes, getType } from "@callumalpass/mdbase";
import type { MdbaseConfig } from "@callumalpass/mdbase";
import matter from "gray-matter";
import type { LLMClient } from "./llm-client.js";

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

export interface ExtractOptions {
  /** If provided, skips LLM type inference and uses this type directly. */
  type?: string;
  /** Output directory for the new instance file. Defaults to same dir as source. */
  outputDir?: string;
}

export interface ExtractPreview {
  /** Proposed title (filename without extension) for the new instance */
  title: string;
  /** Inferred type name */
  typeName: string;
  /** All proposed field values (including ~ prefixed Suggested Values) */
  fields: Record<string, unknown>;
  /** The preview rendered as a markdown string */
  markdown: string;
}

export interface ExtractResult {
  /** Path to the newly written instance file */
  newInstancePath: string;
  /** Path to the rewritten source note */
  sourcePath: string;
}

const TYPE_INFERENCE_SYSTEM_PROMPT = `You are a knowledge extraction assistant. Given a markdown note body and a list of available types, identify the most prominent entity embedded in the note and infer its type.

Respond ONLY with a JSON object:
{
  "entityName": "<the entity's name, suitable as a filename>",
  "typeName": "<one of the available type names>",
  "confidence": "high" | "medium" | "low"
}

You MUST choose a type from the provided list. Do not invent types.`;

const FIELD_INFERENCE_SYSTEM_PROMPT = `You are a knowledge extraction assistant. Given a markdown note body and a list of fields from a typed schema, infer values for each field from the note content.

Respond ONLY with a JSON object where:
- Keys are field names
- Values are inferred values
- If you are confident, provide the value as-is
- If you are uncertain, prefix the string value with "~" (e.g., "~Technology")
- If you cannot infer a value, use null`;

/**
 * Extracts an entity embedded in a note body into a new typed Instance.
 *
 * Steps:
 * 1. Infer entity type (or use --type option)
 * 2. Infer field values via LLM
 * 3. Build a preview string
 * 4. On confirmation, write the new instance and rewrite the source note
 */
export async function buildExtractPreview(
  filePath: string,
  vaultRoot: string,
  llmClient: LLMClient,
  options: ExtractOptions = {}
): Promise<ExtractPreview> {
  const raw = await readFile(filePath, "utf8");
  const parsed = matter(raw);
  const body = parsed.content.trim();

  const configResult = await loadMdbaseConfig(vaultRoot);
  const mdbaseConfig =
    configResult.valid && configResult.config
      ? configResult.config
      : DEFAULT_MDBASE_CONFIG;

  const typesResult = await loadTypes(vaultRoot, mdbaseConfig);
  if (!typesResult.valid || !typesResult.types) {
    throw new Error(
      `Failed to load type definitions: ${typesResult.error?.message ?? "unknown error"}`
    );
  }

  const availableTypes = Array.from(typesResult.types.keys());

  let typeName: string;
  let entityName: string;

  if (options.type) {
    // --type provided: skip LLM type inference
    typeName = options.type.toLowerCase();
    if (!typesResult.types.has(typeName)) {
      throw new Error(
        `Type "${options.type}" was not found in \`_types/\`. Available types: ${availableTypes.join(", ")}`
      );
    }
    // Still need an entity name — infer it from the note title or body
    entityName = inferEntityNameFromBody(body, filePath);
  } else {
    // LLM type inference
    const typeList = availableTypes.join(", ");
    const inferResponse = (await llmClient.complete(
      TYPE_INFERENCE_SYSTEM_PROMPT,
      `Note body:\n${body}\n\nAvailable types: ${typeList}`
    )) as { entityName?: string; typeName?: string };

    entityName = inferResponse.entityName ?? "extracted-entity";
    typeName = (inferResponse.typeName ?? "").toLowerCase();

    if (!typesResult.types.has(typeName)) {
      throw new Error(
        `LLM suggested type "${inferResponse.typeName ?? ""}" which was not found in \`_types/\`. ` +
          `Available types: ${availableTypes.join(", ")}`
      );
    }
  }

  // Get full resolved schema for the type
  const typeResult = await getType(vaultRoot, mdbaseConfig, typeName);
  if (!typeResult.valid || !typeResult.type) {
    throw new Error(`Failed to resolve type "${typeName}": ${typeResult.error?.message ?? "unknown error"}`);
  }

  const fields = typeResult.type.fields ?? {};
  const fieldList = Object.entries(fields)
    .map(([k, v]) => `- ${k} (type: ${v.type})`)
    .join("\n");

  // LLM field inference
  const fieldResponse = (await llmClient.complete(
    FIELD_INFERENCE_SYSTEM_PROMPT,
    `Note body:\n${body}\n\nEntity to extract: ${entityName}\n\nFields to fill:\n${fieldList}`
  )) as Record<string, unknown>;

  // Build proposed fields (all schema fields, LLM-filled where possible)
  const proposedFields: Record<string, unknown> = { type: typeName };
  for (const key of Object.keys(fields)) {
    proposedFields[key] = fieldResponse[key] ?? null;
  }

  // Build preview markdown
  const fmLines = Object.entries(proposedFields)
    .map(([k, v]) => {
      if (v === null) return `${k}: `;
      if (typeof v === "string") return `${k}: "${v}"`;
      return `${k}: ${String(v)}`;
    })
    .join("\n");
  const previewMarkdown = `---\n${fmLines}\n---\n\n# ${entityName}\n`;

  return {
    title: entityName,
    typeName,
    fields: proposedFields,
    markdown: previewMarkdown,
  };
}

/**
 * Writes the new instance and rewrites the source note prose to a wikilink.
 * Call this after the user has confirmed the preview.
 */
export async function commitExtraction(
  filePath: string,
  preview: ExtractPreview,
  options: ExtractOptions = {}
): Promise<ExtractResult> {
  const outputDir = options.outputDir ?? dirname(filePath);
  const sanitizedTitle = preview.title.replace(/[/\\:*?"<>|]/g, "-");
  const newInstancePath = join(outputDir, `${sanitizedTitle}.md`);

  // Write the new instance
  await writeFile(newInstancePath, preview.markdown, "utf8");

  // Rewrite source note: replace first occurrence of entity name with wikilink
  const raw = await readFile(filePath, "utf8");
  const parsed = matter(raw);
  const wikilink = `[[${sanitizedTitle}]]`;
  // Replace the first prose mention of the entity name (case-insensitive)
  const escapedTitle = preview.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rewritten = parsed.content.replace(
    new RegExp(`(?<![\\[])${escapedTitle}(?![\\]])`, "i"),
    wikilink
  );
  const newRaw = matter.stringify(rewritten, parsed.data);
  await writeFile(filePath, newRaw, "utf8");

  return { newInstancePath, sourcePath: filePath };
}

function inferEntityNameFromBody(body: string, filePath: string): string {
  // Try first H1 heading in the body
  const h1Match = /^#\s+(.+)$/m.exec(body);
  if (h1Match?.[1]) return h1Match[1].trim();
  // Fall back to source filename (without extension)
  return filePath.split("/").pop()?.replace(/\.md$/, "") ?? "extracted-entity";
}
