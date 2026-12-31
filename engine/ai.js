// The one front door to the AI. Every feature calls ask(); it doesn't care which provider
// answers. Adding a new provider means adding one file to providers/ and one line below.
import { AiError } from "./errors.js";
import { validate } from "./schema.js";
import { claude } from "./providers/claude.js";
import { codex } from "./providers/codex.js";
import { mock } from "./providers/mock.js";
import { ollama } from "./providers/ollama.js";
import { prepd } from "./providers/prepd.js";

export const PROVIDERS = { prepd, claude, codex, ollama, mock };
// Coming next: gemini (Gemini CLI).

// Which providers can this computer use right now?
export async function detectProviders() {
  return Promise.all(
    Object.values(PROVIDERS).map(async (p) => ({
      id: p.id, label: p.label, via: p.via, setup: p.setup,
      ...(await p.detect()),
    }))
  );
}

// Ask a provider for JSON matching `schema`. If the answer is broken or the wrong shape,
// try once more, then give up with a clear error. `provider` is an id or a provider object.
// `quick`: someone is waiting on screen, so prefer speed. `onPartial(text)`: the JSON so far, if the provider streams.
// `mock` (optional) builds realistic fake output from the real inputs; only the mock provider uses it.
export async function ask({ provider, system, prompt, schema, model, mock, timeoutMs = 120_000, quick = false, onPartial }) {
  const p = typeof provider === "string" ? PROVIDERS[provider] : provider;
  if (!p) throw new AiError("failed", `Unknown provider: ${provider}`);

  let lastProblem = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const result = await p.ask({ system, prompt, schema, model, mock, timeoutMs, quick, onPartial });
      const problems = validate(result, schema);
      if (!problems.length) return result;
      lastProblem = problems.slice(0, 5).join("; ");
    } catch (err) {
      // A quick run that failed (say, that model isn't on this plan) gets one go with the person's usual model.
      if (quick && err instanceof AiError && err.code === "failed") { quick = false; lastProblem = err.detail || err.message; if (attempt === 1) continue; }
      // Only a garbled answer is worth retrying. Not installed, signed out or timed out won't fix itself.
      if (!(err instanceof AiError) || err.code !== "bad_output") throw err;
      lastProblem = err.detail || err.message;
    }
  }
  throw new AiError("bad_output", "The AI's answer didn't have the expected shape. Please try again.", lastProblem);
}
