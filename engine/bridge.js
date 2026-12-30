// Bridge: for someone who doesn't know the job yet. It explains the job in plain words, maps its main
// skills to what the person already has, teaches one idea at a time, and checks they can explain it.
import { ask } from "./ai.js";
import { AiError } from "./errors.js";
import { fence, DATA_RULE } from "./prompts.js";
import { isGrounded } from "./ground.js";

const LIMITS = { resume: 12_000, jd: 8_000, answer: 4_000 };
export const LEVELS = ["never", "idea", "used"];
const text = (v, max) => String(v ?? "").trim().slice(0, max);
const need = (v, max, label) => { const s = text(v, max); if (!s) throw new AiError("bad_input", `Please add ${label}.`); return s; };
const S = { type: "string" };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties) });

// ---------- the map ----------
export const MAP_SYSTEM = `You explain a job to someone who may never have done it, using short everyday words.
${DATA_RULE}

- plain: what the person would actually do most days, in at most two short sentences. No jargon.
- skills: the 4-6 skills that matter most for the interview, most important first. For each:
  - name: 1-4 words.
  - jd_line: the line of the job description it comes from, copied word for word.
  - means: what it is, in under 14 everyday words.
  - level: "used" only if the <resume> clearly shows them using it, "idea" if the resume shows something close, otherwise "never".
  - builds_on: a short line copied word for word from the <resume> that gives them a head start. Empty if nothing fits.`;
export const MAP_SCHEMA = obj({ plain: S, skills: { type: "array", maxItems: 6, items: obj({ name: S, jd_line: S, means: S, level: { type: "string", enum: LEVELS }, builds_on: S }) } });

export async function bridgeMap({ resume, jd, provider, model }) {
  resume = need(resume, LIMITS.resume, "your resume");
  jd = need(jd, LIMITS.jd, "the job description");
  const out = await ask({ provider, model, system: MAP_SYSTEM, prompt: `${fence("resume", resume)}\n\n${fence("job_description", jd)}`, schema: MAP_SCHEMA, mock: () => mockMap(resume, jd) });
  const seen = new Set();
  const skills = out.skills
    .filter((s) => isGrounded(s.jd_line, jd)) // only skills the job really asks for
    .map((s) => {
      const builds = isGrounded(s.builds_on, resume) ? text(s.builds_on, 180) : "";
      return { name: text(s.name, 50), jd_line: text(s.jd_line, 300), means: text(s.means, 140), builds_on: builds,
        level: s.level === "used" && !builds ? "idea" : s.level }; // "used" needs a real resume line behind it
    })
    .filter((s) => s.name && !seen.has(s.name.toLowerCase()) && seen.add(s.name.toLowerCase()));
  if (!skills.length) throw new AiError("bad_output", "Prepd couldn't find clear skills in this job post. Please try again.");
  return { plain: text(out.plain, 400), skills };
}

// ---------- one lesson ----------
export const LESSON_SYSTEM = `You teach one interview topic to a beginner in about two minutes. Short sentences, everyday words, correct facts.
${DATA_RULE}

The topic is in <question>. Teach the single most useful idea in it for an interview for this job, not the whole subject.
- title: the idea, 1-5 words.
- known: something they already know that works in a similar way, in at most two short sentences. Prefer something from the <resume>; otherwise everyday life. Never claim they did something the resume doesn't show.
- idea: the new idea, in at most three short sentences.
- example: one tiny concrete example (up to 5 lines; code only if the topic is code).
- quiz: question (one short question that checks understanding), options (exactly 3 short options, one right), answer (0, 1 or 2), why (one sentence explaining the right answer).
- ask: a realistic interview question about this idea, under 20 words.
- ideas: exactly 3 things a good answer mentions. name: 1-3 words. hint: a question that points to it without giving it away. nudge: under 12 words, shown if they miss it.
- starter: the first half of a sentence they could begin with, with ___ for the parts to fill in.
- model_answer: a good beginner's answer in two or three sentences. No claims about their experience.
- activity: a small thing to do with their hands that shows the idea, using everyday objects. Pick the kind that fits best:
  - "sort": three drawers of cards, for finding, filtering, organising or choosing. goal: what to find, under 6 words. drawers: exactly 3, each with a one-word name and 3-6 cards.
    Exactly one drawer holds the cards to pull out (2 or 3 with right: true, the others false). text: 1-2 words. detail: 1-3 words that let a beginner tell right from wrong.
  - "cut": a wordy message to shorten, for writing, communicating or prioritising. parts: 4-6 pieces of one message in order; keep: true for the 2-3 that matter.
  - "match": three pairs to join, for terms, tools or roles. pairs: exactly 3. left: 1-2 words. right: what it does, under 7 words.
  Leave the lists for the other kinds empty. took: one sentence saying what they just did, using the real term for it.
If you are not sure a fact is right, leave it out.`;
export const LESSON_SCHEMA = obj({ title: S, known: S, idea: S, example: S,
  quiz: obj({ question: S, options: { type: "array", maxItems: 3, items: S }, answer: { type: "integer", minimum: 0, maximum: 2 }, why: S }),
  ask: S, ideas: { type: "array", maxItems: 3, items: obj({ name: S, hint: S, nudge: S }) }, starter: S, model_answer: S,
  activity: obj({ kind: { type: "string", enum: ["sort", "cut", "match"] }, goal: S, took: S,
    drawers: { type: "array", maxItems: 3, items: obj({ name: S, cards: { type: "array", maxItems: 6, items: obj({ text: S, detail: S, right: { type: "boolean" } }) } }) },
    parts: { type: "array", maxItems: 6, items: obj({ text: S, keep: { type: "boolean" } }) },
    pairs: { type: "array", maxItems: 3, items: obj({ left: S, right: S }) } }) });

