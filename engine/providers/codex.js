// ChatGPT, through the user's own Codex login (`codex exec`).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AiError } from "../errors.js";
import { strictSchema } from "../schema.js";
import { findBinary } from "./find.js";
import { runCli, withTempDir } from "./run.js";

// The ChatGPT desktop app ships its own copy of Codex here.
const EXTRA_DIRS = ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin"];

export const codex = {
  id: "codex",
  label: "ChatGPT",
  via: "Codex",
  setup: "Install Codex (or the ChatGPT desktop app), then run `codex login` in a terminal.",

  async detect() {
    const bin = await findBinary("codex", EXTRA_DIRS);
    if (!bin) return { installed: false, signedIn: false };
    let signedIn = false;
    try {
      const r = await runCli({ cmd: bin, args: ["login", "status"], timeoutMs: 15_000 });
      signedIn = r.code === 0 && /logged in/i.test(r.stdout + r.stderr);
    } catch {
      // unreadable status: treat as not signed in
    }
    return { installed: true, signedIn, path: bin };
  },

  async ask({ system, prompt, schema, model, timeoutMs, quick = false }) {
    const bin = await findBinary("codex", EXTRA_DIRS);
    if (!bin) throw new AiError("not_installed", "Codex isn't installed.");

    return withTempDir(async (dir) => {
      // Codex reads the schema from a file and writes its final answer to a file.
      const schemaFile = path.join(dir, "schema.json");
      const answerFile = path.join(dir, "answer.json");
      const work = path.join(dir, "work"); // the empty folder Codex runs in
      await writeFile(schemaFile, JSON.stringify(strictSchema(schema)));
      await mkdir(work);

      const args = [
        "exec",
        "--sandbox", "read-only",   // it may not write files or use the network for commands
        "--ephemeral",              // don't save the session (and the resume) to disk
        "--skip-git-repo-check",
        "-C", work,
        "--output-schema", schemaFile,
        "-o", answerFile,
        "-",                        // read the prompt from stdin
      ];
      if (model) args.splice(1, 0, "-m", model);
      if (quick) args.splice(1, 0, "-c", 'model_reasoning_effort="low"'); // someone is waiting on screen

      // Codex has no separate system prompt option, so the instructions go first in the prompt.
      const input = `<instructions>\n${system}\n</instructions>\n\n${prompt}`;
      const r = await runCli({ cmd: bin, args, input, cwd: work, timeoutMs });
      if (r.timedOut) throw new AiError("timeout", "ChatGPT took too long to answer.");
      if (r.code !== 0) {
        const tail = r.stderr.slice(-800);
        if (/not logged in|login|unauthori[sz]ed|401/i.test(tail)) throw new AiError("not_signed_in", "You're not signed in to Codex.", tail);
        throw new AiError("failed", "Codex returned an error.", tail);
      }
      const text = await readFile(answerFile, "utf8").catch(() => "");
      try {
        return JSON.parse(text);
      } catch {
        throw new AiError("bad_output", "ChatGPT's answer wasn't valid JSON.", text.slice(0, 500));
      }
    });
  },
};
