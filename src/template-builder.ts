import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig as loadMdbaseConfig, loadTypes } from "@callumalpass/mdbase";
import type { MdbaseConfig } from "@callumalpass/mdbase";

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

/**
 * Generates Obsidian Templater markdown files from Type Definitions.
 * Each Type gets a file at `<outputDir>/<TypeName>.md` with all Fields
 * from the Resolved Schema as empty frontmatter keys, in parent-first order.
 *
 * No LLM dependency. Idempotent.
 */
export async function buildTemplates(
  vaultRoot: string,
  outputDir: string
): Promise<{ generated: string[] }> {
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

  await mkdir(outputDir, { recursive: true });

  const generated: string[] = [];

  for (const [typeName, typeDef] of typesResult.types) {
    const fields = typeDef.fields ?? {};
    const fieldLines = Object.keys(fields).map((key) => `${key}: `);

    const template = [
      "---",
      `type: ${typeName}`,
      ...fieldLines,
      "---",
      "",
      `<!-- ${typeDef.description ?? typeName} template -->`,
      "",
    ].join("\n");

    const outPath = join(outputDir, `${typeName}.md`);
    await writeFile(outPath, template, "utf8");
    generated.push(outPath);
  }

  return { generated };
}
