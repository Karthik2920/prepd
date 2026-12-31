// The free AI on this Mac, set up without Terminal: is Ollama here, is it open, does it have a model?
import { shell } from "electron";
import { existsSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import path from "node:path";
import { ollama, suggestFor } from "../engine/providers/ollama.js";
import { AiError } from "../engine/errors.js";

const appPath = () => (process.env.PREPD_OLLAMA_APP ? [process.env.PREPD_OLLAMA_APP] : ["/Applications/Ollama.app", path.join(homedir(), "Applications/Ollama.app")]).find((p) => existsSync(p));

export async function localStatus() {
  const s = await ollama.detect();
  return { app: Boolean(appPath()) || s.installed, running: s.installed, ready: s.signedIn, size: suggestFor(totalmem()).size };
}
export async function openLocal() {
  const p = appPath();
  const problem = p ? await shell.openPath(p) : "missing";
  if (problem) throw new AiError("not_installed", "Couldn't open Ollama. Open it from Applications, then come back.", problem);
}
let pulling = null; // pressing twice joins the same download
export const getLocal = (onProgress) => (pulling ||= ollama.pull(suggestFor(totalmem()).model, onProgress).finally(() => { pulling = null; }));