// An activity must have one clear right answer. If the AI's doesn't, the lesson uses its quick question instead.
export function checkActivity(a) {
  const base = { kind: a?.kind, goal: text(a?.goal, 80), took: text(a?.took, 200) };
  if (base.kind === "sort") {
    const drawers = (a.drawers || []).map((d) => ({ name: text(d.name, 18), cards: (d.cards || []).map((c) => ({ text: text(c.text, 24), detail: text(c.detail, 28), right: c.right === true })).filter((c) => c.text) }));
    const holds = drawers.filter((d) => d.cards.some((c) => c.right));
    const wanted = holds[0]?.cards.filter((c) => c.right).length || 0;
    const names = new Set(drawers.map((d) => d.name.toLowerCase()));
    if (drawers.length === 3 && names.size === 3 && !names.has("") && drawers.every((d) => d.cards.length >= 2) && holds.length === 1 && wanted >= 1 && wanted < holds[0].cards.length && base.goal) return { ...base, drawers };
  }
  if (base.kind === "cut") {
    const parts = (a.parts || []).map((p) => ({ text: text(p.text, 120), keep: p.keep === true })).filter((p) => p.text);
    if (parts.length >= 3 && parts.some((p) => p.keep) && parts.some((p) => !p.keep)) return { ...base, parts };
  }
  if (base.kind === "match") {
    const pairs = (a.pairs || []).map((p) => ({ left: text(p.left, 30), right: text(p.right, 70) })).filter((p) => p.left && p.right);
    if (pairs.length === 3 && new Set(pairs.map((p) => p.left.toLowerCase())).size === 3 && new Set(pairs.map((p) => p.right.toLowerCase())).size === 3) return { ...base, pairs };
  }
  return null;
}

export async function bridgeLesson({ resume, jd, skill, provider, model }) {
  resume = need(resume, LIMITS.resume, "your resume");
  jd = need(jd, LIMITS.jd, "the job description");
  skill = need(skill, 200, "a skill");
  const out = await ask({ provider, model, system: LESSON_SYSTEM, prompt: `${fence("resume", resume)}\n\n${fence("job_description", jd)}\n\n${fence("question", skill)}`, schema: LESSON_SCHEMA, mock: () => mockLesson(skill) });
  const options = out.quiz.options.map((o) => text(o, 120)).filter(Boolean);
  if (options.length !== 3 || out.ideas.length !== 3) throw new AiError("bad_output", "That lesson came out incomplete. Please try again.");
  return {
    title: text(out.title, 60), known: text(out.known, 400), idea: text(out.idea, 500), example: text(out.example, 700),
    quiz: { question: text(out.quiz.question, 240), options, answer: out.quiz.answer, why: text(out.quiz.why, 300) },
    ask: text(out.ask, 240), ideas: out.ideas.map((i) => ({ name: text(i.name, 40), hint: text(i.hint, 120), nudge: text(i.nudge, 120) })),
    starter: text(out.starter, 240), model_answer: text(out.model_answer, 600), activity: checkActivity(out.activity),
  };
}

// ---------- did they explain it? ----------
export const CHECK_SYSTEM = `You check whether a beginner's explanation covers three ideas. Be kind but honest. Simple words and imperfect grammar are fine.
${DATA_RULE}

For each idea, in the order given:
- covered: true only if the <answer> really expresses it, in any words.
- quote: the exact words from the <answer> that express it, copied word for word. Empty if not covered.
Then:
- wrong: if the answer says something factually wrong, one short sentence correcting it. Otherwise empty.
- say: one short, specific sentence of feedback.`;
export const CHECK_SCHEMA = obj({ ideas: { type: "array", maxItems: 3, items: obj({ covered: { type: "boolean" }, quote: S }) }, wrong: S, say: S });

