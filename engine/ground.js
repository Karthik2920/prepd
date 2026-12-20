// Grounding guard: plain code (no AI) that checks the model's output against the
// candidate's own text. Used by every feature to filter quotes and flag invented numbers.

// Make two texts comparable: same quote/dash characters, no bullets, lowercase,
// single spaces. A PDF often turns "don't" into "don’t" or a list into "• item",
// and we don't want that to count as a mismatch.
export function norm(s) {
  return String(s || "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[•▪◦●■\u00B7]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Is this quote really in one of the sources? The model may shorten a quote with
// "..." so each piece between the dots must appear. Tiny pieces (< 3 chars) are ignored.
export function isGrounded(quote, ...sources) {
  const parts = String(quote || "")
    .split(/\.{3}|…/)
    .map((p) => norm(p).replace(/^[\s"'.,;:-]+|[\s"'.,;:-]+$/g, ""))
    .filter((p) => p.length >= 3);
  if (!parts.length) return false;
  const haystack = sources.map(norm).join("\n");
  return parts.every((p) => haystack.includes(p));
}

// Keep only the quotes that pass the check.
export function groundedOnly(quotes, ...sources) {
  if (!Array.isArray(quotes)) return [];
  return quotes.filter((q) => typeof q === "string" && isGrounded(q, ...sources));
}

// Every number in a text, skipping [bracketed placeholders]. "1,200" -> "1200".
export function numbersIn(s) {
  const text = String(s || "").replace(/\[[^\]]*\]/g, " ");
  const found = text.match(/\d[\d,]*(?:\.\d+)?/g) || [];
  return [...new Set(found.map((n) => n.replace(/,/g, "")))];
}

// Numbers in `text` that appear in none of the sources: possibly invented.
export function unverifiedNumbers(text, ...sources) {
  const known = new Set(sources.flatMap(numbersIn));
  return numbersIn(text).filter((n) => !known.has(n));
}
