import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readFrontmatter,
  injectMissingKeys,
  writeFieldValue,
  isSuggestedValue,
} from "../frontmatter-editor.js";
import type { FieldDefinition } from "@callumalpass/mdbase";

function field(overrides: Partial<FieldDefinition> = {}): FieldDefinition {
  return { type: "string", ...overrides };
}

let tmpDir: string;
let testFile: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "typed-notes-fe-"));
  testFile = join(tmpDir, "note.md");
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
});

describe("readFrontmatter", () => {
  it("returns empty object for file with no frontmatter", async () => {
    await writeFile(testFile, "# Hello\n\nBody text.", "utf8");
    const fm = await readFrontmatter(testFile);
    expect(fm).toEqual({});
  });

  it("returns parsed frontmatter", async () => {
    await writeFile(testFile, "---\nname: Acme\nage: 5\n---\n\nBody.", "utf8");
    const fm = await readFrontmatter(testFile);
    expect(fm).toMatchObject({ name: "Acme", age: 5 });
  });
});

describe("injectMissingKeys", () => {
  it("injects keys into a file with no frontmatter", async () => {
    await writeFile(testFile, "# Hello\n\nBody text.", "utf8");
    await injectMissingKeys(testFile, { name: field(), sector: field() });
    const fm = await readFrontmatter(testFile);
    expect("name" in fm).toBe(true);
    expect("sector" in fm).toBe(true);
  });

  it("injects only missing keys into a file with existing frontmatter", async () => {
    await writeFile(
      testFile,
      "---\nname: Acme\n---\n\nBody.",
      "utf8"
    );
    await injectMissingKeys(testFile, { name: field(), sector: field() });
    const fm = await readFrontmatter(testFile);
    expect(fm["name"]).toBe("Acme");
    expect("sector" in fm).toBe(true);
  });

  it("does not overwrite existing values", async () => {
    await writeFile(
      testFile,
      "---\nname: Acme Corp\n---\n\nBody.",
      "utf8"
    );
    await injectMissingKeys(testFile, { name: field() });
    const fm = await readFrontmatter(testFile);
    expect(fm["name"]).toBe("Acme Corp");
  });

  it("preserves body content unchanged", async () => {
    const body = "\n# Heading\n\nParagraph text.\n";
    await writeFile(testFile, `---\nname: Acme\n---\n${body}`, "utf8");
    await injectMissingKeys(testFile, { name: field(), sector: field() });
    const raw = await readFile(testFile, "utf8");
    // gray-matter.stringify puts \n after frontmatter; body should be intact
    expect(raw).toContain("Heading");
    expect(raw).toContain("Paragraph text.");
  });

  it("is idempotent — running twice produces the same result", async () => {
    await writeFile(testFile, "# Hello\n\nBody.", "utf8");
    const fields = { name: field(), sector: field() };
    await injectMissingKeys(testFile, fields);
    const after1 = await readFile(testFile, "utf8");
    await injectMissingKeys(testFile, fields);
    const after2 = await readFile(testFile, "utf8");
    expect(after1).toBe(after2);
  });
});

describe("writeFieldValue", () => {
  it("writes a value to an empty field", async () => {
    await writeFile(testFile, "---\nname: null\n---\n\nBody.", "utf8");
    await writeFieldValue(testFile, "name", "Acme Corp");
    const fm = await readFrontmatter(testFile);
    expect(fm["name"]).toBe("Acme Corp");
  });

  it("does not overwrite a non-empty field", async () => {
    await writeFile(testFile, "---\nname: Existing\n---\n\nBody.", "utf8");
    await writeFieldValue(testFile, "name", "New Value");
    const fm = await readFrontmatter(testFile);
    expect(fm["name"]).toBe("Existing");
  });

  it("overwrites when force=true", async () => {
    await writeFile(testFile, "---\nname: Old\n---\n\nBody.", "utf8");
    await writeFieldValue(testFile, "name", "New", { force: true });
    const fm = await readFrontmatter(testFile);
    expect(fm["name"]).toBe("New");
  });
});

describe("isSuggestedValue", () => {
  it("returns true for a value with ~ prefix", () => {
    expect(isSuggestedValue("~Technology")).toBe(true);
  });

  it("returns false for a confirmed value", () => {
    expect(isSuggestedValue("Technology")).toBe(false);
  });

  it("returns false for null", () => {
    expect(isSuggestedValue(null)).toBe(false);
  });

  it("returns false for a number", () => {
    expect(isSuggestedValue(42)).toBe(false);
  });
});
