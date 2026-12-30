// The four features. Each one: clean the input, ask the AI, verify the answer against
// the user's own text, and compute anything that must be trustworthy in plain code.
import { ask } from "./ai.js";
import { AiError } from "./errors.js";
import { groundedOnly, isGrounded, placeholdersIn, unverifiedNumbers } from "./ground.js";
import * as P from "./prompts.js";
import * as M from "./mock-data.js";

export const LIMITS = { resume: 12_000, jd: 8_000, question: 1_000, answer: 4_000, message: 2_000, turns: 10 };
const TYPES = ["mixed", "behavioral", "technical", "recruiter", "resume", "negotiation"];
const LEVEL_IDS = ["entry", "mid", "senior"];
export const SCORE_KEYS = ["relevance", "structure", "specificity", "role_fit", "credibility", "standout"];
const COUNTS = [3, 5, 8];

// Trim and cap a text input. The screens show the limits; this is the backstop.
function clean(value, max, label, required = true) {
  const s = String(value ?? "").trim();
  if (required && !s) throw new AiError("bad_input", `Please add ${label}.`);
  return s.slice(0, max);
}
const tidy = (list, max) => list.map((s) => s.trim()).filter(Boolean).slice(0, max);

// ---------- Fit Analysis ----------
const IMPORTANCE_WEIGHT = { must_have: 2, nice_to_have: 1 };
const STATUS_CREDIT = { met: 1, partial: 0.5, missing: 0 };

// 0-100, computed by code from the labelled requirements. Must-haves count double.
export function matchScore(requirements) {
  let total = 0;
  let earned = 0;
  for (const r of requirements) {
    const w = IMPORTANCE_WEIGHT[r.importance];
    total += w;
    earned += w * STATUS_CREDIT[r.status];
  }
  return total ? Math.round((100 * earned) / total) : null;
}

export async function analyzeFit({ resume, jd, provider, model }) {
  resume = clean(resume, LIMITS.resume, "your resume");
  jd = clean(jd, LIMITS.jd, "the job description");
  const out = await ask({
    provider, model, system: P.FIT_SYSTEM, prompt: P.fitPrompt({ resume, jd }), schema: P.FIT_SCHEMA,
    mock: () => M.mockFit({ resume, jd }),
  });
  if (!out.input_ok) return notUsable(out.input_problem);

  // Keep only requirements really in the JD. A "met" with no real proof becomes "partial".
  const requirements = out.requirements
    .filter((r) => isGrounded(r.requirement, jd))
    .map((r) => {
      const evidence = groundedOnly(r.evidence, resume).slice(0, 2);
      const status = r.status === "met" && !evidence.length ? "partial" : r.status;
      return { requirement: r.requirement.trim(), importance: r.importance, status, evidence, advice: r.advice.trim(), downgraded: status !== r.status };
    });
  // A talking point with no real resume line behind it is dropped.
  const talking_points = out.talking_points
    .map((t) => ({ point: t.point.trim(), why: t.why.trim(), evidence: groundedOnly(t.evidence, resume).slice(0, 2) }))
    .filter((t) => t.evidence.length);

  const count = (s) => requirements.filter((r) => r.status === s).length;
  return {
    input_ok: true,
    input_problem: "",
    summary: out.summary.trim(),
    match_score: matchScore(requirements),
    counts: { met: count("met"), partial: count("partial"), missing: count("missing") },
    requirements,
    talking_points,
    removed: out.requirements.length - requirements.length, // requirements the AI didn't quote correctly
  };
}

