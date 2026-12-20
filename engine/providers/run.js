// Shared plumbing for running an AI CLI safely.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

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
export function runCli({ cmd, args = [], input = "", cwd, timeoutMs = 120_000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => { clearTimeout(timer); reject(err); }); // e.g. the program doesn't exist
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
    child.stdin.on("error", () => {}); // the program may exit before reading all input
    child.stdin.end(input);
  });
}
