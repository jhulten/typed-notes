import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import matter from "gray-matter";
import { buildExtractPreview, commitExtraction } from "../extractor.js";
import type { LLMClient } from "../llm-client.js";

function mockLLM(responses: unknown[]): LLMClient {
  let callCount = 0;
  return {
    complete: async () => responses[callCount++],
  } as unknown as LLMClient;
}

async function makeVault(): Promise<string> {
  const vaultRoot = await mkdtemp(join(tmpdir(), "typed-notes-extractor-"));
  await mkdir(join(vaultRoot, "_types"), { recursive: true });
  return vaultRoot;
}

async function writeType(vault: string, name: string, fields: Record<string, unknown>): Promise<void> {
  const lines = [
    "---",
    `name: ${name}`,
    "fields:",
    ...Object.entries(fields).map(([k, v]) => {
      const fv = v as Record<string, unknown>;
      return `  ${k}:\n    type: ${fv["type"] as string}`;
    }),
    "---",
    "",
  ].join("\n");
  await writeFile(join(vault, "_types", `${name}.md`), lines, "utf8");
}

let vaultRoot: string;

beforeEach(async () => {
  vaultRoot = await makeVault();
});

afterEach(async () => {
  await rm(vaultRoot, { recursive: true, force: true });
});

describe("buildExtractPreview", () => {
  it("uses LLM-inferred type when --type not provided", async () => {
    await writeType(vaultRoot, "company", { name: { type: "string" }, sector: { type: "string" } });
    const sourceFile = join(vaultRoot, "meeting.md");
    await writeFile(
      sourceFile,
      "---\ntype: note\n---\n\nWe met with Acme Corp, a tech company.\n",
      "utf8"
    );

    const llm = mockLLM([
      { entityName: "Acme Corp", typeName: "company", confidence: "high" },
      { name: "Acme Corp", sector: "Technology" },
    ]);
    const preview = await buildExtractPreview(sourceFile, vaultRoot, llm);
    expect(preview.typeName).toBe("company");
    expect(preview.title).toBe("Acme Corp");
  });

  it("skips type inference when --type is provided", async () => {
    await writeType(vaultRoot, "company", { name: { type: "string" } });
    const sourceFile = join(vaultRoot, "meeting.md");
    await writeFile(
      sourceFile,
      "---\ntype: note\n---\n\nWe met with Acme Corp.\n",
      "utf8"
    );

    // Only one LLM call (field inference only)
    let callCount = 0;
    const llm = {
      complete: async () => {
        callCount++;
        return { name: "Acme Corp" };
      },
    } as unknown as LLMClient;

    const preview = await buildExtractPreview(sourceFile, vaultRoot, llm, { type: "company" });
    expect(callCount).toBe(1); // Only field inference, no type inference
    expect(preview.typeName).toBe("company");
  });

  it("throws when LLM infers a type not in vault", async () => {
    await writeType(vaultRoot, "company", { name: { type: "string" } });
    const sourceFile = join(vaultRoot, "meeting.md");
    await writeFile(sourceFile, "---\ntype: note\n---\n\nBody.\n", "utf8");

    const llm = mockLLM([
      { entityName: "Foo", typeName: "nonexistent-type", confidence: "high" },
    ]);
    await expect(
      buildExtractPreview(sourceFile, vaultRoot, llm)
    ).rejects.toThrow(/nonexistent-type/);
  });

  it("builds a preview with proposed fields visible", async () => {
    await writeType(vaultRoot, "company", {
      name: { type: "string" },
      sector: { type: "string" },
    });
    const sourceFile = join(vaultRoot, "meeting.md");
    await writeFile(sourceFile, "---\ntype: note\n---\n\nAcme Corp is a tech company.\n", "utf8");

    const llm = mockLLM([
      { entityName: "Acme Corp", typeName: "company", confidence: "high" },
      { name: "Acme Corp", sector: "~Technology" },
    ]);
    const preview = await buildExtractPreview(sourceFile, vaultRoot, llm);
    expect(preview.fields["name"]).toBe("Acme Corp");
    expect(preview.fields["sector"]).toBe("~Technology");
    expect(preview.markdown).toContain("~Technology");
  });
});

describe("commitExtraction", () => {
  it("writes new instance and rewrites source note prose to wikilink", async () => {
    await writeType(vaultRoot, "company", { name: { type: "string" } });
    const sourceFile = join(vaultRoot, "meeting.md");
    await writeFile(
      sourceFile,
      "---\ntype: note\n---\n\nWe met with Acme Corp today.\n",
      "utf8"
    );

    const preview = {
      title: "Acme Corp",
      typeName: "company",
      fields: { type: "company", name: "Acme Corp" },
      markdown: "---\ntype: company\nname: Acme Corp\n---\n\n# Acme Corp\n",
    };

    const result = await commitExtraction(sourceFile, preview);

    // New instance written
    const newContent = await readFile(result.newInstancePath, "utf8");
    expect(newContent).toContain("type: company");

    // Source note rewritten
    const updatedSource = await readFile(sourceFile, "utf8");
    const body = matter(updatedSource).content;
    expect(body).toContain("[[Acme Corp]]");
    expect(body).not.toMatch(/(?<!\[)Acme Corp(?!\])/);
  });

  it("abort: source file unchanged if commitExtraction is never called", async () => {
    await writeType(vaultRoot, "company", { name: { type: "string" } });
    const sourceFile = join(vaultRoot, "meeting.md");
    const original = "---\ntype: note\n---\n\nWe met with Acme Corp.\n";
    await writeFile(sourceFile, original, "utf8");

    const llm = mockLLM([
      { entityName: "Acme Corp", typeName: "company", confidence: "high" },
      { name: "Acme Corp" },
    ]);
    // Build preview but do NOT commit
    await buildExtractPreview(sourceFile, vaultRoot, llm);
    const unchanged = await readFile(sourceFile, "utf8");
    expect(unchanged).toBe(original);
  });
});
