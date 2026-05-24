import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate } from "../validator.js";

let tmpDir: string;

// Helpers to build a minimal vault fixture
async function makeVault(): Promise<string> {
  const vaultRoot = await mkdtemp(join(tmpdir(), "typed-notes-validator-"));
  await mkdir(join(vaultRoot, "_types"), { recursive: true });
  return vaultRoot;
}

async function writeType(
  vaultRoot: string,
  name: string,
  fields: Record<string, unknown>,
  extendsType?: string
): Promise<void> {
  const fm: Record<string, unknown> = { name, fields };
  if (extendsType) fm["extends"] = extendsType;
  const content = [
    "---",
    `name: ${name}`,
    extendsType ? `extends: ${extendsType}` : null,
    "fields:",
    ...Object.entries(fields).map(([k, v]) => {
      const fv = v as Record<string, unknown>;
      const req = fv["required"] ? "\n    required: true" : "";
      return `  ${k}:\n    type: ${fv["type"] as string}${req}`;
    }),
    "---",
    "",
  ]
    .filter((l) => l !== null)
    .join("\n");
  await writeFile(join(vaultRoot, "_types", `${name}.md`), content, "utf8");
}

async function writeInstance(
  vaultRoot: string,
  name: string,
  frontmatter: Record<string, unknown>,
  body = ""
): Promise<string> {
  // Serialize values as YAML-safe strings. Strings are quoted; null stays null.
  const lines = ["---"];
  for (const [k, v] of Object.entries(frontmatter)) {
    if (v === null || v === undefined) {
      lines.push(`${k}: null`);
    } else if (typeof v === "string") {
      // Use YAML block-safe quoting: wrap in double quotes, escape internals
      lines.push(`${k}: "${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
    } else {
      lines.push(`${k}: ${String(v)}`);
    }
  }
  lines.push("---", "", body);
  const filePath = join(vaultRoot, `${name}.md`);
  await writeFile(filePath, lines.join("\n"), "utf8");
  return filePath;
}

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "typed-notes-validator-root-"));
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
});

describe("validate", () => {
  it("returns error for missing required field", async () => {
    const vault = await makeVault();
    await writeType(vault, "company", {
      name: { type: "string", required: true },
      sector: { type: "string" },
    });
    const file = await writeInstance(vault, "acme", {
      type: "company",
      sector: "Tech",
    });
    const result = await validate(file, vault);
    expect(result.errors.some((e) => e.includes('"name"'))).toBe(true);
  });

  it("returns type mismatch error", async () => {
    const vault = await makeVault();
    await writeType(vault, "company", {
      headcount: { type: "number", required: true },
    });
    // Write headcount as a string to force a type mismatch
    const filePath = join(vault, "acme.md");
    await writeFile(filePath, "---\ntype: company\nheadcount: not-a-number\n---\n", "utf8");
    const result = await validate(filePath, vault);
    expect(result.errors.some((e) => e.includes("headcount"))).toBe(true);
  });

  it("returns warning for Suggested Value", async () => {
    const vault = await makeVault();
    await writeType(vault, "company", {
      sector: { type: "string" },
    });
    const file = await writeInstance(vault, "acme", {
      type: "company",
      sector: "~Technology",
    });
    const result = await validate(file, vault);
    expect(result.warnings.some((w) => w.includes("sector"))).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("returns no errors for a fully valid instance", async () => {
    const vault = await makeVault();
    await writeType(vault, "company", {
      name: { type: "string", required: true },
      sector: { type: "string" },
    });
    const file = await writeInstance(vault, "acme", {
      type: "company",
      name: "Acme Corp",
      sector: "Technology",
    });
    const result = await validate(file, vault);
    expect(result.errors).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  it("returns clear error when type is not found in _types/", async () => {
    const vault = await makeVault();
    const file = await writeInstance(vault, "acme", {
      type: "nonexistent",
    });
    const result = await validate(file, vault);
    expect(result.errors.some((e) => e.includes("nonexistent"))).toBe(true);
  });

  it("returns error when type field is missing", async () => {
    const vault = await makeVault();
    const file = await writeInstance(vault, "acme", { name: "Acme" });
    const result = await validate(file, vault);
    expect(result.errors.some((e) => e.includes("`type`"))).toBe(true);
  });
});
