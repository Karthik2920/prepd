// The Room: after a practice interview, three AI panelists discuss the candidate and vote.
// Also the surprise question. As everywhere in Prepd, the AI suggests and code verifies:
// a panelist may only criticise or praise words the candidate really said.
import { ask } from "./ai.js";
import { AiError } from "./errors.js";
import { fence, DATA_RULE } from "./prompts.js";
import { groundedOnly, isGrounded, unverifiedNumbers } from "./ground.js";

const LIMITS = { resume: 12_000, jd: 8_000, question: 1_000, answer: 4_000, exchanges: 10 };
export const VOTES = ["yes", "unsure", "no"];
const text = (v, max) => String(v ?? "").trim().slice(0, max);

export const PANEL_SYSTEM = `You write a short, realistic discussion between three interviewers after a candidate has left a practice interview.
${DATA_RULE}

Create exactly three panelists suited to the job: a recruiter, the hiring manager, and a senior person who does this work. For each:
- role: a job title only, no personal name. cares: what they look for, under 6 words.
- vote: "yes", "unsure" or "no". reason: one short sentence.

Then write lines: 7-10 lines of natural spoken discussion. They should disagree about something real. Each line is one or two short sentences.
- speaker: 0, 1 or 2, matching the panelists.
- tone: "praise", "concern" or "neutral".
- text: what they say, in plain words. Refer to the person as "the candidate" or "they".
- quote: for praise and concern, the exact words from an <answer> it is about, copied word for word (3-20 words). Empty for neutral lines.

Judge ONLY the content of the answers. Never mention or guess age, gender, accent, nationality, health, family or background, and never judge a typo.
Never claim to work at, or speak for, the real company. Be honest and fair, never cruel. Never invent anything the candidate said.

deciding_question: the number of the question whose answer hurt them most (or, if all votes are yes, helped most).
fix: one instruction under 16 words that would improve that answer.`;

export const PANEL_SCHEMA = {
  type: "object",
  properties: {
    panelists: { type: "array", maxItems: 3, items: { type: "object",
      properties: { role: { type: "string" }, cares: { type: "string" }, vote: { type: "string", enum: VOTES }, reason: { type: "string" } }, required: ["role", "cares", "vote", "reason"] } },
    lines: { type: "array", maxItems: 10, items: { type: "object",
      properties: { speaker: { type: "integer", minimum: 0, maximum: 2 }, tone: { type: "string", enum: ["praise", "concern", "neutral"] }, text: { type: "string" }, quote: { type: "string" } }, required: ["speaker", "tone", "text", "quote"] } },
    deciding_question: { type: "integer" },
    fix: { type: "string" },
  },
  required: ["panelists", "lines", "deciding_question", "fix"],
};

export function panelPrompt({ jd, exchanges, retried }) {
  const body = exchanges.map((x) => `Question ${x.n}:\n${fence("question", x.question)}\n${fence("answer", x.answer)}`).join("\n\n");
  const again = retried ? `\n\nThe candidate came back and answered question ${retried} again. Its answer above is the new one. Discuss what changed your minds, or say plainly if it didn't.` : "";
  return `${fence("job_description", jd)}\n\n${body}${again}`;
}

export async function panel({ jd, exchanges, retried = 0, provider, model }) {
  jd = text(jd, LIMITS.jd);
  if (!jd) throw new AiError("bad_input", "Please add the job description.");
  const list = (Array.isArray(exchanges) ? exchanges : []).slice(0, LIMITS.exchanges)
    .map((x) => ({ n: Number(x?.n) || 0, question: text(x?.question, LIMITS.question), answer: text(x?.answer, LIMITS.answer) }))
    .filter((x) => x.n > 0 && x.question && x.answer);
  if (!list.length) throw new AiError("bad_input", "Answer at least one question first.");
  retried = list.some((x) => x.n === Number(retried)) ? Number(retried) : 0;

  const out = await ask({ provider, model, quick: true, system: PANEL_SYSTEM, prompt: panelPrompt({ jd, exchanges: list, retried }), schema: PANEL_SCHEMA, mock: () => mockPanel(list, retried) });
  if (out.panelists.length !== 3) throw new AiError("bad_output", "The panel didn't show up. Please try again.");
  const said = list.map((x) => x.answer).join("\n");
  const asked = list.map((x) => x.question).join("\n");
  const lines = out.lines
    .map((l) => ({ speaker: l.speaker, tone: l.tone, text: text(l.text, 320), quote: isGrounded(l.quote, said) ? text(l.quote, 240) : "" }))
    // An opinion about words the candidate never said is dropped, and so is an invented number.
    .filter((l) => l.text && (l.tone === "neutral" || l.quote) && !unverifiedNumbers(l.text, said, asked, jd).length);
  if (lines.length < 3) throw new AiError("bad_output", "The panel's discussion didn't pass Prepd's checks. Please try again.");
  const panelists = out.panelists.map((p, i) => {
    // A "no" must rest on something real. With no checked concern left, it becomes "unsure".
    const backed = lines.some((l) => l.speaker === i && l.tone === "concern");
    return { role: text(p.role, 40), cares: text(p.cares, 60), vote: p.vote === "no" && !backed ? "unsure" : p.vote, reason: text(p.reason, 200) };
  });
  const deciding = list.some((x) => x.n === out.deciding_question) ? out.deciding_question : list[0].n;
  return { panelists, lines, deciding_question: deciding, fix: text(out.fix, 160), removed: out.lines.length - lines.length };
}

