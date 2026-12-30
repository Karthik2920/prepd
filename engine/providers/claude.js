// Claude, through the user's own Claude Code login (`claude -p`).
// The answer is read as it's written. That lets a page show its first part early (`onPartial`), and it
// means we can stop the moment the answer is complete instead of waiting for Claude to sign off.
import { AiError } from "../errors.js";
import { findBinary } from "./find.js";
import { runCli, withTempDir } from "./run.js";
import { validate } from "../schema.js";

// Follows the stream and calls onText with the JSON so far, then onDone with the finished object.
export function readStream({ onText, onDone }) {
  let block = -1, text = "";
  return (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    const e = m.type === "stream_event" ? m.event : null;
    if (!e) return;
    if (e.type === "content_block_start" && e.content_block?.type === "tool_use" && e.content_block.name === "StructuredOutput") { block = e.index; text = ""; }
    else if (e.type === "content_block_delta" && e.index === block && e.delta?.type === "input_json_delta") { text += e.delta.partial_json || ""; onText?.(text); }
    else if (e.type === "content_block_stop" && e.index === block) { block = -1; try { onDone(JSON.parse(text)); } catch { /* unreadable: the final result line decides */ } }
  };
}

export const claude = {
  id: "claude",
  label: "Claude",
  via: "Claude Code",
  setup: "Install Claude Code (claude.com/claude-code), then run `claude` once in a terminal to sign in.",

  async detect() {
    const bin = await findBinary("claude");
    if (!bin) return { installed: false, signedIn: false };
    let signedIn = false;
    try {
      const r = await runCli({ cmd: bin, args: ["auth", "status"], timeoutMs: 15_000 });
      signedIn = JSON.parse(r.stdout).loggedIn === true;
    } catch {
      // unreadable status: treat as not signed in
    }
    return { installed: true, signedIn, path: bin };
  },

  async ask({ system, prompt, schema, model, timeoutMs, quick = false, onPartial }) {
    const bin = await findBinary("claude");
    if (!bin) throw new AiError("not_installed", "Claude Code isn't installed.");
    const args = [
      "-p",                              // answer once and exit, no chat window
      "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      "--json-schema", JSON.stringify(schema),
      "--system-prompt", system,         // replaces Claude Code's coding-assistant prompt
      "--tools", "",                     // no tools at all: it cannot read files or run commands
      "--setting-sources", "",           // skip the user's personal settings, hooks and plugins
      "--strict-mcp-config",             // and their MCP servers
      "--disable-slash-commands",
      "--no-session-persistence",        // don't save the resume into Claude Code's history
    ];
    if (model) args.push("--model", model);
    // Someone is waiting on screen: a faster model with less thinking. About twice as quick for short coaching.
    else if (quick) args.push("--model", "sonnet", "--effort", "low");

    let read = null;
    const r = await withTempDir((cwd) => runCli({
      cmd: bin, args, input: prompt, cwd, timeoutMs,
      onLine: (line, finish) => { read ||= readStream({ onText: onPartial, onDone: (o) => { if (!validate(o, schema).length) finish(o); } }); read(line); },
    }));
    if (r.early) return r.early;
    if (r.timedOut) throw new AiError("timeout", "Claude took too long to answer.");

    let out;
    try {
      out = JSON.parse(r.stdout.trim().split("\n").findLast((l) => l.includes('"type":"result"')));
    } catch {
      throw new AiError("failed", "Claude Code didn't return a result.", r.stderr.slice(-500));
    }
    if (out.is_error) {
      const text = String(out.result || "");
      const code = /log ?in|auth/i.test(text) ? "not_signed_in" : "failed";
      throw new AiError(code, code === "not_signed_in" ? "You're not signed in to Claude Code." : "Claude returned an error.", text);
    }
    if (out.structured_output && typeof out.structured_output === "object") return out.structured_output;
    try {
      return JSON.parse(out.result);
    } catch {
      throw new AiError("bad_output", "Claude's answer wasn't valid JSON.", String(out.result).slice(0, 500));
    }
  },
};
