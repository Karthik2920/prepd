// Realistic fake output built from the user's REAL inputs, for mock mode (no AI).
// Every quote is a real line from the resume or job description, so the grounding guard
// keeps it, and the screens look like they will with a real AI.

// Lines worth quoting: bullet points and sentences of a sensible length.
export function linesOf(text) {
  return String(text || "")
    .split(/\n|(?<=[.!?])\s+/)
    .map((l) => l.replace(/^[\s\-•*]+/, "").trim())
    .filter((l) => l.length >= 20 && l.length <= 180);
}

// Bullet points ("- ...", "• ...") carry the real content of resumes and job descriptions.
// Each comes with whether it sits under a "Nice to have" / "Preferred" heading.
export function bulletsOf(text) {
  let nice = false;
  const out = [];
  for (const raw of String(text || "").split("\n")) {
    if (/^\s*(nice to have|preferred|bonus|pluses)\b/i.test(raw)) nice = true;
    else if (/^\s*(requirements|qualifications|must have)\b/i.test(raw)) nice = false;
    const m = raw.match(/^\s*[-•*]\s+(.{15,180})$/);
    if (m) out.push({ line: m[1].trim(), nice });
  }
  return out;
}
// Prefer bullets; fall back to sentences when the text has no bullet points.
const contentLines = (text) => {
  const b = bulletsOf(text).map((x) => x.line);
  return b.length >= 2 ? b : linesOf(text).filter((l) => !l.includes("@"));
};

