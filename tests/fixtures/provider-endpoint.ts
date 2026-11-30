import { createServer, type ServerResponse } from "node:http";

export const approvedFixtureOrigin = "http://127.0.0.1:3212";
export const fixtureProviderKey = "cognelle-fixture-private-key";

function json(response: ServerResponse, body: unknown, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}

export async function startProviderFixture({ embeddings = false } = {}) {
  const calls: { model: string; messages: unknown }[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      const path = request.url;
      if (request.headers.authorization !== `Bearer ${fixtureProviderKey}`) {
        json(response, { error: { code: "invalid_api_key" } }, 401);
        return;
      }
      if (path === "/v1/models" && request.method === "GET") {
        json(response, { data: [{ id: "cognelle-compatible" },
          ...(embeddings ? [{ id: "text-embedding-fixture", dimensions: 64 }] : [])] });
        return;
      }
      if (path === "/api/tags" && request.method === "GET") {
        json(response, { models: [{ name: "cognelle-local:latest", model: "cognelle-local:latest" }] });
        return;
      }
      if (request.method !== "POST" || (path !== "/v1/chat/completions" && !(embeddings && path === "/v1/embeddings"))) {
        json(response, { error: { code: "model_not_found" } }, 404);
        return;
      }
      let payload = "";
      for await (const chunk of request) payload += String(chunk);
      if (path === "/v1/embeddings") {
        const { input, model } = JSON.parse(payload) as { input: string | string[]; model: string };
        const values = typeof input === "string" ? [input] : input;
        json(response, {
          object: "list", model,
          data: values.map((value, index) => ({
            object: "embedding", index,
            embedding: Array.from({ length: 64 }, (_, dimension) => Number(dimension === (/example release/i.test(value) ? 1 : 0))),
          })),
          usage: { prompt_tokens: values.length, total_tokens: values.length },
        });
        return;
      }
      const { model, messages, stream } = JSON.parse(payload) as { model: string; messages: unknown; stream?: boolean };
      calls.push({ model, messages });
      const local = model === "cognelle-local:latest";
      const context = JSON.stringify(messages).replace(/(?:\\+n|\s)+/gu, " ");
      const facts = [
        "The sapphire access code is RIVER-84.",
        "Before publishing the example release, confirm sign-in, upload one PDF, and open a citation on desktop and mobile.",
        "The local review begins on Tuesdays at 09:30.",
      ];
      const fact = facts.find((sentence) => context.includes(sentence));
      const answer = fact ? `${fact} [1]` : local ? "Ollama fixture response." : "Compatible fixture response.";
      const meta = { id: "cognelle-fixture-response", created: 1, model };
      const usage = { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 };
      if (!stream) {
        json(response, { ...meta, object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }], usage });
        return;
      }
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      const event = (value: unknown) => response.write(`data: ${JSON.stringify(value)}\n\n`);
      event({ ...meta, object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { role: "assistant", content: answer }, finish_reason: null }] });
      event({ ...meta, object: "chat.completion.chunk",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage });
      response.end("data: [DONE]\n\n");
    })().catch(() => {
      if (response.headersSent) response.destroy();
      else json(response, { error: { code: "fixture_failure" } }, 500);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(3212, "127.0.0.1", resolve);
  });
  return {
    calls,
    stop: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}
