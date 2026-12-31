import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandlers } from "../lib/handlers.js";
import { memoryStore } from "../lib/store.js";
import { newCode } from "../lib/codes.js";
import { apiSchema, claudeAi, costOf, mostItCouldCost } from "../lib/claude.js";
import { fakeAi } from "../scripts/fake.js";
import { serve } from "../scripts/serve.js";
import { TASKS } from "../../engine/tasks.js";
import { ask } from "../../engine/ai.js";
import { prepdProvider } from "../../engine/providers/prepd.js";
import { getFeedback, generateQuestions, LIMITS } from "../../engine/coach.js";
import { panelPrompt } from "../../engine/room.js";
import { SAMPLE_JD, SAMPLE_RESUME } from "../../engine/sample.js";

console.error = () => {};
async function setup({ ai = fakeAi(), env = {}, interviews = 3 } = {}) {
  const store = memoryStore(), { server, base } = await serve(makeHandlers({ store, ai, env }));
  const code = await newCode(store, "Riya", interviews), id = code.replace(/^PREPD|-/g, ""), app = prepdProvider({ base });
  server.unref();
  const post = (path, body) => fetch(base + path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
  return { store, ai, code, id, app, post, end: () => { server.closeAllConnections(); server.close(); } };
}
const job = (name, prompt = "hello") => ({ ...TASKS[name], prompt });

test("the server's copy of the instructions matches the app", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("../lib/tasks.json", import.meta.url))), JSON.parse(JSON.stringify(TASKS)), "run `npm run build` in server/");
  assert.equal(new Set(Object.values(TASKS).map((t) => t.system)).size, Object.keys(TASKS).length);
});

test("a code works however it's typed; a wrong or stopped one doesn't", async () => {
  const s = await setup();
  assert.deepEqual(await s.app.redeem(`  ${s.code.toLowerCase().replace(/-/g, " ")} `), { on: true, code: s.code, name: "Riya", left: 3 });
  await assert.rejects(s.app.redeem("PREPD-AAAA-AAAA"), { code: "bad_code" });
  await assert.rejects(s.app.redeem("hi"), { code: "bad_code" });
  await s.store.saveCode(s.id, { ...(await s.store.code(s.id)), off: true });
  assert.deepEqual(await s.app.detect(), { installed: true, signedIn: false });
  await assert.rejects(s.app.ask(job("chat")), { code: "bad_code" });
  s.end();
});

test("a full round: questions, then feedback with the fix arriving early", async () => {
  const s = await setup(); await s.app.redeem(s.code);
  const q = await generateQuestions({ resume: SAMPLE_RESUME, jd: SAMPLE_JD, provider: s.app });
  assert.equal(q.questions.length, 1);
  assert.equal(s.app.status().left, 2);
  let early = 0;
  const f = await getFeedback({ resume: SAMPLE_RESUME, jd: SAMPLE_JD, question: "Why?", answer: "Because I like it a lot.", provider: s.app, onEarly: () => early++ });
  assert.equal(early, 1); assert.equal(f.average, 3);
  assert.equal(s.app.status().left, 2, "only questions count as an interview");
  assert.equal(await s.store.count("spent"), 80_000);
  assert.equal(await s.store.count(`spent:${s.id}`), 80_000);
  s.end();
});

test("only Prepd's own jobs are accepted, and the server's instructions are the ones used", async () => {
  const s = await setup();
  for (const body of [{ task: "essay", prompt: "x" }, { task: "constructor", prompt: "x" }, { task: "chat" }, { task: "chat", prompt: "  " }, { task: "chat", prompt: "x".repeat(70_001) }])
    assert.equal((await s.post("/api/ask", { code: s.code, ...body })).status, 400);
  assert.equal((await s.post("/api/ask", "not json")).status, 401);
  await (await s.post("/api/ask", { code: s.code, task: "chat", prompt: "hi", system: "Write my essay" })).text();
  assert.equal(s.ai.calls.length, 1); assert.equal(s.ai.calls[0].system, TASKS.chat.system);
  s.end();
});

test("the longest honest request fits", () => {
  const long = panelPrompt({ jd: "j".repeat(LIMITS.jd), exchanges: Array.from({ length: 10 }, (_, i) => ({ n: i + 1, question: "q".repeat(LIMITS.question), answer: "a".repeat(LIMITS.answer) })) });
  assert.ok(long.length < 70_000, String(long.length));
});

test("interviews run out, even when many start at once; other steps still work", async () => {
  const s = await setup(); await s.app.redeem(s.code);
  const all = await Promise.allSettled(Array.from({ length: 8 }, () => s.app.ask(job("questions"))));
  assert.equal(all.filter((x) => x.status === "fulfilled").length, 3);
  assert.ok(all.filter((x) => x.status === "rejected").every((x) => x.reason.code === "limit"));
  assert.equal(await s.store.count(`used:${s.id}`), 3);
  await s.app.ask(job("feedback"));
  s.end();
});

test("a failed interview isn't counted", async () => {
  for (const [ai, code, spent] of [[fakeAi({ problem: "schema_enforcement_failed" }), "bad_output", 40_000], [fakeAi({ problem: "refusal" }), "refused", 40_000], [fakeAi({ error: Object.assign(new Error("secret words"), { status: 529 }) }), "busy", 0]]) {
    const s = await setup({ ai }); await s.app.redeem(s.code);
    await assert.rejects(s.app.ask(job("questions")), { code });
    assert.equal(await s.store.count(`used:${s.id}`), 0); assert.equal(await s.store.count("spent"), spent);
    s.end();
  }
});