const short = (s, n = 90) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "..." : s);
const words = (s) => new Set(String(s).toLowerCase().match(/[a-z][a-z+#.]{2,}/g) || []);
const STOP = new Set(["and", "the", "for", "with", "our", "you", "your", "are", "experience", "years"]);

// The resume line sharing the most meaningful words with `line`, and how many it shares.
function bestMatch(line, resumeLines) {
  const target = [...words(line)].filter((w) => !STOP.has(w));
  let best = { line: "", shared: 0 };
  for (const r of resumeLines) {
    const rw = words(r);
    const shared = target.filter((w) => rw.has(w)).length;
    if (shared > best.shared) best = { line: r, shared };
  }
  return best;
}

export function mockQuestions({ resume, jd, type, count }) {
  const r = contentLines(resume);
  const j = contentLines(jd);
  if (!r.length || !j.length) return { input_ok: false, input_problem: "(Mock) The resume or job description looks empty.", role_title: "", questions: [] };
  const questions = Array.from({ length: count }, (_, i) => {
    const kind = type === "mixed" ? (i % 2 ? "technical" : "behavioral") : type === "technical" ? "technical" : "behavioral";
    const jdLine = j[i % j.length];
    const resumeLine = bestMatch(jdLine, r).line || r[i % r.length];
    return {
      question: kind === "behavioral"
        ? `Tell me about this experience: "${short(resumeLine)}" What was your role, and what was the result?`
        : `This role asks for: "${short(jdLine)}" How would you show that you can do it?`,
      kind,
      testing: `(Mock) Whether you can back up "${short(jdLine, 50)}" with real examples.`,
      jd_link: jdLine,
      evidence: [resumeLine],
      outline: kind === "behavioral"
        ? [
            { label: "Situation", cue: short(resumeLine, 60) },
            { label: "Task", cue: "what you were asked to do" },
            { label: "Action", cue: "the steps you took yourself" },
            { label: "Result", cue: "your result, e.g. time saved" },
          ]
        : [
            { label: "Approach", cue: "how you'd tackle it, step by step" },
            { label: "Example", cue: short(resumeLine, 60) },
            { label: "Trade-off", cue: "one choice you'd weigh and why" },
          ],
      keywords: [jdLine.split(/\s+/).slice(0, 3).join(" ")],
    };
  });
  const title = String(jd).split("\n").map((l) => l.trim()).find(Boolean) || "";
  return { input_ok: true, input_problem: "", role_title: short(title, 60), questions };
}

// A realistic probe for practice mode: about the answer's first sentence, quoted word for word.
export function mockFollowUp({ answer }) {
  const words = String(answer).split(/\s+/).filter(Boolean);
  if (words.length < 4) return { needed: false, about: "", follow_up: "" };
  return { needed: true, about: words.slice(0, Math.min(8, words.length)).join(" "), follow_up: "(Mock) What was your own part in that, and how did you know it worked?" };
}

export function mockFeedback({ resume, answer }) {
  const n = String(answer).split(/\s+/).filter(Boolean).length;
  const base = n < 40 ? 2 : n < 120 ? 3 : 4;
  const hasNumber = /\d/.test(answer);
  const line = contentLines(resume)[0] || "";
  const sentences = (String(answer).match(/[^.!?\n]+[.!?]?/g) || []).map((x) => x.trim()).filter((x) => x.length > 3);
  return {
    scores: { relevance: base, structure: base, specificity: Math.min(5, base + (hasNumber ? 1 : 0)), role_fit: base, credibility: base, standout: Math.max(1, base - 1) },
    verdict: `(Mock) A ${n}-word answer. Connect a real AI to get genuine feedback.`,
    strengths: [n >= 40 ? "Gives the interviewer something to work with." : "Gets to the point quickly."],
    gaps: [hasNumber ? "Explain the situation before the result." : "Add a measurable result."],
    improved_answer: `${line ? `In one of my roles, I did this: ${line}` : "[Pick a real example from your resume.]"} [Describe the situation and why it mattered.] My part was [what you were responsible for]. I [the specific steps you took]. As a result, [your result, e.g. time saved or users helped]. What I took from it was [one lesson that fits this job].`,
    used_evidence: line ? [line] : [],
    fix: hasNumber ? "(Mock) Start with the result, then explain how." : "(Mock) End with one number that shows it worked.",
    fix_why: "(Mock) They can't tell how big it was.",
    weak_quote: sentences.at(-1) || "",
    strong_quote: sentences.find((x) => /\d/.test(x)) || sentences[0] || "",
    drill: hasNumber
      ? { focus: "standout", exercise: "(Mock) Add one sentence on what you'd do differently next time, and why." }
      : { focus: "specificity", exercise: "(Mock) Rewrite only your last two sentences so the result has a number and a time frame." },
  };
}

export function mockFit({ resume, jd }) {
  const r = contentLines(resume);
  const jb = bulletsOf(jd);
  const j = (jb.length >= 2 ? jb : contentLines(jd).map((line) => ({ line, nice: false }))).slice(0, 12);
  if (!r.length || !j.length) return { input_ok: false, input_problem: "(Mock) The resume or job description looks empty.", summary: "", requirements: [], talking_points: [] };
  const pool = [...new Set([...r, ...linesOf(resume)])]; // search every resume line for proof
  const requirements = j.map(({ line, nice }) => {
    const m = bestMatch(line, pool);
    const status = m.shared >= 2 ? "met" : m.shared === 1 ? "partial" : "missing";
    return {
      requirement: line,
      importance: nice ? "nice_to_have" : "must_have",
      status,
      evidence: status === "missing" ? [] : [m.line],
      advice: status === "missing" ? "(Mock) Be honest about this gap and show how you'd learn it." : "(Mock) Prepare a short story that shows this.",
    };
  });
  const talking_points = requirements
    .filter((q) => q.status === "met")
    .slice(0, 3)
    .map((q) => ({ point: `(Mock) Lead with: ${short(q.evidence[0], 70)}`, why: q.requirement, evidence: q.evidence }));
  return {
    input_ok: true,
    input_problem: "",
    summary: "(Mock) Requirements matched to resume lines by shared keywords. Connect a real AI for a real analysis.",
    requirements,
    talking_points,
  };
}

export function mockReply(messages) {
  const last = messages[messages.length - 1].content;
  return {
    reply: `(Mock) You asked: "${short(last, 120)}"\n\nThis is a pretend reply so you can try the page. Pick Claude or ChatGPT at the top right to get real coaching.`,
    follow_ups: ["Can you make it shorter?", "What would a strong answer include?"],
  };
}

// Practice-mode rewrites: real resume bullets, re-led with an action verb and a placeholder result.
export function mockBullets({ resume }) {
  return {
    rewrites: bulletsOf(resume).slice(0, 3).map(({ line }) => ({
      original: line,
      rewrite: `(Mock) ${line.replace(/[.]$/, "")}, resulting in [your measurable result].`,
      why: "(Mock) Leads with the outcome the job cares about",
    })),
  };
}

export function mockPitch({ resume }) {
  const lines = contentLines(resume);
  return {
    pitch: `(Mock) I'm [your current role or study]. Most recently: ${lines[0] ? lines[0].replace(/^[-•*]\s*/, "").replace(/[.]$/, "") : "[your strongest experience]"}. Before that, [one more experience that fits this job]. What draws me to this role is [what draws you to this company and team], and I'd love to bring that here.`,
    used_evidence: lines[0] ? [lines[0]] : [],
  };
}

export function mockAsk({ jd }) {
  const lines = bulletsOf(jd).map((b) => b.line).slice(0, 3);
  return {
    questions: lines.map((l) => ({ question: `(Mock) What does great look like for "${short(l, 60)}" in the first six months?`, about: l, why: "(Mock) Shows you think about impact" })),
  };
}
