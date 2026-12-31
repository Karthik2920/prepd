// A free AI that runs on this computer, through Ollama (ollama.com): open models such as
// Qwen, Llama and Gemma, no account, no internet once a model is downloaded.
// Prepd talks to Ollama's local server only. Any address that isn't this computer is ignored,
// so nothing the user types can ever reach the network through this path.
import { AiError } from "../errors.js";

// Good small models that follow JSON schemas well, best first. Any installed model works.
const PREFERRED = ["qwen2.5", "llama3.1", "qwen3", "gemma3", "llama3.2", "gemma2", "mistral", "phi4", "phi3"];
export const SUGGESTED_MODEL = "qwen2.5:7b";
// What to download: the better one needs room to run, so Macs with less memory get a smaller one.
export const suggestFor = (memoryBytes) => memoryBytes >= 15e9 ? { model: SUGGESTED_MODEL, size: "4.7 GB" } : { model: "llama3.2:3b", size: "2 GB" };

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
  // `onLine`: read the answer as it's written, one JSON object per line. The clock restarts with every line if `patient`.
  async function call(pathname, { body, timeoutMs, onLine, patient = false }) {
    const ctrl = new AbortController();
    let timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${host}${pathname}`, {
        method: body ? "POST" : "GET", signal: ctrl.signal,
        headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
      });
      if (onLine && res.ok) {
        const read = new TextDecoder();
        let rest = "";
        for await (const chunk of res.body) {
          if (patient) { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), timeoutMs); }
          const lines = (rest + read.decode(chunk, { stream: true })).split("\n");
          rest = lines.pop();
          for (const l of lines) if (l.trim()) onLine(JSON.parse(l));
        }
        if (rest.trim()) onLine(JSON.parse(rest));
        return null;
      }
      const text = await res.text();
      if (!res.ok) throw Object.assign(new Error(text.slice(0, 300)), { status: res.status });
      return JSON.parse(text);
    } catch (err) {
      if (err.name === "AbortError") throw new AiError("timeout", "The local AI took too long. Smaller models are faster: try one with 7B or fewer parameters.");
      if (err instanceof AiError) throw err;
      if (err.status === 404) throw new AiError("not_installed", `The free AI isn't on this Mac any more. Click the AI's name at the top to set it up again.`);
      if (err.status) throw new AiError("failed", "The local AI returned an error. Check the Ollama app is up to date.", err.message);
      throw new AiError("not_installed", "Ollama isn't running. Open the Ollama app, then try again.", err.message);
    } finally {
      clearTimeout(timer);
    }
  }

  async function models() {
    const out = await call("/api/tags", { timeoutMs: 1500 });
    // Ollama can also list models that run on its own servers. Never those: "stays on this Mac" has to be true.
    return (out.models || []).filter((m) => m.name && !m.remote_host && !m.remote_model && !/[:-]cloud$/i.test(m.name)).map((m) => m.name);
  }

  return {
    id: "ollama",
    label: "Free AI",
    via: "Ollama",
    setup: "Free, and it runs on this Mac.",

    async detect() {
      try {
        const names = await models();
        return { installed: true, signedIn: names.length > 0, model: pickModel(names) };
      } catch {
        return { installed: false, signedIn: false };
      }
    },

    // Download a model through Ollama. Stopping halfway is fine: Ollama carries on from there next time.
    async pull(model, onProgress = () => {}) {
      const parts = new Map(); // it arrives in pieces; show one steady number
      let done = false;
      await call("/api/pull", {
        body: { model, stream: true }, timeoutMs: 120_000, patient: true,
        onLine: (l) => {
          if (l.error) throw new AiError("failed", /space/i.test(l.error) ? "There isn't enough space on this Mac for the download." : "The download stopped. Check your internet and try again.", l.error);
          if (l.digest && l.total) { parts.set(l.digest, [l.completed || 0, l.total]); const all = [...parts.values()]; onProgress(all.reduce((n, p) => n + p[0], 0) / all.reduce((n, p) => n + p[1], 0)); }
          if (l.status === "success") done = true;
        },
      });
      if (!done) throw new AiError("failed", "The download stopped. Check your internet and try again.");
    },

    async ask({ system, prompt, schema, model, timeoutMs = 180_000, onPartial }) {
      const name = model || pickModel(await models());
      if (!name) throw new AiError("not_signed_in", `Ollama has no model yet. Run \`ollama pull ${SUGGESTED_MODEL}\` in Terminal.`);
      let text = "";
      await call("/api/chat", {
        timeoutMs: Math.max(timeoutMs, 180_000), // slower than an online AI, more so on an older Mac
        onLine: (l) => { if (l.error) throw new AiError("failed", "The local AI returned an error. Check the Ollama app is up to date.", l.error); text += l.message?.content || ""; if (l.message?.content) onPartial?.(text); },
        body: {
          model: name, stream: true, keep_alive: "30m", // stay ready through a whole interview
          // Ollama constrains the answer to this JSON schema. It writes the fields in the order of `required`, so that
          // follows our own order: what's shown first (the one fix) is written first.
          format: schema.properties ? { ...schema, required: Object.keys(schema.properties) } : schema,
          options: { temperature: 0.2, num_ctx: 16384 }, // room for a full resume and job description
          messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        },
      });
      try {
        return JSON.parse(text);
      } catch {
        throw new AiError("bad_output", "The local AI's answer wasn't valid JSON.", text.slice(0, 300));
      }
    },
  };
}

export const ollama = ollamaProvider();
