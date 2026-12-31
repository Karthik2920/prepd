// One request to Claude: fixed instructions, the person's words, and an answer in a fixed shape.
import Anthropic from "@anthropic-ai/sdk";

// Dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing.
// The spending limit depends on these: check them when changing the model.
export const PRICES = { "claude-sonnet-5-6": { in: 2, out: 10 }, "claude-haiku-5-5": { in: 0.1, out: 0.5 } };
export const MAX_OUT = 8000;

// Money is counted in millionths of a dollar: tokens × dollars-per-million is exactly that.
const spent = (u, p) => Math.ceil(((u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25) * p.in + (u.output_tokens || 0) * p.out);
export function costOf(usage, model) {
  const p = PRICES[model];
  // When a backup model stepped in, every attempt is listed and paid for.
  const all = (usage?.iterations || []).reduce((n, u) => n + spent(u, p), 0);
  return Math.max(all, spent(usage || {}, p));
}
// The most a request could cost: at least two characters per token, plus the longest answer.
export const mostItCouldCost = (chars, model) => Math.ceil((chars / 2) * PRICES[model].in + MAX_OUT * PRICES[model].out);

// Claude's strict answer format has no number ranges or list lengths. Small ranges become a list of
// allowed values; list lengths become a note. The app still checks and trims every answer.
export function apiSchema(s) {
  if (Array.isArray(s)) return s.map(apiSchema);
  if (!s || typeof s !== "object") return s;
  const { minimum, maximum, minItems, maxItems, ...rest } = s;
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k === "enum" || k === "required" ? v : apiSchema(v)]));
  if (out.type === "integer" && Number.isInteger(minimum) && Number.isInteger(maximum)) out.enum = Array.from({ length: maximum - minimum + 1 }, (_, i) => minimum + i);
  if (out.type === "array" && maxItems) out.description = `At most ${maxItems} items.`;
  if (out.type === "object" && out.properties) { out.additionalProperties = false; out.required = Object.keys(out.properties); }
  return out;
}

export function claudeAi({ client, model = process.env.PREPD_MODEL || "claude-sonnet-5-6" } = {}) {
  if (!PRICES[model]) throw new Error(`No price is set for ${model}.`);
  let api = client;
  return {
    model,
    // onStart: a new answer begins (forget any earlier text). onText: the next piece of it.
    async run({ system, schema, prompt, onStart, onText }) {
      api ||= new Anthropic({ maxRetries: 1, timeout: 100_000 });
      const sonnet = model.startsWith("claude-sonnet");
      const stream = api.beta.messages.stream({
        model, max_tokens: MAX_OUT, system,
        output_config: { effort: "low", format: { type: "json_schema", schema: apiSchema(schema) } },
        messages: [{ role: "user", content: prompt }],
        // If the model declines an ordinary question by mistake, another one answers in the same call.
        ...(sonnet ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
      });
      for await (const e of stream) {
        if (e.type === "content_block_start" && e.content_block.type === "text") onStart?.();
        else if (e.type === "content_block_delta" && e.delta.type === "text_delta") onText?.(e.delta.text);
      }
      const m = await stream.finalMessage();
      const cost = costOf(m.usage, model);
      if (m.stop_reason !== "end_turn") return { cost, problem: m.stop_reason };
      try { return { cost, result: JSON.parse(m.content.findLast((b) => b.type === "text")?.text || "") }; } catch { return { cost, problem: "not_json" }; }
    },
  };
}
