import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import matter from "gray-matter";
import { buildTemplates } from "../template-builder.js";

let vaultRoot: string;
let outputDir: string;

async function writeType(
  vault: string,
  name: string,
  fields: Record<string, unknown>,
  extendsType?: string
): Promise<void> {
  const lines = [
    "---",
    `name: ${name}`,
    extendsType ? `extends: ${extendsType}` : null,
    "fields:",
    ...Object.entries(fields).map(([k, v]) => {
      const fv = v as Record<string, unknown>;
      return `  ${k}:\n    type: ${fv["type"] as string}`;
    }),
    "---",
    "",
  ]
    .filter((l) => l !== null)
    .join("\n");
  await writeFile(join(vault, "_types", `${name}.md`), lines, "utf8");
}

beforeEach(async () => {
  vaultRoot = await mkdtemp(join(tmpdir(), "typed-notes-tb-"));
  outputDir = join(vaultRoot, "templates");
  await mkdir(join(vaultRoot, "_types"), { recursive: true });
});

afterEach(async () => {
  await rm(vaultRoot, { recursive: true, force: true });
});

describe("buildTemplates", () => {
  it("generates a template file for each Type", async () => {
    await writeType(vaultRoot, "company", {
      name: { type: "string" },
      sector: { type: "string" },
    });
    const { generated } = await buildTemplates(vaultRoot, outputDir);
    expect(generated).toHaveLength(1);
    expect(generated[0]).toContain("company");
  });

  it("template contains all Fields as empty frontmatter keys", async () => {
    await writeType(vaultRoot, "company", {
      name: { type: "string" },
      sector: { type: "string" },
    });
    await buildTemplates(vaultRoot, outputDir);
    const raw = await readFile(join(outputDir, "company.md"), "utf8");
    const fm = matter(raw).data as Record<string, unknown>;
    expect("name" in fm).toBe(true);
    expect("sector" in fm).toBe(true);
    expect("type" in fm).toBe(true);
  });

  it("child type template includes inherited parent Fields (parent-first)", async () => {
    await writeType(vaultRoot, "entity", {
      id: { type: "string" },
    });
    await writeType(vaultRoot, "organization", { location: { type: "string" } }, "entity");
    await writeType(vaultRoot, "company", { sector: { type: "string" } }, "organization");

    await buildTemplates(vaultRoot, outputDir);
    const raw = await readFile(join(outputDir, "company.md"), "utf8");
    const fm = matter(raw).data as Record<string, unknown>;

    // All three levels of fields should appear
    expect("id" in fm).toBe(true);
    expect("location" in fm).toBe(true);
    expect("sector" in fm).toBe(true);

    // Fields should appear in parent-first order in the raw file
    const idIdx = raw.indexOf("id:");
    const locationIdx = raw.indexOf("location:");
    const sectorIdx = raw.indexOf("sector:");
    expect(idIdx).toBeLessThan(locationIdx);
    expect(locationIdx).toBeLessThan(sectorIdx);
  });

  it("is idempotent — running twice produces identical files", async () => {
    await writeType(vaultRoot, "company", {
      name: { type: "string" },
    });
    await buildTemplates(vaultRoot, outputDir);
    const first = await readFile(join(outputDir, "company.md"), "utf8");
    await buildTemplates(vaultRoot, outputDir);
    const second = await readFile(join(outputDir, "company.md"), "utf8");
    expect(first).toBe(second);
  });
});
