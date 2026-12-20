// Claude, through the user's own Claude Code login (`claude -p`).
import { AiError } from "../errors.js";
import { findBinary } from "./find.js";
import { runCli, withTempDir } from "./run.js";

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

  async ask({ system, prompt, schema, model, timeoutMs }) {
    const bin = await findBinary("claude");
    if (!bin) throw new AiError("not_installed", "Claude Code isn't installed.");
    const args = [
      "-p",                              // answer once and exit, no chat window
      "--output-format", "json",
      "--json-schema", JSON.stringify(schema),
      "--system-prompt", system,         // replaces Claude Code's coding-assistant prompt
      "--tools", "",                     // no tools at all: it cannot read files or run commands
      "--setting-sources", "",           // skip the user's personal settings, hooks and plugins
      "--strict-mcp-config",             // and their MCP servers
      "--disable-slash-commands",
      "--no-session-persistence",        // don't save the resume into Claude Code's history
    ];
    if (model) args.push("--model", model);

    const r = await withTempDir((cwd) => runCli({ cmd: bin, args, input: prompt, cwd, timeoutMs }));
    if (r.timedOut) throw new AiError("timeout", "Claude took too long to answer.");

    let out;
    try {
      out = JSON.parse(r.stdout);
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
