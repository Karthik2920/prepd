// Manual check against the REAL CLIs: `npm run try` (all signed-in providers) or
// `npm run try -- claude`. Uses a little of your plan's quota. Tests never call this.
import { ask, detectProviders } from "../engine/ai.js";
import { FEEDBACK_SYSTEM, FEEDBACK_SCHEMA, feedbackPrompt } from "../engine/prompts.js";

const only = process.argv[2];
const input = {
  resume: "Software engineering intern, Acme (2024). Fixed a login bug affecting 300 users by adding input validation and a regression test.",
  jd: "Junior Software Engineer. Requirements: debugging, writing tests, clear communication.",
  question: "Tell me about a time you fixed a difficult bug.",
  answer: "At my internship there was a login bug. I found it and fixed it and added a test.",
};

const found = await detectProviders();
console.table(found.map(({ id, installed, signedIn, path }) => ({ id, installed, signedIn, path: path || "" })));

for (const p of found) {
  if (p.id === "mock" || !p.signedIn || (only && p.id !== only)) continue;
  console.log(`\n--- ${p.label} (via ${p.via}) ---`);
  const started = Date.now();
  try {
    const out = await ask({ provider: p.id, system: FEEDBACK_SYSTEM, prompt: feedbackPrompt(input), schema: FEEDBACK_SCHEMA });
    console.log(`${((Date.now() - started) / 1000).toFixed(1)}s`, JSON.stringify(out.scores), "\n" + out.verdict);
    console.log("\nImproved answer:\n" + out.improved_answer);
  } catch (err) {
    console.log(`Failed [${err.code || "error"}]: ${err.message}`, err.detail ? `\n${err.detail}` : "");
  }
}
