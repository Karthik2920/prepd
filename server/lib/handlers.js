// The two things the app can ask for: "is this code good?" and "do this one job".
// Nothing a person writes is ever stored or logged here.
import { createHash } from "node:crypto";
import tasks from "./tasks.json" with { type: "json" };
import { mostItCouldCost } from "./claude.js";

const DOLLAR = 1_000_000; // money is counted in millionths of a dollar
const MAX_PROMPT = 70_000; // the longest honest request (a ten-answer panel) is about 60,000 characters
const WRONG_TRIES = 20;    // an hour, from one internet address

export const cleanCode = (c) => (typeof c === "string" ? c.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^PREPD/, "").slice(0, 12) : "");
const fail = (status, code, message) => Response.json({ error: { code, message } }, { status, headers: { "cache-control": "no-store" } });

const SAY = {
  code: "That invite code isn't working. Check it, or ask whoever sent it to you.",
  tries: "Too many tries. Please wait an hour.",
  interviews: "You've used all your free interviews. Thank you for trying Prepd!",
  code_money: "You've used all the free practice on this code. Thank you for trying Prepd!",
  all_money: "Prepd's free practice is used up for now. Please tell whoever invited you.",
  busy: "Prepd is busy right now. Please try again in a minute.",
  failed: "Prepd couldn't get an answer. Please try again.",
};

export function makeHandlers({ store, ai, env = process.env }) {
  const dollars = (v, d) => { const n = Number(v ?? d); return (Number.isFinite(n) && n >= 0 ? n : d) * DOLLAR; };
  const TOTAL = dollars(env.PREPD_TOTAL_USD, 30), PER_CODE = dollars(env.PREPD_CODE_USD, 1.5);

  async function readBody(req) {
    if (Number(req.headers.get("content-length")) > 400_000) return null;
    try { const b = JSON.parse(await req.text()); return b && typeof b === "object" ? b : null; } catch { return null; }
  }

  // Finds the code, and slows down anyone guessing. The address is only kept scrambled, for an hour.
  async function whose(req, body) {
    const from = req.headers.get("x-real-ip") || "local";
    const tries = `tries:${createHash("sha256").update(`prepd ${from}`).digest("hex").slice(0, 16)}:${Math.floor(Date.now() / 3_600_000)}`;
    if ((await store.count(tries)) >= WRONG_TRIES) return { stop: fail(429, "busy", SAY.tries) };
    const id = cleanCode(body?.code);
    const info = id.length === 8 ? await store.code(id) : null;
    if (info && !info.off) return { id, info };
    await store.add(tries, 1); await store.expire(tries, 3600);
    return { stop: fail(401, "bad_code", SAY.code) };
  }
  const left = async (id, info) => Math.max(0, info.interviews - (await store.count(`used:${id}`)));

  async function code(req) {
    try {
      const who = await whose(req, await readBody(req));
      return who.stop || Response.json({ name: who.info.name, left: await left(who.id, who.info) }, { headers: { "cache-control": "no-store" } });
    } catch (err) { console.error("code", err.name); return fail(500, "failed", SAY.failed); }
  }

  // Takes `n` from a limit, or puts it back and says no.
  async function take(key, n, max) {
    if ((await store.add(key, n)) <= max) return true;
    await store.add(key, -n);
    return false;
  }

  async function ask(req) {
    const undo = []; // what to give back if the request goes no further
    const giveBack = async () => { for (const [k, n] of undo.splice(0)) await store.add(k, -n); };
    try {
      const body = await readBody(req);
      const who = await whose(req, body);
      if (who.stop) return who.stop;
      const { id, info } = who, prompt = body.prompt;
      const task = typeof body.task === "string" && Object.hasOwn(tasks, body.task) ? tasks[body.task] : null;
      if (!task || typeof prompt !== "string" || !prompt.trim() || prompt.length > MAX_PROMPT) return fail(400, "bad_input", "Prepd couldn't read that. Try a shorter answer, or update the app.");

      // Writing the questions is what starts an interview. It only counts if they arrive.
      const starts = body.task === "questions";
      if (starts) {
        if (!(await take(`used:${id}`, 1, info.interviews))) return fail(402, "limit", SAY.interviews);
        undo.push([`used:${id}`, 1]);
      }
      // Set aside the most this could cost, then swap it for the real cost at the end.
      const hold = mostItCouldCost(task.system.length + JSON.stringify(task.schema).length + prompt.length, ai.model);
      for (const [key, max, say] of [[`spent:${id}`, PER_CODE, SAY.code_money], ["spent", TOTAL, SAY.all_money]]) {
        if (!(await take(key, hold, max))) { await giveBack(); return fail(402, "limit", say); }
        undo.push([key, hold]);
      }

      const enc = new TextEncoder();
      const stream = new ReadableStream({
        // Runs to the end even if the app closes, so the real cost is always counted.
        async start(out) {
          const send = (o) => { try { out.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { /* the app has gone */ } };
          let last;
          try {
            const r = await ai.run({ ...task, prompt, onStart: () => send({ start: true }), onText: (t) => send({ t }) });
            for (const key of [`spent:${id}`, "spent"]) await store.add(key, r.cost - hold);
            undo.length = 0;
            if (r.problem) {
              if (starts) await store.add(`used:${id}`, -1);
              console.error("ask", body.task, r.problem);
              last = { error: r.problem === "refusal" ? { code: "refused", message: "The AI wouldn't answer that one. Try saying it another way." } : { code: "bad_output", message: SAY.failed } };
            } else {
              await store.add(`asks:${id}`, 1);
              last = { done: r.result, left: await left(id, info) };
            }
          } catch (err) {
            // Only the kind of error is logged: messages could repeat what the person wrote.
            console.error("ask", body.task, err.name, err.status || "");
            const refused = err.status >= 400; // turned away before answering, so nothing was spent
            if (refused) await giveBack().catch(() => {});
            else if (starts && undo.length) await store.add(`used:${id}`, -1).catch(() => {});
            last = { error: err.status === 429 || err.status >= 500 ? { code: "busy", message: SAY.busy } : { code: "server", message: SAY.failed } };
          }
          send(last);
          try { out.close(); } catch { /* already closed */ }
        },
      });
      return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
    } catch (err) {
      await giveBack().catch(() => {});
      console.error("ask", err.name);
      return fail(500, "server", SAY.failed);
    }
  }
  return { ask, code };
}
