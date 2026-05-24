import { readFile, writeFile } from "node:fs/promises";
import matter from "gray-matter";
import type { FieldDefinition } from "@callumalpass/mdbase";

/**
 * All frontmatter I/O for TypedNotes instances.
 * This is the only module that touches the filesystem representation of an Instance.
 */

/** Returns the parsed frontmatter of a markdown file. */
export async function readFrontmatter(
  filePath: string
): Promise<Record<string, unknown>> {
  const raw = await readFile(filePath, "utf8");
  const parsed = matter(raw);
  return parsed.data as Record<string, unknown>;
}

/**
 * Injects empty keys for each field that is not already present in the frontmatter.
 * Never overwrites existing values.
 */
export async function injectMissingKeys(
  filePath: string,
  fields: Record<string, FieldDefinition>
): Promise<void> {
  const raw = await readFile(filePath, "utf8");
  const parsed = matter(raw);
  const data = parsed.data as Record<string, unknown>;

  let changed = false;
  for (const key of Object.keys(fields)) {
    if (!(key in data)) {
      data[key] = null;
      changed = true;
    }
  }

  if (!changed) return;

  const output = matter.stringify(parsed.content, data);
  await writeFile(filePath, output, "utf8");
}

/**
 * Writes a single key value to the frontmatter.
 * Never overwrites a non-empty existing value.
 * Pass force=true to overwrite (used only internally by Flesher when re-fleshing).
 */
export async function writeFieldValue(
  filePath: string,
  key: string,
  value: unknown,
  { force = false }: { force?: boolean } = {}
): Promise<void> {
  const raw = await readFile(filePath, "utf8");
  const parsed = matter(raw);
  const data = parsed.data as Record<string, unknown>;

  const existing = data[key];
  if (!force && existing !== null && existing !== undefined && existing !== "") {
    return; // Never overwrite non-empty values
  }

  data[key] = value;
  const output = matter.stringify(parsed.content, data);
  await writeFile(filePath, output, "utf8");
}

/**
 * Returns true if the value is a Suggested Value (has a `~` prefix).
 */
export function isSuggestedValue(value: unknown): boolean {
  return typeof value === "string" && value.startsWith("~");
}
