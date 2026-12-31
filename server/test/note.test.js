import { test } from "node:test";
import assert from "node:assert/strict";
import { makeNote } from "../lib/note.js";
import { memoryStore } from "../lib/store.js";
const setup = () => { const store = memoryStore(), note = makeNote({ store }); return { store, send: (body, { app = "app", ip = "1" } = {}) => note(new Request("http://x/api/note", { method: "POST", headers: { "x-prepd": app, "x-real-ip": ip }, body: typeof body === "string" ? body : JSON.stringify(body) })) }; };
test("a note is kept with only the fields we ask for", async () => {
  const s = setup();
  assert.equal((await s.send({ text: " It froze.\u001b[2J\nTwice. ", email: "Riya@Example.com", app: "1.0.2", mac: "15.1", problem: "chat timeout", resume: "SECRET" })).status, 200);
  const [n] = Object.values(await s.store.notes());
  assert.deepEqual(Object.keys(n).sort(), ["app", "at", "email", "mac", "problem", "text"]);
  assert.equal(n.text, "It froze. [2J\nTwice."); assert.equal(n.email, "riya@example.com");
  const [id] = Object.keys(await s.store.notes()); assert.equal(await s.store.dropNote(id), 1);
});
test("empty notes, bad emails and web pages are refused", async () => {
  const s = setup(); let ip = 0;
  for (const b of [{}, { text: " " }, { text: 5 }, { text: "hello", email: "nope" }, "not json", "null", { text: "x".repeat(13_000) }]) assert.equal((await s.send(b, { ip: String(ip++) })).status, 400);
  assert.equal((await s.send({ text: "hello" }, { app: "" })).status, 403);
  assert.deepEqual(await s.store.notes(), {});
});
test("nobody can flood it", async () => {
  const s = setup();
  for (let i = 0; i < 6; i++) assert.equal((await s.send({ text: "hello" })).status, 200);
  assert.equal((await s.send({ text: "hello" })).status, 429);
  let last; for (let i = 0; i < 300; i++) last = await s.send({ text: "hello" }, { ip: `a${i}` });
  assert.equal(last.status, 503); assert.equal(Object.keys(await s.store.notes()).length, 300);
});