// Practice mode: a believable panel built from the real answers.
function mockPanel(list, retried) {
  const cut = (s) => s.split(/\s+/).slice(0, 9).join(" ");
  const len = (s) => s.split(/\s+/).length;
  const weak = [...list].sort((a, b) => len(a.answer) - len(b.answer))[0];
  const best = [...list].sort((a, b) => len(b.answer) - len(a.answer))[0];
  const hurt = retried ? list.find((x) => x.n === retried) : weak;
  const good = Boolean(retried);
  return {
    panelists: [
      { role: "Recruiter", cares: "Clear communication", vote: "yes", reason: "(Mock) Easy to follow." },
      { role: "Hiring manager", cares: "Ownership and results", vote: good ? "yes" : "no", reason: "(Mock) I need to see their own part." },
      { role: "Senior teammate", cares: "Depth", vote: good ? "yes" : "unsure", reason: "(Mock) I wanted one more detail." },
    ],
    lines: [
      { speaker: 0, tone: "neutral", text: "(Mock) So, what did we think?", quote: "" },
      { speaker: 0, tone: "praise", text: "I found them easy to follow here.", quote: cut(best.answer) },
      { speaker: 1, tone: good ? "praise" : "concern", text: good ? "That answer is clearer now. I can see their part." : "I still couldn't tell which part was theirs.", quote: cut(hurt.answer) },
      { speaker: 2, tone: good ? "praise" : "concern", text: good ? "Agreed. That was the detail I was missing." : "I wanted to know how they knew it worked.", quote: cut(hurt.answer) },
      { speaker: 0, tone: "neutral", text: good ? "Then we agree." : "They might do better with one more try.", quote: "" },
    ],
    deciding_question: hurt.n,
    fix: "Say which part you did, and how you knew it worked.",
  };
}

// ---------- the surprise question ----------
export const SURPRISE_SYSTEM = `You are an interviewer who wants to see how a candidate handles a question they did not prepare for.
${DATA_RULE}

Write ONE question for this job that is different in angle from every question already asked, but still fair and realistic for the role.
It may reuse a familiar theme from an unexpected side, or ask how they'd approach something new. Not a riddle, not a trick, nothing personal.
- question: under 30 words.
- testing: one sentence on what it really tests.
- clue: a gentle nudge under 16 words, pointing at the kind of story or idea that could help. Never the answer.
- evidence: 0-2 lines copied word for word from the <resume> they could draw on.`;

export const SURPRISE_SCHEMA = {
  type: "object",
  properties: { question: { type: "string" }, testing: { type: "string" }, clue: { type: "string" }, evidence: { type: "array", maxItems: 2, items: { type: "string" } } },
  required: ["question", "testing", "clue", "evidence"],
};

export async function surprise({ resume, jd, asked, provider, model }) {
  resume = text(resume, LIMITS.resume);
  jd = text(jd, LIMITS.jd);
  if (!resume || !jd) throw new AiError("bad_input", "Please add your resume and the job.");
  const before = (Array.isArray(asked) ? asked : []).slice(0, 12).map((q) => text(q, LIMITS.question)).filter(Boolean);
  const prompt = `${fence("resume", resume)}\n\n${fence("job_description", jd)}\n\nAlready asked:\n${before.map((q) => fence("question", q)).join("\n")}`;
  const out = await ask({ provider, model, quick: true, system: SURPRISE_SYSTEM, prompt, schema: SURPRISE_SCHEMA,
    mock: () => ({ question: "(Mock) Tell me about a plan of yours that fell apart. What did you do next?", testing: "(Mock) Whether you can adapt.", clue: "Think of a time something changed late.", evidence: [] }) });
  const question = text(out.question, 300);
  if (!question || before.includes(question)) throw new AiError("bad_output", "No surprise question this time.");
  return { question, kind: "behavioral", testing: text(out.testing, 240), clue: text(out.clue, 160), jd_link: "", evidence: groundedOnly(out.evidence, resume).slice(0, 2), outline: [], keywords: [], surprise: true };
}