export async function bridgeCheck({ question, ideas, answer, provider, model }) {
  question = need(question, 300, "a question");
  answer = need(answer, LIMITS.answer, "your answer");
  const names = (Array.isArray(ideas) ? ideas : []).slice(0, 3).map((i) => `${text(i?.name, 40)}: ${text(i?.hint, 120)}`);
  if (names.length !== 3) throw new AiError("bad_input", "Open the lesson again first.");
  const out = await ask({ provider, model, quick: true, system: CHECK_SYSTEM, prompt: `${fence("question", question)}\n\nIdeas:\n${names.map((n, i) => `${i + 1}. ${n}`).join("\n")}\n\n${fence("answer", answer)}`, schema: CHECK_SCHEMA,
    mock: () => { const w = answer.split(/\s+/); return { ideas: [0, 1, 2].map((i) => ({ covered: w.length >= (i + 1) * 5, quote: w.slice(0, 5).join(" ") })), wrong: "", say: "(Mock) Longer answers count as covering more ideas." }; } });
  // An idea counts only if the AI can point at the person's own words for it.
  const covered = [0, 1, 2].map((i) => Boolean(out.ideas[i]?.covered && isGrounded(out.ideas[i].quote, answer)));
  const wrong = text(out.wrong, 300);
  return { covered, wrong, say: text(out.say, 240), passed: covered.every(Boolean) && !wrong };
}

// ---------- practice mode ----------
function mockMap(resume, jd) {
  const bullets = (t) => t.split("\n").map((l) => l.match(/^\s*[-•*]\s+(.{10,180})$/)?.[1]?.trim()).filter(Boolean);
  const mine = bullets(resume);
  const lines = bullets(jd).slice(0, 5);
  return { plain: "(Mock) You'd build and look after the tools other teams use every day.",
    skills: (lines.length ? lines : [jd.split("\n").find((l) => l.trim().length > 10) || jd]).map((l, i) => ({
      name: l.split(/\s+/).slice(0, 3).join(" ").replace(/[,.]$/, ""), jd_line: l, means: "(Mock) A plain explanation would be here.", level: LEVELS[(i + 1) % 3], builds_on: mine[i % Math.max(1, mine.length)] || "" })) };
}
function mockLesson(skill) {
  return { title: "(Mock) Keys and values", known: "A coat check gives you a ticket. Later, the ticket gets your coat back.", idea: "A lookup table works the same way. You store a value under a key, then use the key to find it.", example: 'stock["apples"] = 5\nstock["apples"]  → 5',
    quiz: { question: "At the coat check, what is the key?", options: ["The coat", "The ticket", "The counter"], answer: 1, why: "The ticket is what you use to find the coat." },
    ask: `(Mock) How would you explain ${skill} to a teammate?`,
    ideas: [{ name: "The key", hint: "What do you look things up by?", nudge: "Say what you use to find it." }, { name: "The value", hint: "What do you get back?", nudge: "Say what is stored." }, { name: "The reason", hint: "When does it help?", nudge: "Say when you'd use it." }],
    starter: "It stores a ___ under a ___, so I can ___.", model_answer: "It stores a value under a key, so I can find it quickly. I'd use it to look up a customer by their ID.",
    activity: { kind: ["sort", "cut", "match"][skill.length % 3], goal: "Find the late orders", took: "(Mock) You asked for only the rows you need. That's a query.",
      drawers: [{ name: "Customers", cards: [{ text: "Lee", detail: "Leeds", right: false }, { text: "Rosa", detail: "Hull", right: false }] },
        { name: "Orders", cards: [{ text: "Lee", detail: "Late", right: true }, { text: "Kim", detail: "On time", right: false }, { text: "Amir", detail: "Late", right: true }] },
        { name: "Products", cards: [{ text: "Lamp", detail: "£20", right: false }, { text: "Desk", detail: "£90", right: false }] }],
      parts: [{ text: "Hi, just wanted to quickly say that", keep: false }, { text: "the report is late", keep: true }, { text: "and basically the reason is that", keep: false }, { text: "the data came in wrong", keep: true }],
      pairs: [{ left: "Key", right: "what you look it up by" }, { left: "Value", right: "what you get back" }, { left: "Table", right: "where they are kept" }] } };
}
