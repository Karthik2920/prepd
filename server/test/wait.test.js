import { test } from "node:test";
import assert from "node:assert/strict";
import { makeWait } from "../lib/wait.js";
import { memoryStore } from "../lib/store.js";
const site = "https://karthiksaraf.dev";
const setup = () => { const store = memoryStore(), wait = makeWait({ store }); return { store, send: (body, { origin = site, method = "POST", ip = "1" } = {}) => wait(new Request("http://x/api/wait", { method, headers: { origin, "x-real-ip": ip }, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) })) }; };
test("an email is saved once, tidied, with when the interview is", async () => {
  const s = setup();
  for (const when of ["week", "month"]) assert.equal((await s.send({ email: " Riya@Example.com ", when })).status, 200);
  const all = await s.store.waiting(); assert.deepEqual(Object.keys(all), ["riya@example.com"]); assert.equal(all["riya@example.com"].when, "month");
  await s.send({ email: "a@b.co", when: "<script>" }); assert.equal((await s.store.waiting())["a@b.co"].when, "none");
  assert.equal(await s.store.forgetWaiting("a@b.co"), 1);
});
test("anything that isn't an email is refused and not kept", async () => {
  const s = setup(); let ip = 0;
  for (const b of [{}, { email: 5 }, { email: "nope" }, { email: "a@b" }, { email: "<b>@x.com" }, { email: `${"a".repeat(300)}@x.com` }, "not json", "null"]) assert.equal((await s.send(b, { ip: String(ip++) })).status, 400);
  assert.deepEqual(await s.store.waiting(), {});
});
test("only Prepd's page can use it, and one address can't flood it", async () => {
  const s = setup();
  assert.equal((await s.send({ email: "a@b.co" }, { origin: "https://evil.example" })).status, 403);
  const pre = await s.send(null, { method: "OPTIONS" }); assert.equal(pre.status, 204); assert.equal(pre.headers.get("access-control-allow-origin"), site);
  for (let i = 0; i < 10; i++) assert.equal((await s.send({ email: `p${i}@b.co` })).status, 200);
  assert.equal((await s.send({ email: "last@b.co" })).status, 429); assert.equal((await s.send({ email: "other@b.co" }, { ip: "2" })).status, 200);
});
