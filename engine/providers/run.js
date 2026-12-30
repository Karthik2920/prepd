// Shared plumbing for running an AI CLI safely.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { COMMON_DIRS } from "./find.js";

// Run `fn` inside a brand-new empty folder, then delete it. The CLI's working folder is
// this empty folder, so even if it could look around, there is nothing of the user's there.
export async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), "rehearse-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Start a program, send `input` on stdin, collect its output, and kill it after `timeoutMs`.
// spawn() gets the arguments as a list and no shell is involved, so text in the arguments
// (like a system prompt) can never be run as a command. The resume goes in through stdin.
// `onLine(line, finish)` (optional) sees each line of output as it arrives; calling finish(value) ends the
// run right there and returns { early: value }, so nobody waits for output we don't need.
export function runCli({ cmd, args = [], input = "", cwd, timeoutMs = 120_000, onLine }) {
  return new Promise((resolve, reject) => {
    // An app opened from the Dock gets a very short PATH. Some CLIs are scripts that look for `node` on it.
    const PATH = [...new Set([path.dirname(cmd), ...(process.env.PATH || "").split(path.delimiter), ...COMMON_DIRS])].filter((d) => d && d !== ".").join(path.delimiter);
    const child = spawn(cmd, args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PATH } });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.setEncoding("utf8"); // a letter split between two chunks stays whole
    let rest = "";
    const finish = (early) => { clearTimeout(timer); resolve({ early }); child.stdout.removeAllListeners("data"); child.kill(); };
    child.stdout.on("data", (d) => {
      stdout += d;
      if (!onLine) return;
      const lines = (rest + d).split("\n");
      rest = lines.pop();
      for (const line of lines) if (line) onLine(line, finish);
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => { clearTimeout(timer); reject(err); }); // e.g. the program doesn't exist
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
    child.stdin.on("error", () => {}); // the program may exit before reading all input
    child.stdin.end(input);
  });
}
