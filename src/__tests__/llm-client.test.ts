import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { LLMClient } from "../llm-client.js";

function makeResponse(
  res: ServerResponse,
  status: number,
  body: string,
  contentType = "application/json"
): void {
  res.writeHead(status, { "Content-Type": contentType });
  res.end(body);
}

let server: Server;
let port: number;
let handler: (req: IncomingMessage, res: ServerResponse) => void;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      server = createServer((req, res) => handler(req, res));
      server.listen(0, "127.0.0.1", () => {
        port = (server.address() as { port: number }).port;
        resolve();
      });
    })
);

afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    })
);

function client(): LLMClient {
  return new LLMClient({
    endpoint: `http://127.0.0.1:${port}/v1`,
    model: "test-model",
    apiKey: "test-key",
  });
}

describe("LLMClient", () => {
  it("returns parsed JSON on a successful response", async () => {
    handler = (_req, res) => {
      makeResponse(
        res,
        200,
        JSON.stringify({
          choices: [
            { message: { content: JSON.stringify({ name: "Acme", sector: "Tech" }) } },
          ],
        })
      );
    };
    const result = await client().complete("You are helpful.", "Fill these fields.");
    expect(result).toEqual({ name: "Acme", sector: "Tech" });
  });

  it("throws on non-200 response", async () => {
    handler = (_req, res) => {
      makeResponse(res, 401, '{"error":"Unauthorized"}');
    };
    await expect(
      client().complete("System", "User")
    ).rejects.toThrow(/LLM request failed with status 401/);
  });

  it("throws on malformed JSON content", async () => {
    handler = (_req, res) => {
      makeResponse(
        res,
        200,
        JSON.stringify({
          choices: [{ message: { content: "not-json-at-all" } }],
        })
      );
    };
    await expect(
      client().complete("System", "User")
    ).rejects.toThrow(/LLM returned malformed JSON/);
  });
});
