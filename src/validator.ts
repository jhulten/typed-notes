import { loadConfig as loadMdbaseConfig, loadTypes } from "@callumalpass/mdbase";
import { readFrontmatter, isSuggestedValue } from "./frontmatter-editor.js";

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

/**
 * Validates that an Instance conforms to its Resolved Schema.
 *
 * Errors: missing required fields, field type mismatches, unknown type
 * Warnings: fields with `~` prefix (Suggested Values awaiting confirmation)
 */
export async function validate(
  filePath: string,
  vaultRoot: string
): Promise<ValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Load frontmatter
  const fm = await readFrontmatter(filePath);

  // Determine type
  const typeName = fm["type"];
  if (!typeName || typeof typeName !== "string") {
    errors.push(
      "Instance is missing a `type` field in frontmatter — cannot determine Resolved Schema."
    );
    return { errors, warnings };
  }

  // Load mdbase config (best-effort; fall back to defaults if none present)
  const configResult = await loadMdbaseConfig(vaultRoot);
  const mdbaseConfig = configResult.valid && configResult.config
    ? configResult.config
    : {
        spec_version: "0.2.1",
        settings: {
          extensions: [],
          exclude: [".git", "node_modules"],
          include_subfolders: true,
          types_folder: "_types",
          migrations_folder: "_types/_migrations",
          explicit_type_keys: ["type"],
          default_validation: "warn" as const,
          default_strict: false,
          id_field: "id",
          write_nulls: "omit" as const,
          write_empty_lists: true,
          write_defaults: true,
          rename_update_refs: true,
          cache_folder: ".mdbase",
        },
      };
  const types = await loadTypes(vaultRoot, mdbaseConfig);

  if (!types.valid || !types.types) {
    errors.push(`Failed to load type definitions: ${types.error?.message ?? "unknown error"}`);
    return { errors, warnings };
  }

  const typeDef = types.types.get(typeName.toLowerCase());
  if (!typeDef) {
    errors.push(
      `Type "${typeName}" was not found in \`_types/\`. Check the spelling or create the type definition.`
    );
    return { errors, warnings };
  }

  const fields = typeDef.fields ?? {};

  // Check required fields and collect Suggested Value warnings
  for (const [fieldName, fieldDef] of Object.entries(fields)) {
    const rawValue = fm[fieldName];
    const isEmpty =
      rawValue === null || rawValue === undefined || rawValue === "";

    if (fieldDef.required && isEmpty) {
      errors.push(`Required field "${fieldName}" is missing or empty.`);
      continue;
    }

    if (!isEmpty && isSuggestedValue(rawValue)) {
      warnings.push(
        `Field "${fieldName}" has a Suggested Value (${String(rawValue)}) that requires confirmation.`
      );
      continue;
    }

    // Type conformance check for non-empty, non-suggested values
    if (!isEmpty && !isSuggestedValue(rawValue)) {
      const typeError = checkFieldType(fieldName, rawValue, fieldDef.type);
      if (typeError) errors.push(typeError);
    }
  }

  return { errors, warnings };
}

function checkFieldType(
  fieldName: string,
  value: unknown,
  expectedType: string
): string | null {
  switch (expectedType) {
    case "string":
      if (typeof value !== "string")
        return `Field "${fieldName}" expected string, got ${typeof value}.`;
      break;
    case "number":
    case "integer":
      if (typeof value !== "number")
        return `Field "${fieldName}" expected number, got ${typeof value}.`;
      break;
    case "boolean":
      if (typeof value !== "boolean")
        return `Field "${fieldName}" expected boolean, got ${typeof value}.`;
      break;
    case "array":
      if (!Array.isArray(value))
        return `Field "${fieldName}" expected array, got ${typeof value}.`;
      break;
    // "link", "date", "object", and custom types: accept any non-null value
    default:
      break;
  }
  return null;
}
