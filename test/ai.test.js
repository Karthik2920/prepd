import { test } from "node:test";
import assert from "node:assert/strict";
import { ask } from "../engine/ai.js";
import { AiError } from "../engine/errors.js";
import { runCli } from "../engine/providers/run.js";
import { QUESTIONS_SCHEMA } from "../engine/prompts.js";

const base = { system: "s", prompt: "p", schema: QUESTIONS_SCHEMA };

// A pretend provider that returns the given answers in order, and counts its calls.
function fake(...answers) {
  const p = { calls: 0, async ask() { const a = answers[p.calls++]; if (a instanceof Error) throw a; return a; } };
  return p;
}
const good = { input_ok: true, input_problem: "", role_title: "Engineer", questions: [] };

test("the mock provider works with no AI", async () => {
  const out = await ask({ ...base, provider: "mock" });
  assert.equal(out.input_ok, true);
  assert.equal(out.questions.length, 1);
});

test("a wrongly shaped answer is retried once", async () => {
  const p = fake({ input_ok: "yes" }, good);
  assert.deepEqual(await ask({ ...base, provider: p }), good);
  assert.equal(p.calls, 2);
});

test("two bad answers in a row give a clear error", async () => {
  const p = fake(new AiError("bad_output", "x"), { nope: 1 });
  await assert.rejects(ask({ ...base, provider: p }), { code: "bad_output" });
  assert.equal(p.calls, 2);
});

test("being signed out is not retried", async () => {
  const p = fake(new AiError("not_signed_in", "x"), good);
  await assert.rejects(ask({ ...base, provider: p }), { code: "not_signed_in" });
  assert.equal(p.calls, 1);
});

test("runCli passes stdin, and text in arguments is never run as a command", async () => {
  const r = await runCli({
    cmd: process.execPath, // node itself
    args: ["-e", "process.stdin.pipe(process.stdout); console.error(process.argv[1])", "$(echo hacked); rm -rf ~"],
    input: "resume text",
  });
  assert.equal(r.stdout, "resume text");
  assert.equal(r.stderr.trim(), "$(echo hacked); rm -rf ~"); // arrived as plain text
});

test("runCli kills a program that runs too long", async () => {
  const r = await runCli({ cmd: process.execPath, args: ["-e", "setTimeout(() => {}, 10000)"], timeoutMs: 200 });
  assert.equal(r.timedOut, true);
});