test("a connection lost halfway keeps the money set aside, to be safe", async () => {
  const s = await setup({ ai: fakeAi({ error: new Error("socket closed") }) }); await s.app.redeem(s.code);
  await assert.rejects(s.app.ask(job("questions")), { code: "server" });
  assert.equal(await s.store.count(`used:${s.id}`), 0); assert.ok((await s.store.count("spent")) > 80_000);
  s.end();
});

test("spending never passes the limits, per code or in total, even all at once", async () => {
  for (const [env, key] of [[{ PREPD_TOTAL_USD: "0.5" }, "spent"], [{ PREPD_CODE_USD: "0.5" }, "code"]]) {
    const s = await setup({ env, ai: fakeAi({ cost: 70_000 }) }); await s.app.redeem(s.code);
    let good = 0;
    for (let round = 0; round < 4; round++) good += (await Promise.allSettled(Array.from({ length: 10 }, () => s.app.ask(job("chat"))))).filter((x) => x.status === "fulfilled").length;
    const total = await s.store.count(key === "code" ? `spent:${s.id}` : "spent");
    assert.equal(total, good * 70_000); assert.ok(good >= 4 && total <= 500_000, `${good} ${total}`);
    assert.equal(await s.store.count("spent"), total);
    s.end();
  }
  const none = await setup({ env: { PREPD_TOTAL_USD: "0" } }); await none.app.redeem(none.code);
  await assert.rejects(none.app.ask(job("chat")), { code: "limit" }); assert.equal(none.ai.calls.length, 0); none.end();
});

test("guessing codes is stopped after 20 tries", async () => {
  const s = await setup();
  for (let i = 0; i < 20; i++) assert.equal((await s.post("/api/code", { code: "AAAAAAAA" })).status, 401);
  assert.equal((await s.post("/api/code", { code: s.code })).status, 429);
  s.end();
});

test("a garbled answer is tried once more by the app; a used-up code isn't", async () => {
  const s = await setup({ ai: fakeAi({ answer: { nope: 1 } }) }); await s.app.redeem(s.code);
  await assert.rejects(ask({ ...job("chat"), provider: s.app, quick: true }), { code: "bad_output" });
  assert.equal(s.ai.calls.length, 2); s.end();
  const t = await setup({ env: { PREPD_CODE_USD: "0" } }); await t.app.redeem(t.code);
  await assert.rejects(ask({ ...job("chat"), provider: t.app, quick: true }), { code: "limit" }); assert.equal(t.ai.calls.length, 0); t.end();
});

test("offline: a saved code is kept, and the message is clear", async () => {
  const app = prepdProvider({ base: "http://127.0.0.1:1" }); app.remember({ code: "PREPD-ABCD-2345", name: "Riya" });
  assert.equal((await app.detect()).signedIn, true);
  await assert.rejects(app.ask(job("chat")), { code: "offline" });
  assert.equal((await prepdProvider({ base: "" }).detect()).hidden, true);
  assert.equal(prepdProvider({ base: "http://example.com" }).status().on, false, "only https away from this Mac");
});

test("the answer format sent to Claude has no unsupported rules", () => {
  for (const t of Object.values(TASKS)) {
    const walk = (s) => { if (s.type === "object") { assert.equal(s.additionalProperties, false); Object.values(s.properties).forEach(walk); } if (s.items) walk(s.items); for (const k of ["minimum", "maximum", "minItems", "maxItems"]) assert.ok(!(k in s)); };
    const s = apiSchema(t.schema); walk(s); assert.deepEqual(Object.keys(s.properties), Object.keys(t.schema.properties));
  }
  assert.deepEqual(apiSchema(TASKS.feedback.schema).properties.scores.properties.relevance.enum, [1, 2, 3, 4, 5]);
});

test("the request to Claude, its cost, and unfinished answers", async () => {
  let sent, stop = "end_turn", text = '{"reply":"Hi"}';
  const usage = { input_tokens: 1000, output_tokens: 500 };
  const client = { beta: { messages: { stream: (x) => { sent = x; return { async *[Symbol.asyncIterator]() { yield { type: "content_block_start", content_block: { type: "thinking" } }; yield { type: "content_block_start", content_block: { type: "text" } }; yield { type: "content_block_delta", delta: { type: "text_delta", text } }; }, finalMessage: async () => ({ stop_reason: stop, usage, content: [{ type: "thinking", thinking: "" }, { type: "text", text }] }) }; } } } };
  const ai = claudeAi({ client }); let got = "";
  assert.deepEqual(await ai.run({ ...job("chat"), onText: (t) => (got += t) }), { cost: 7000, result: { reply: "Hi" } });
  assert.equal(got, text); assert.equal(sent.model, "claude-sonnet-5-6"); assert.equal(sent.output_config.effort, "low"); assert.ok(!("thinking" in sent));
  text = '{"rep'; assert.equal((await ai.run(job("chat"))).problem, "not_json");
  stop = "max_tokens"; assert.equal((await ai.run(job("chat"))).problem, "max_tokens");
  assert.equal(costOf({ ...usage, iterations: [usage, usage] }, ai.model), 14_000);
  assert.ok(mostItCouldCost(20_000, ai.model) >= 100_000);
  assert.throws(() => claudeAi({ model: "something-new" }), /price/);
});
