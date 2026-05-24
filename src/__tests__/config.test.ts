import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.js";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "typed-notes-config-"));
  // Clean environment
  delete process.env["TYPED_NOTES_LLM_ENDPOINT"];
  delete process.env["TYPED_NOTES_LLM_MODEL"];
  delete process.env["TYPED_NOTES_LLM_API_KEY"];
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
  delete process.env["TYPED_NOTES_LLM_ENDPOINT"];
  delete process.env["TYPED_NOTES_LLM_MODEL"];
  delete process.env["TYPED_NOTES_LLM_API_KEY"];
});

describe("loadConfig", () => {
  it("reads config from typed-notes.config.json", async () => {
    await writeFile(
      join(tmpDir, "typed-notes.config.json"),
      JSON.stringify({
        endpoint: "http://localhost:11434/v1",
        model: "llama3",
        apiKey: "ollama",
      }),
      "utf8"
    );
    const config = await loadConfig(tmpDir);
    expect(config.endpoint).toBe("http://localhost:11434/v1");
    expect(config.model).toBe("llama3");
    expect(config.apiKey).toBe("ollama");
  });

  it("env vars override config file values", async () => {
    await writeFile(
      join(tmpDir, "typed-notes.config.json"),
      JSON.stringify({
        endpoint: "http://localhost:11434/v1",
        model: "llama3",
        apiKey: "ollama",
      }),
      "utf8"
    );
    process.env["TYPED_NOTES_LLM_API_KEY"] = "sk-override";
    process.env["TYPED_NOTES_LLM_MODEL"] = "gpt-4o";
    const config = await loadConfig(tmpDir);
    expect(config.apiKey).toBe("sk-override");
    expect(config.model).toBe("gpt-4o");
    expect(config.endpoint).toBe("http://localhost:11434/v1");
  });

  it("throws a descriptive error when config is missing and no env vars", async () => {
    await expect(loadConfig(tmpDir)).rejects.toThrow(
      /LLM configuration is missing required fields/
    );
  });

  it("succeeds with env vars alone (no config file)", async () => {
    process.env["TYPED_NOTES_LLM_ENDPOINT"] = "https://api.openai.com/v1";
    process.env["TYPED_NOTES_LLM_MODEL"] = "gpt-4o";
    process.env["TYPED_NOTES_LLM_API_KEY"] = "sk-test";
    const config = await loadConfig(tmpDir);
    expect(config.endpoint).toBe("https://api.openai.com/v1");
  });
});
