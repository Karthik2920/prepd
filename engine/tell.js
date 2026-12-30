// Stories without typing. The AI picks a few moments from the resume worth telling; the person talks;
// the AI asks for what's missing and turns it into a few words to remember.
// As everywhere in Prepd, the AI suggests and code verifies: every step must rest on words the person
// really said (or their own resume line), and no number may appear that they didn't give.
import { ask } from "./ai.js";
import { AiError } from "./errors.js";
import { fence, DATA_RULE } from "./prompts.js";
import { isGrounded, unverifiedNumbers, placeholdersIn } from "./ground.js";
import { bulletsOf } from "./mock-data.js";

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const S = { type: "string" };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties) });
export const USES = ["a hard problem", "a mistake", "teamwork", "a conflict", "leading", "learning fast", "pressure", "a result you're proud of"];
const MAX_PARTS = 3; // the first telling, then at most two short questions

// ---------- which stories to tell ----------
export const IDEAS_SYSTEM = `You help a candidate find stories for an interview. Pick the 3 moments in their resume most worth telling for this job.
${DATA_RULE}

Pick moments that show different things. Prefer something the person did over a list of tools. Skip anything in <already_told>.
- title: 3-8 plain words speaking to them, like "You fixed a login bug". Only facts from the line.
- line: the resume line it comes from, copied word for word.`;
export const IDEAS_SCHEMA = obj({ ideas: { type: "array", maxItems: 4, items: obj({ title: S, line: S }) } });

export async function storyIdeas({ resume, jd, have, provider, model }) {
  resume = text(resume, 12_000);
  if (!resume) throw new AiError("bad_input", "Please add your resume.");
  const told = (Array.isArray(have) ? have : []).slice(0, 20).map((h) => text(h, 300)).filter(Boolean);
  const prompt = `${fence("resume", resume)}\n\n${fence("job_description", text(jd, 8_000))}${told.length ? `\n\n${fence("already_told", told.join("\n"))}` : ""}`;
  const out = await ask({ provider, model, system: IDEAS_SYSTEM, prompt, schema: IDEAS_SCHEMA,
    mock: () => ({ ideas: bulletsOf(resume).filter((b) => !told.includes(b.line)).slice(0, 3).map((b) => ({ title: `You ${b.line.split(/\s+/).slice(0, 5).join(" ").replace(/^./, (c) => c.toLowerCase())}`, line: b.line })) }) });
  const seen = new Set();
  const ideas = out.ideas.map((i) => ({ title: text(i.title, 90), line: text(i.line, 300) }))
    .filter((i) => i.title && isGrounded(i.line, resume) && !unverifiedNumbers(i.title, i.line).length && !seen.has(i.line) && seen.add(i.line)).slice(0, 3);
  if (!ideas.length) throw new AiError("bad_output", "Prepd couldn't find a story in your resume this time.");
  return { ideas };
}

// ---------- from talking to a story ----------
export const SHAPE_SYSTEM = `You turn what a candidate said out loud into a short interview story they can remember.
${DATA_RULE}

They were speaking, so ignore filler words, false starts and repetition. Use ONLY facts in <said> and <resume_line>. Never add a reason, tool, feeling, result or number they did not give. No placeholders.
- title: 2-5 words they would recognise, like "The login bug".
- steps: 3-5 memory cues in the order it happened: what was wrong, what THEY did, how it ended. For each:
  - words: 1-4 words.
  - quote: the words from <said> or <resume_line> it rests on, copied word for word (2-15 words).
- text: the story in the first person, 40-110 words, in their own words but tidied. It should sound spoken. Leave out anything they said they don't know or remember: just end on the last thing they did.
- uses: 1-3 kinds of question this story could honestly answer, from the allowed list.
- missing: if it is unclear what THEY personally did, or how it ended, one friendly question of at most 10 words asking for the more important one. Otherwise empty. Never ask again about something they already answered or said they don't know.`;
export const SHAPE_SCHEMA = obj({ title: S, steps: { type: "array", maxItems: 5, items: obj({ words: S, quote: S }) }, text: S, uses: { type: "array", maxItems: 3, items: { type: "string", enum: USES } }, missing: S });

export async function shapeStory({ seed, parts, done = false, provider, model }) {
  seed = text(seed, 300);
  const said = (Array.isArray(parts) ? parts : []).slice(0, MAX_PARTS + 1).map((p) => ({ question: text(p?.question, 400), said: text(p?.said, 4_000) })).filter((p) => p.said);
  if (!said.length) throw new AiError("bad_input", "Tell the story first.");
  const own = said.map((p) => p.said);
  const prompt = `${seed ? `${fence("resume_line", seed)}\n\n` : ""}${said.map((p) => `${fence("question", p.question)}\n${fence("said", p.said)}`).join("\n\n")}`;
  const out = await ask({ provider, model, quick: true, system: SHAPE_SYSTEM, prompt, schema: SHAPE_SCHEMA, mock: () => mockShape(said) });

  const made = (s) => unverifiedNumbers(s, seed, ...own).length > 0 || placeholdersIn(s).length > 0;
  const steps = out.steps.map((s) => ({ words: text(s.words, 60), quote: text(s.quote, 200) })).filter((s) => s.words && isGrounded(s.quote, seed, ...own) && !made(s.words));
  const tidy = text(out.text, 2_000);
  return {
    title: made(out.title) ? "" : text(out.title, 60),
    steps: steps.length >= 2 ? steps : [],
    text: tidy && !made(tidy) ? tidy : own.join(" "), // an invented number: keep their own words instead
    uses: [...new Set(out.uses)].slice(0, 3),
    missing: done || said.length >= MAX_PARTS ? "" : text(out.missing, 120),
  };
}

function mockShape(said) {
  const all = said.map((p) => p.said).join(" ");
  const sentences = said.flatMap((p) => p.said.split(/(?<=[.!?])\s+/)).filter((s) => s.split(/\s+/).length > 2);
  const steps = (sentences.length ? sentences : [all]).slice(0, 4).map((s) => { const words = s.split(/\s+/).slice(0, 4).join(" ").replace(/[.,!?]+$/, ""); return { words, quote: words }; });
  return { title: `(Mock) ${all.split(/\s+/).slice(0, 4).join(" ").replace(/[.,!?]+$/, "")}`, steps, text: all, uses: ["a hard problem", "teamwork"], missing: said.length === 1 ? "(Mock) How did it end?" : "" };
}
