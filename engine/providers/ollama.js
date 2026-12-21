// A free AI that runs on this computer, through Ollama (ollama.com): open models such as
// Qwen, Llama and Gemma, no account, no internet once a model is downloaded.
// Prepd talks to Ollama's local server only. Any address that isn't this computer is ignored,
// so nothing the user types can ever reach the network through this path.
import { AiError } from "../errors.js";

// Good small models that follow JSON schemas well, best first. Any installed model works.
const PREFERRED = ["qwen2.5", "llama3.1", "qwen3", "gemma3", "llama3.2", "gemma2", "mistral", "phi4", "phi3"];
export const SUGGESTED_MODEL = "qwen2.5:7b";

export function localHost(value) {
  try {
    const u = new URL(value || "http://127.0.0.1:11434");
    return ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && u.protocol === "http:" ? u.origin : "http://127.0.0.1:11434";
  } catch {
    return "http://127.0.0.1:11434";
  }
}

export function pickModel(names) {
  for (const want of PREFERRED) {
    const hit = names.find((n) => n === want || n.startsWith(`${want}:`));
    if (hit) return hit;
  }
  return names[0] || "";
}

export function ollamaProvider(hostSetting = process.env.OLLAMA_HOST) {
  const host = localHost(hostSetting);
  async function call(pathname, { body, timeoutMs }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${host}${pathname}`, {
        method: body ? "POST" : "GET", signal: ctrl.signal,
        headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (!res.ok) throw Object.assign(new Error(text.slice(0, 300)), { status: res.status });
      return JSON.parse(text);
    } catch (err) {
      if (err.name === "AbortError") throw new AiError("timeout", "The local AI took too long. Smaller models are faster: try one with 7B or fewer parameters.");
      if (err.status === 404) throw new AiError("not_installed", `That model isn't downloaded. Run \`ollama pull ${SUGGESTED_MODEL}\` in Terminal.`);
      if (err.status) throw new AiError("failed", "The local AI returned an error. Check the Ollama app is up to date.", err.message);
      throw new AiError("not_installed", "Ollama isn't running. Open the Ollama app, then try again.", err.message);
    } finally {
      clearTimeout(timer);
    }
  }

  async function models() {
    const out = await call("/api/tags", { timeoutMs: 1500 });
    return (out.models || []).map((m) => m.name).filter(Boolean);
  }

  return {
    id: "ollama",
    label: "Local AI",
    via: "Ollama",
    setup: `Install Ollama (ollama.com) and open it, then run \`ollama pull ${SUGGESTED_MODEL}\` in Terminal. Free, and it runs on this Mac.`,

    async detect() {
      try {
        const names = await models();
        return { installed: true, signedIn: names.length > 0, model: pickModel(names) };
      } catch {
        return { installed: false, signedIn: false };
      }
    },

    async ask({ system, prompt, schema, model, timeoutMs = 180_000 }) {
      const name = model || pickModel(await models());
      if (!name) throw new AiError("not_signed_in", `Ollama has no model yet. Run \`ollama pull ${SUGGESTED_MODEL}\` in Terminal.`);
      const out = await call("/api/chat", {
        timeoutMs,
        body: {
          model: name, stream: false,
          format: schema, // Ollama constrains the answer to this JSON schema
          options: { temperature: 0.2, num_ctx: 16384 }, // room for a full resume and job description
          messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        },
      });
      try {
        return JSON.parse(out.message?.content || "");
      } catch {
        throw new AiError("bad_output", "The local AI's answer wasn't valid JSON.", String(out.message?.content || "").slice(0, 300));
      }
    },
  };
}

export const ollama = ollamaProvider();