// ---------- Mock Interview: questions ----------
export async function generateQuestions({ resume, jd, type = "mixed", count = 5, level = "entry", companyStyle = "", provider, model }) {
  companyStyle = String(companyStyle || "").replace(/[^\w&.' -]/g, "").trim().slice(0, 60); // a company name, nothing else
  resume = clean(resume, LIMITS.resume, "your resume");
  jd = clean(jd, LIMITS.jd, "the job description");
  if (!TYPES.includes(type)) type = "mixed";
  count = COUNTS.includes(Number(count)) ? Number(count) : 5;
  if (!LEVEL_IDS.includes(level)) level = "entry";

  const out = await ask({
    provider, model, system: P.QUESTIONS_SYSTEM, prompt: P.questionsPrompt({ resume, jd, type, count, level, companyStyle }), schema: P.QUESTIONS_SCHEMA,
    mock: () => M.mockQuestions({ resume, jd, type, count }),
  });
  if (!out.input_ok) return { ...notUsable(out.input_problem), role_title: "", questions: [] };

  const questions = out.questions.slice(0, count).map((q, i) => ({
    id: i + 1,
    question: q.question.trim(),
    kind: q.kind,
    testing: q.testing.trim(),
    jd_link: isGrounded(q.jd_link, jd) ? q.jd_link.trim() : "",
    evidence: groundedOnly(q.evidence, resume).slice(0, 3),
    // Hints: cues, not an answer. A cue with a number that isn't in the resume or job is dropped.
    outline: q.outline
      .map((o) => ({ label: o.label.trim().slice(0, 24), cue: o.cue.trim().slice(0, 140) }))
      .filter((o) => o.label && o.cue && !unverifiedNumbers(o.cue, resume, jd).length)
      .slice(0, 5),
    keywords: groundedOnly(q.keywords, jd).map((k) => k.trim()).slice(0, 5),
  }));
  if (!questions.length) throw new AiError("bad_output", "The AI didn't write any questions. Please try again.");
  return { input_ok: true, input_problem: "", role_title: out.role_title.trim(), questions };
}

// ---------- Mock Interview: feedback ----------
// ---------- Follow-up question ----------
// The interviewer probes one thing the candidate actually said. The AI must quote the words it's
// asking about; if that quote isn't really in the answer, the follow-up is dropped (no follow-up
// is better than one about something the candidate never said).
export async function followUp({ resume, jd, question, answer, provider, model }) {
  resume = clean(resume, LIMITS.resume, "", false);
  jd = clean(jd, LIMITS.jd, "the job description");
  question = clean(question, LIMITS.question, "a question");
  answer = clean(answer, LIMITS.answer, "your answer");
  const out = await ask({
    provider, model, quick: true, system: P.FOLLOWUP_SYSTEM, prompt: P.followUpPrompt({ resume, jd, question, answer }), schema: P.FOLLOWUP_SCHEMA,
    mock: () => M.mockFollowUp({ answer }),
  });
  const q = out.follow_up.trim().slice(0, 300);
  const about = out.about.trim();
  if (!out.needed || !q || !about || !isGrounded(about, answer)) return { needed: false, follow_up: "", about: "" };
  return { needed: true, follow_up: q, about };
}

// A quote is only shown if the person really said it.
const ownWords = (quote, said) => {
  const q = String(quote || "").trim().replace(/^["“]+|["”]+$/g, "").slice(0, 240);
  return q && isGrounded(q, said) ? q : "";
};

// Models sometimes escape quotes twice, which would show a backslash on screen.
const plainQuotes = (text) => String(text || "").replace(/\\+(?=["'])/g, "");
const fixText = (t) => plainQuotes(t).trim().slice(0, 160);
const fixWhy = (t) => plainQuotes(t).trim().slice(0, 200);

// The fix is written first, so it can be shown while the scores are still coming. Reads the finished
// text fields out of half-written JSON; null until all four are there.
export function earlyFix(json, said) {
  const get = (key) => { const m = json.match(new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`)); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
  const [fix, why, weak, strong] = ["fix", "fix_why", "weak_quote", "strong_quote"].map(get);
  if (!fix?.trim() || why === null || weak === null || strong === null) return null;
  return { fix: fixText(fix), fix_why: fixWhy(why), weak_quote: ownWords(weak, said), strong_quote: ownWords(strong, said) };
}

export async function getFeedback({ resume, jd, question, answer, followUp: probe = "", followAnswer = "", level = "entry", type = "", provider, model, onEarly }) {
  if (!TYPES.includes(type)) type = "";
  if (!LEVEL_IDS.includes(level)) level = "entry";
  resume = clean(resume, LIMITS.resume, "your resume");
  jd = clean(jd, LIMITS.jd, "the job description");
  question = clean(question, LIMITS.question, "a question");
  answer = clean(answer, LIMITS.answer, "your answer"); // empty answers never reach the AI
  probe = clean(probe, LIMITS.question, "", false);
  followAnswer = clean(followAnswer, LIMITS.answer, "", false);
  const said = followAnswer ? `${answer}\n${followAnswer}` : answer; // everything the candidate said
  let shown = false;
  const onPartial = onEarly && ((json) => { if (shown) return; const early = earlyFix(json, said); if (early) { shown = true; onEarly(early); } });

  const out = await ask({
    provider, model, quick: true, onPartial, system: P.FEEDBACK_SYSTEM, prompt: P.feedbackPrompt({ resume, jd, question, answer, followUp: probe, followAnswer, level, type }), schema: P.FEEDBACK_SCHEMA,
    mock: () => M.mockFeedback({ resume, answer: said }),
  });
  // Scores are already checked to be whole numbers from 1 to 5 by validate() in ai.js.
  const s = out.scores;
  const improved = out.improved_answer.trim();
  return {
    scores: s,
    average: Math.round((SCORE_KEYS.reduce((n, k) => n + s[k], 0) / SCORE_KEYS.length) * 10) / 10,
    verdict: out.verdict.trim(),
    strengths: tidy(out.strengths, 3),
    gaps: tidy(out.gaps, 3),
    fix: fixText(out.fix) || tidy(out.gaps, 1)[0] || out.drill.exercise.trim().slice(0, 160), // the one thing shown first
    fix_why: fixWhy(out.fix_why),
    weak_quote: ownWords(out.weak_quote, said),
    strong_quote: ownWords(out.strong_quote, said),
    improved_answer: improved,
    placeholders: placeholdersIn(improved),
    used_evidence: groundedOnly(out.used_evidence, resume, said),
    unverified_numbers: unverifiedNumbers(improved, resume, said, question), // shown as a warning
    // One exercise for the weakest area. Its focus must be a real score key; otherwise use the lowest score.
    drill: { focus: SCORE_KEYS.includes(out.drill.focus) ? out.drill.focus : SCORE_KEYS.reduce((lo, k) => (s[k] < s[lo] ? k : lo)), exercise: out.drill.exercise.trim().slice(0, 400) },
  };
}

// ---------- Resume bullet rewrites ----------
// Each suggestion must quote a real resume line, and may not add numbers that aren't in it.
// Anything else is dropped: a rewrite that invents results would hurt, not help.
export async function rewriteBullets({ resume, jd, provider, model }) {
  resume = clean(resume, LIMITS.resume, "your resume");
  jd = clean(jd, LIMITS.jd, "the job description");
  const out = await ask({
    provider, model, system: P.BULLETS_SYSTEM, prompt: P.bulletsPrompt({ resume, jd }), schema: P.BULLETS_SCHEMA,
    mock: () => M.mockBullets({ resume }),
  });
  const rewrites = out.rewrites
    .map((r) => ({ original: r.original.trim(), rewrite: r.rewrite.trim().slice(0, 300), why: r.why.trim().slice(0, 160) }))
    .filter((r) => r.original && r.rewrite && isGrounded(r.original, resume) && !unverifiedNumbers(r.rewrite, r.original).length)
    .map((r) => ({ ...r, original: r.original.replace(/^[-•*]\s*/, ""), placeholders: placeholdersIn(r.rewrite) })); // show the line without its bullet mark
  return { rewrites, removed: out.rewrites.length - rewrites.length };
}

// ---------- "Tell me about yourself" builder ----------
export async function buildPitch({ resume, jd, provider, model }) {
  resume = clean(resume, LIMITS.resume, "your resume");
  jd = clean(jd, LIMITS.jd, "the job description");
  const out = await ask({ provider, model, system: P.PITCH_SYSTEM, prompt: P.pitchPrompt({ resume, jd }), schema: P.PITCH_SCHEMA, mock: () => M.mockPitch({ resume }) });
  const pitch = out.pitch.trim();
  return { pitch, placeholders: placeholdersIn(pitch), used_evidence: groundedOnly(out.used_evidence, resume), unverified_numbers: unverifiedNumbers(pitch, resume) };
}

// ---------- Questions to ask them ----------
// Each question must build on a real line of the job description; others are dropped.
export async function questionsToAsk({ jd, provider, model }) {
  jd = clean(jd, LIMITS.jd, "the job description");
  const out = await ask({ provider, model, system: P.ASK_SYSTEM, prompt: P.askPrompt({ jd }), schema: P.ASK_SCHEMA, mock: () => M.mockAsk({ jd }) });
  const questions = out.questions
    .map((q) => ({ question: q.question.trim().slice(0, 300), about: q.about.trim(), why: q.why.trim().slice(0, 160) }))
    .filter((q) => q.question && isGrounded(q.about, jd));
  return { questions, removed: out.questions.length - questions.length };
}

// ---------- Coach Chat ----------
export async function chat({ resume, jd, messages, provider, model }) {
  resume = clean(resume, LIMITS.resume, "", false);
  jd = clean(jd, LIMITS.jd, "", false);
  const history = (Array.isArray(messages) ? messages : [])
    .slice(-LIMITS.turns)
    .map((m) => ({ role: m && m.role === "assistant" ? "assistant" : "user", content: String((m && m.content) || "").trim().slice(0, LIMITS.message) }))
    .filter((m) => m.content);
  if (!history.length || history[history.length - 1].role !== "user") throw new AiError("bad_input", "Please type a message.");

  const out = await ask({
    provider, model, quick: true, system: P.CHAT_SYSTEM, prompt: P.chatPrompt({ resume, jd, messages: history }), schema: P.CHAT_SCHEMA,
    mock: () => M.mockReply(history),
  });
  const reply = out.reply.trim();
  const said = history.filter((m) => m.role === "user").map((m) => m.content).join("\n");
  return {
    reply,
    follow_ups: tidy(out.follow_ups, 3).map((f) => f.slice(0, 120)),
    // Numbers the coach used that aren't in the resume, the job or anything the user typed.
    unverified_numbers: unverifiedNumbers(reply, resume, jd, said),
  };
}

function notUsable(problem) {
  return { input_ok: false, input_problem: (problem || "").trim() || "This doesn't look like a resume and a job description." };
}
