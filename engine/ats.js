// ATS keyword check: does the resume contain the job's key terms? Applicant tracking systems
// (and recruiters skimming) look for the job's own words. This is plain code, no AI: the terms
// come from the job's requirements (already quoted from the job description by the fit analysis),
// minus generic words, and each is looked up in the resume.
import { keywordsOf } from "./stories.js";

const GENERIC = new Set(("experience years year strong good great excellent ability able skill knowledge working work understanding " +
  "familiarity familiar proficiency proficient solid plus bonus preferred required requirement nice using use including include " +
  "related relevant similar other new etc one two three team role candidate written verbal comfortable " +
  "professional another count counts field degree equivalent environment environments clear clearly high quality best practice " +
  "practices fast paced paced self motivated detail oriented passion passionate across within ideally least minimum internship " +
  // action verbs describe the work, they aren't the skills an ATS searches for
  "designing design designed building build built developing develop writing write creating create managing manage making " +
  "leading lead delivering deliver collaborating collaborate supporting support improving improve ensuring ensure").split(" "));

export function atsCheck(resume, requirements) {
  const have = keywordsOf(resume);
  const terms = new Map(); // term -> must-have?
  for (const r of requirements || []) {
    for (const t of keywordsOf(r.requirement)) {
      if (GENERIC.has(t) || /^\d/.test(t)) continue;
      terms.set(t, terms.get(t) || r.importance === "must_have");
    }
  }
  const list = [...terms].map(([term, must]) => ({ term, must, found: have.has(term) }))
    .sort((a, b) => Number(a.found) - Number(b.found) || Number(b.must) - Number(a.must));
  const found = list.filter((t) => t.found).length;
  return { terms: list, found, total: list.length, percent: list.length ? Math.round((found / list.length) * 100) : 0 };
}
