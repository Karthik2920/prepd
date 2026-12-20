// Runs all four features on the sample resume and JD.
// `npm run try:engine` (mock, free) or `npm run try:engine -- claude` / `-- codex` (real, uses your plan).
import { analyzeFit, generateQuestions, getFeedback, chat } from "../engine/coach.js";
import { SAMPLE_RESUME as resume, SAMPLE_JD as jd } from "../engine/sample.js";

const provider = process.argv[2] || "mock";
const timed = async (label, fn) => {
  const t = Date.now();
  const out = await fn();
  console.log(`\n=== ${label} (${((Date.now() - t) / 1000).toFixed(1)}s) ===`);
  return out;
};

const fit = await timed("Fit Analysis", () => analyzeFit({ resume, jd, provider }));
console.log(`Match: ${fit.match_score}%  met ${fit.counts.met} · partial ${fit.counts.partial} · missing ${fit.counts.missing}  (removed by guard: ${fit.removed})`);
console.log(fit.summary);
for (const r of fit.requirements) console.log(` ${{ met: "✅", partial: "🟡", missing: "❌" }[r.status]} [${r.importance}] ${r.requirement}${r.evidence[0] ? `\n      proof: "${r.evidence[0]}"` : ""}${r.downgraded ? "  (downgraded: proof not found)" : ""}`);
console.log("Talking points:");
for (const t of fit.talking_points) console.log(` - ${t.point}`);

const qs = await timed("Questions", () => generateQuestions({ resume, jd, type: "mixed", count: 3, provider }));
for (const q of qs.questions) console.log(`\n${q.id}. [${q.kind}] ${q.question}\n   testing: ${q.testing}\n   JD: "${q.jd_link}"\n   draw on: ${q.evidence.map((e) => `"${e}"`).join(" | ")}`);

const answer = "At my internship there was a login bug. I looked into it, found the problem with validation and fixed it, and I added a test so it wouldn't happen again.";
const q1 = qs.questions[0].question;
const fb = await timed("Feedback on question 1", () => getFeedback({ resume, jd, question: q1, answer, provider }));
console.log(`Scores ${JSON.stringify(fb.scores)}  average ${fb.average}\n${fb.verdict}`);
console.log(`Gaps: ${fb.gaps.join(" / ")}`);
console.log(`\nImproved answer:\n${fb.improved_answer}`);
console.log(`\nPlaceholders to fill: ${fb.placeholders.length}   Unverified numbers: ${fb.unverified_numbers.join(", ") || "none"}`);

const c = await timed("Chat", () => chat({ resume, jd, messages: [{ role: "user", content: "Which of my projects should I mention first for this job, in one or two sentences?" }], provider }));
console.log(c.reply);
