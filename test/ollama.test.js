// Tests the Ollama provider against a fake Ollama server on this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ollamaProvider, pickModel, localHost } from "../engine/providers/ollama.js";

function fakeOllama(handler) {
  return new Promise((resolve) => {
    const seen = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        seen.push({ url: req.url, body: body ? JSON.parse(body) : null });
        const [status, out] = handler(req.url, body ? JSON.parse(body) : null);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(typeof out === "string" ? out : JSON.stringify(out));
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, seen, host: `http://127.0.0.1:${server.address().port}` }));
  });
}

test("prefers good small models, falls back to whatever is installed", () => {
  assert.equal(pickModel(["mistral:latest", "qwen2.5:7b", "llama3.1:8b"]), "qwen2.5:7b");
  assert.equal(pickModel(["some-other:1b"]), "some-other:1b");
  assert.equal(pickModel([]), "");
});

test("detect: running with a model, running without one, not running", async () => {
  const { server, host } = await fakeOllama(() => [200, { models: [{ name: "llama3.1:8b" }] }]);
  assert.deepEqual(await ollamaProvider(host).detect(), { installed: true, signedIn: true, model: "llama3.1:8b" });
  server.close();
  const empty = await fakeOllama(() => [200, { models: [] }]);
  assert.deepEqual(await ollamaProvider(empty.host).detect(), { installed: true, signedIn: false, model: "" });
  empty.server.close();
  assert.deepEqual(await ollamaProvider("http://127.0.0.1:1").detect(), { installed: false, signedIn: false });
});

test("ask sends the schema as the format and parses the JSON answer", async () => {
  const { server, seen, host } = await fakeOllama((url) => url === "/api/tags"
    ? [200, { models: [{ name: "qwen2.5:7b" }] }]
    : [200, { message: { content: "{\"reply\":\"Hi\",\"follow_ups\":[]}" } }]);
  const schema = { type: "object", properties: { reply: { type: "string" } }, required: ["reply"] };
  const out = await ollamaProvider(host).ask({ system: "sys", prompt: "hello", schema });
  assert.deepEqual(out, { reply: "Hi", follow_ups: [] });
  const chat = seen.find((s) => s.url === "/api/chat").body;
  assert.equal(chat.model, "qwen2.5:7b");
  assert.deepEqual(chat.format, schema);
  assert.equal(chat.stream, false);
  assert.deepEqual(chat.messages.map((m) => m.role), ["system", "user"]);
  server.close();
});

test("clear errors: not JSON, model missing, Ollama not running", async () => {
  const { server, host } = await fakeOllama((url) => url === "/api/tags" ? [200, { models: [{ name: "x:1b" }] }] : [200, { message: { content: "Sure! Here you go" } }]);
  await assert.rejects(ollamaProvider(host).ask({ system: "s", prompt: "p", schema: {} }), { code: "bad_output" });
  server.close();
  const missing = await fakeOllama(() => [404, { error: "model not found" }]);
  await assert.rejects(ollamaProvider(missing.host).ask({ system: "s", prompt: "p", schema: {}, model: "gone:1b" }), { code: "not_installed" });
  missing.server.close();
  await assert.rejects(ollamaProvider("http://127.0.0.1:1").ask({ system: "s", prompt: "p", schema: {}, model: "x" }), { code: "not_installed" });
});

test("only this computer: any other address is replaced by the standard local one", () => {
  assert.equal(localHost("http://example.com:11434"), "http://127.0.0.1:11434");
  assert.equal(localHost("http://192.168.1.20:11434"), "http://127.0.0.1:11434"); // not even the local network
  assert.equal(localHost("https://localhost:11434"), "http://127.0.0.1:11434"); // Ollama serves plain http locally
  assert.equal(localHost("http://localhost:9999"), "http://localhost:9999");
  assert.equal(localHost(undefined), "http://127.0.0.1:11434");
  assert.equal(localHost("not a url"), "http://127.0.0.1:11434");
});
