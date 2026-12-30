// The story bank: your best STAR stories, written once and reused for every job.
// Matching a story to a question is plain word overlap, done in code: instant, private,
// explainable ("matches: bug, users, test"). No AI involved, so nothing can be made up.
export const STORY_LIMITS = { stories: 200, title: 120, text: 4_000, tags: 8, tag: 30 };

const STOP = new Set(("a an and are as at be been but by can could did do does for from had has have how i if in into is it its " +
  "me my of on or our so that the their them then there these they this to was we were what when where which who why will with " +
  "would you your about after all also any because before being both each few more most other some such than too very just " +
  "tell time describe example give walk talk share told experience situation").split(" "));

// Words worth matching on: lowercase, no stopwords, simple plural folding.
// "bugs" -> "bug", "APIs" -> "api"; but names and words that only look plural stay as they are.
const KEEP = new Set(["kubernetes", "aws", "ios", "sales", "analytics", "statistics", "logistics", "devops", "sass", "news", "series",
  "pandas", "jenkins", "redis", "postgres", "express", "windows", "ops", "ads", "ux", "js"]);
const fold = (w) => (KEEP.has(w) || w.length < 4 || !w.endsWith("s") || /(ss|us)$/.test(w) || (w.endsWith("is") && w.length > 5) ? w : w.slice(0, -1));
export function keywordsOf(text) {
  const words = String(text || "").toLowerCase().match(/[a-z][a-z+#.-]{2,}/g) || [];
  return new Set(words.map((w) => fold(w.replace(/[.-]+$/, ""))).filter((w) => !STOP.has(w)));
}

// The stories that best fit a question: at least two meaningful words in common.
// Tags count double, because the user chose them on purpose.
export function matchStories(question, keywords, stories, limit = 2) {
  const want = keywordsOf(`${question} ${(keywords || []).join(" ")}`);
  if (!want.size) return [];
  return (Array.isArray(stories) ? stories : [])
    .map((s) => {
      const tags = keywordsOf((s.tags || []).join(" "));
      const words = keywordsOf(`${s.title} ${s.text} ${(s.uses || []).join(" ")}`);
      const shared = [...want].filter((w) => words.has(w) || tags.has(w));
      const score = shared.length + [...want].filter((w) => tags.has(w)).length;
      return { id: s.id, title: s.title, score, shared: shared.slice(0, 4) };
    })
    .filter((m) => m.shared.length >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// Practising from memory: which steps came up in what you said? Word overlap in code, so it's instant.
export function stepsCovered(steps, said) {
  const heard = keywordsOf(said);
  const enough = (s) => { const w = [...keywordsOf(s)]; return w.length > 0 && w.filter((x) => heard.has(x)).length / w.length >= 0.5; };
  return (Array.isArray(steps) ? steps : []).slice(0, 5).map((s) => enough(s?.words) || enough(s?.quote));
}
