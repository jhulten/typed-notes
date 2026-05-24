#!/usr/bin/env node
/**
 * cli.ts — thin Node.js CLI entry point.
 * Maps subcommands to modules. Contains no business logic.
 * This is the only Node.js-specific surface in the package.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { LLMClient } from "./llm-client.js";
import { injectMissingKeys } from "./frontmatter-editor.js";
import { validate } from "./validator.js";
import { buildTemplates } from "./template-builder.js";
import { flesh } from "./flesher.js";
import { buildExtractPreview, commitExtraction } from "./extractor.js";
import { loadConfig as loadMdbaseConfig, getType } from "@callumalpass/mdbase";
import type { MdbaseConfig } from "@callumalpass/mdbase";
import { createInterface } from "node:readline";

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

// ── Argument parsing ──────────────────────────────────────────────────────────

interface ParsedArgs {
  subcommand: string;
  filePath: string | undefined;
  type: string | undefined;
  json: boolean;
  vaultRoot: string;
  templatesDir: string | undefined;
}

function parseArgs(argv: string[]): ParsedArgs {
  const args = argv.slice(2); // strip node + script
  const subcommand = args[0] ?? "";
  let filePath: string | undefined;
  let type: string | undefined;
  let json = false;
  let vaultRoot = process.cwd();
  let templatesDir: string | undefined;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (!arg) continue;
    if (arg === "--json") {
      json = true;
    } else if (arg === "--type" && i + 1 < args.length) {
      type = args[++i];
    } else if (arg === "--vault-root" && i + 1 < args.length) {
      const next = args[++i];
      if (next) vaultRoot = next;
    } else if (arg === "--templates-dir" && i + 1 < args.length) {
      templatesDir = args[++i];
    } else if (!arg.startsWith("--")) {
      filePath = resolve(arg);
    }
  }

  return { subcommand, filePath, type, json, vaultRoot: resolve(vaultRoot), templatesDir };
}

// ── Output helpers ────────────────────────────────────────────────────────────

function out(msg: string): void {
  process.stdout.write(msg + "\n");
}

function err(msg: string): void {
  process.stderr.write(msg + "\n");
}

function outJson(data: unknown): void {
  out(JSON.stringify(data, null, 2));
}

function fail(msg: string, json: boolean): never {
  if (json) {
    outJson({ error: msg });
  } else {
    err(`Error: ${msg}`);
  }
  process.exit(1);
}

// ── Interactive prompt ────────────────────────────────────────────────────────

async function confirm(prompt: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`${prompt} [y/N] `, (answer: string) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === "y");
    });
  });
}

// ── Subcommands ───────────────────────────────────────────────────────────────

async function cmdScaffold(args: ParsedArgs): Promise<void> {
  if (!args.filePath) fail("scaffold requires a file path", args.json);

  const configResult = await loadMdbaseConfig(args.vaultRoot);
  const mdbaseConfig =
    configResult.valid && configResult.config
      ? configResult.config
      : DEFAULT_MDBASE_CONFIG;

  // Get the type declared in the instance
  const raw = await readFile(args.filePath, "utf8");
  const { default: matter } = await import("gray-matter");
  const fm = matter(raw).data as Record<string, unknown>;
  const typeName = fm["type"];
  if (!typeName || typeof typeName !== "string") {
    fail("Instance is missing a `type` field in frontmatter.", args.json);
  }

  const typeResult = await getType(args.vaultRoot, mdbaseConfig, typeName);
  if (!typeResult.valid || !typeResult.type) {
    fail(
      `Type "${typeName}" not found: ${typeResult.error?.message ?? "unknown error"}`,
      args.json
    );
  }

  const fields = typeResult.type.fields ?? {};
  await injectMissingKeys(args.filePath, fields);

  if (args.json) {
    outJson({ ok: true, file: args.filePath, fieldsInjected: Object.keys(fields) });
  } else {
    out(`Scaffolded: ${args.filePath}`);
  }
}

async function cmdFlesh(args: ParsedArgs): Promise<void> {
  if (!args.filePath) fail("flesh requires a file path", args.json);

  let llmConfig;
  try {
    llmConfig = await loadConfig(args.vaultRoot);
  } catch (e) {
    fail(String(e instanceof Error ? e.message : e), args.json);
  }

  const llm = new LLMClient(llmConfig);
  const result = await flesh(args.filePath, args.vaultRoot, llm);

  if (args.json) {
    outJson({ ok: true, ...result });
  } else {
    out(`Fleshed: ${args.filePath}`);
    if (result.written.length > 0) out(`  Written: ${result.written.join(", ")}`);
    if (result.skipped.length > 0) out(`  Skipped (no inference): ${result.skipped.join(", ")}`);
  }
}

async function cmdValidate(args: ParsedArgs): Promise<void> {
  if (!args.filePath) fail("validate requires a file path", args.json);

  const result = await validate(args.filePath, args.vaultRoot);
  const hasErrors = result.errors.length > 0;
  const hasWarnings = result.warnings.length > 0;

  if (args.json) {
    outJson({ ok: !hasErrors, ...result });
  } else {
    if (!hasErrors && !hasWarnings) {
      out(`✓ ${args.filePath} is valid.`);
    }
    for (const e of result.errors) err(`  error: ${e}`);
    for (const w of result.warnings) out(`  warn:  ${w}`);
  }

  if (hasErrors) process.exit(1);
}

async function cmdBuildTemplates(args: ParsedArgs): Promise<void> {
  const outputDir = args.templatesDir ?? resolve(args.vaultRoot, "templates");
  const { generated } = await buildTemplates(args.vaultRoot, outputDir);

  if (args.json) {
    outJson({ ok: true, generated });
  } else {
    out(`Generated ${generated.length} template(s) in ${outputDir}`);
    for (const p of generated) out(`  ${p}`);
  }
}

async function cmdExtract(args: ParsedArgs): Promise<void> {
  if (!args.filePath) fail("extract requires a file path", args.json);

  let llmConfig;
  try {
    llmConfig = await loadConfig(args.vaultRoot);
  } catch (e) {
    fail(String(e instanceof Error ? e.message : e), args.json);
  }

  const llm = new LLMClient(llmConfig);
  const extractOpts = args.type !== undefined ? { type: args.type } : {};
  const preview = await buildExtractPreview(args.filePath, args.vaultRoot, llm, extractOpts);

  if (args.json) {
    // In JSON mode, output the preview and exit (no interactive confirm)
    outJson({ ok: true, preview });
    return;
  }

  // Interactive: show preview and ask to confirm
  out("\n─── Proposed new Instance ───────────────────────────────────────────");
  out(preview.markdown);
  out("─────────────────────────────────────────────────────────────────────\n");

  const confirmed = await confirm("Write this instance and rewrite the source note?");
  if (!confirmed) {
    out("Aborted. No files written.");
    return;
  }

  const result = await commitExtraction(args.filePath, preview);
  out(`Created: ${result.newInstancePath}`);
  out(`Updated: ${result.sourcePath}`);
}

// ── Main ──────────────────────────────────────────────────────────────────────

const args = parseArgs(process.argv);

try {
  switch (args.subcommand) {
    case "scaffold":
      await cmdScaffold(args);
      break;
    case "flesh":
      await cmdFlesh(args);
      break;
    case "validate":
      await cmdValidate(args);
      break;
    case "build-templates":
      await cmdBuildTemplates(args);
      break;
    case "extract":
      await cmdExtract(args);
      break;
    default:
      err(
        `Unknown subcommand: "${args.subcommand}"\n` +
          `Usage: typed-notes <scaffold|flesh|validate|build-templates|extract> [file] [options]\n` +
          `Options:\n` +
          `  --type <name>         Force a specific type (extract only)\n` +
          `  --json                Machine-readable JSON output\n` +
          `  --vault-root <path>   Path to vault root (default: cwd)\n` +
          `  --templates-dir <p>   Output dir for templates (build-templates only)`
      );
      process.exit(1);
  }
} catch (e) {
  fail(String(e instanceof Error ? e.message : e), args.json);
}
