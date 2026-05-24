import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flesh } from "../flesher.js";
import { readFrontmatter } from "../frontmatter-editor.js";
import type { LLMClient } from "../llm-client.js";

// Minimal mock LLMClient
function mockLLM(response: Record<string, unknown>): LLMClient {
  return {
    complete: async (_system: string, _user: string) => response,
  } as unknown as LLMClient;
}

async function makeVault(): Promise<string> {
  const vaultRoot = await mkdtemp(join(tmpdir(), "typed-notes-flesher-"));
  await mkdir(join(vaultRoot, "_types"), { recursive: true });
  return vaultRoot;
}

async function writeType(
  vault: string,
  name: string,
  fields: Record<string, unknown>
): Promise<void> {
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

describe("flesh", () => {
  it("writes confident values directly (no ~ prefix)", async () => {
    await writeType(vaultRoot, "company", {
      name: { type: "string" },
      sector: { type: "string" },
    });
    const filePath = join(vaultRoot, "acme.md");
    await writeFile(
      filePath,
      "---\ntype: company\nname: null\nsector: null\n---\n\nAcme is a tech company.",
      "utf8"
    );

    const llm = mockLLM({ name: "Acme Corp", sector: "Technology" });
    await flesh(filePath, vaultRoot, llm);
    const fm = await readFrontmatter(filePath);
    expect(fm["name"]).toBe("Acme Corp");
    expect(fm["sector"]).toBe("Technology");
  });

  it("writes uncertain values with ~ prefix", async () => {
    await writeType(vaultRoot, "company", {
      sector: { type: "string" },
    });
    const filePath = join(vaultRoot, "acme.md");
    await writeFile(
      filePath,
      "---\ntype: company\nsector: null\n---\n\nAcme does something tech-adjacent.",
      "utf8"
    );

    const llm = mockLLM({ sector: "~Technology" });
    await flesh(filePath, vaultRoot, llm);
    const fm = await readFrontmatter(filePath);
    expect(String(fm["sector"])).toBe("~Technology");
  });

  it("does not overwrite non-empty fields", async () => {
    await writeType(vaultRoot, "company", {
      name: { type: "string" },
      sector: { type: "string" },
    });
    const filePath = join(vaultRoot, "acme.md");
    await writeFile(
      filePath,
      '---\ntype: company\nname: "Existing Name"\nsector: null\n---\n\nBody.',
      "utf8"
    );

    const llm = mockLLM({ name: "Should Not Write", sector: "Technology" });
    await flesh(filePath, vaultRoot, llm);
    const fm = await readFrontmatter(filePath);
    expect(fm["name"]).toBe("Existing Name");
    expect(fm["sector"]).toBe("Technology");
  });

  it("returns written and skipped field lists", async () => {
    await writeType(vaultRoot, "company", {
      name: { type: "string" },
      sector: { type: "string" },
    });
    const filePath = join(vaultRoot, "acme.md");
    await writeFile(
      filePath,
      "---\ntype: company\nname: null\nsector: null\n---\n\nBody.",
      "utf8"
    );

    const llm = mockLLM({ name: "Acme", sector: null });
    const result = await flesh(filePath, vaultRoot, llm);
    expect(result.written).toContain("name");
    expect(result.skipped).toContain("sector");
  });
});
