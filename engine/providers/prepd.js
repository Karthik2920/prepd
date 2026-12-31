// Prepd's own AI, through Prepd's server and an invite code. Nothing to install and no AI account needed.
// Only the job's name and the person's words are sent; the server has its own copy of the instructions.
import { AiError } from "../errors.js";

// Prepd's server. Empty hides the invite code box: the server has no AI key yet, so a code couldn't do anything.
// To turn it on, use "https://prepd-server.vercel.app". PREPD_SERVER overrides it while developing.
export const SERVER_URL = "";

// https only, except a server on this same computer.
export function serverAddress(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname)) ? u.origin : "";
  } catch { return ""; }
}

export const cleanCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^PREPD/, "").slice(0, 8);
const showCode = (c) => `PREPD-${c.slice(0, 4)}-${c.slice(4)}`;

export function prepdProvider({ base = process.env.PREPD_SERVER || SERVER_URL } = {}) {
  const host = serverAddress(base);
  // The code is kept by the main process (desktop/invite.js) and handed over here.
  const me = { code: "", name: "", left: null };

  async function post(path, body, timeoutMs) {
    if (!host) throw new AiError("not_installed", "Prepd's own AI isn't online yet.");
    try {
      return await fetch(`${host}${path}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs), redirect: "error",
      });
    } catch (err) {
      throw new AiError(err.name === "TimeoutError" ? "timeout" : "offline", err.name === "TimeoutError" ? "Prepd took too long to answer. Please try again." : "Can't reach Prepd. Check your internet connection.", err.message);
    }
  }
  const problem = (e) => new AiError(typeof e?.code === "string" ? e.code : "failed", typeof e?.message === "string" ? e.message : "Prepd's server had a problem. Please try again.");

  return {
    id: "prepd",
    label: "Prepd",
    via: "Prepd",
    setup: "Type your invite code below.",

    status: () => ({ on: Boolean(host), code: me.code ? showCode(me.code) : "", name: me.name, left: me.left }),
    remember(saved) { me.code = cleanCode(saved?.code); me.name = String(saved?.name || ""); },
    forget() { me.code = ""; me.name = ""; me.left = null; },

    // Is this code real? Used when it's typed in, and again each time Prepd opens.
    async redeem(code, timeoutMs = 10_000) {
      const c = cleanCode(code);
      if (c.length !== 8) throw new AiError("bad_code", "That code doesn't look right. It's like PREPD-ABCD-2345.");
      const res = await post("/api/code", { code: c }, timeoutMs);
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw problem(out.error);
      me.code = c; me.name = String(out.name || "").slice(0, 40); me.left = Number.isInteger(out.left) ? out.left : null;
      return this.status();
    },

    async detect() {
      if (!host) return { installed: false, signedIn: false, hidden: true };
      if (!me.code) return { installed: true, signedIn: false };
      try { await this.redeem(me.code, 4000); } catch (err) {
        if (err.code === "bad_code") { me.left = null; return { installed: true, signedIn: false }; } // switched off
        // Offline for a moment: keep the code, so nobody has to type it twice.
      }
      return { installed: true, signedIn: true, left: me.left };
    },

    async ask({ system, prompt, timeoutMs = 120_000, onPartial }) {
      if (!me.code) throw new AiError("not_signed_in", "Type your invite code first.");
      const { taskOf } = await import("../tasks.js"); // loaded here because the tasks import this file's callers
      const task = taskOf(system);
      if (!task) throw new AiError("failed", "Prepd's server doesn't know this request.");
      const res = await post("/api/ask", { code: me.code, task, prompt }, timeoutMs);
      if (!res.ok) throw problem((await res.json().catch(() => ({}))).error);
      // One JSON object per line: the answer as it's written, then the finished answer.
      let rest = "", text = "", done = null;
      const read = (line) => {
        if (!line.trim()) return;
        const m = JSON.parse(line);
        if (m.start) text = "";
        else if (typeof m.t === "string") { text += m.t; onPartial?.(text); }
        else if (m.error) throw problem(m.error);
        else if (m.done) { done = m.done; if (Number.isInteger(m.left)) me.left = m.left; }
      };
      try {
        const decoder = new TextDecoder();
        for await (const chunk of res.body) {
          rest += decoder.decode(chunk, { stream: true });
          const lines = rest.split("\n");
          rest = lines.pop();
          lines.forEach(read);
        }
        read(rest);
      } catch (err) {
        if (err instanceof AiError) throw err;
        if (err.name === "TimeoutError") throw new AiError("timeout", "Prepd took too long to answer. Please try again.");
        throw new AiError("offline", "The connection dropped. Please try again.", err.message);
      }
      if (!done) throw new AiError("offline", "The connection dropped. Please try again.");
      return done;
    },
  };
}

export const prepd = prepdProvider();
