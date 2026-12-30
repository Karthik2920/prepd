// Main-process side of voice answers: starts the speech worker when first needed,
// passes audio to it, and reports download progress to the app window.
import { app, systemPreferences, utilityProcess } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AiError } from "../engine/errors.js";

const here = path.dirname(fileURLToPath(import.meta.url));
let worker = null;
let ready = false;
let nextId = 1;
const waiting = new Map(); // request id -> { resolve, reject }
let notify = () => {};

export function onVoiceChange(fn) {
  notify = fn;
}

function start() {
  if (worker) return worker;
  worker = utilityProcess.fork(path.join(here, "voice-worker.js"), [], {
    serviceName: "Prepd voice",
    // The model is kept with the app's own data, so it's downloaded only once.
    env: { ...process.env, PREPD_MODEL_DIR: process.env.PREPD_MODELS || path.join(app.getPath("userData"), "models") },
  });
  worker.on("message", (msg) => {
    if (msg.type === "progress") notify({ state: "downloading", progress: msg.progress });
    if (msg.type === "ready") { ready = true; notify({ state: "ready" }); }
    if (msg.type === "result" || msg.type === "error") {
      const job = waiting.get(msg.id);
      if (!job) return;
      waiting.delete(msg.id);
      if (msg.type === "result") { ready = true; job.resolve({ text: msg.text, delivery: msg.delivery || null }); }
      else { console.error("[voice]", msg.detail); job.reject(new AiError(msg.code, msg.message)); }
    }
    if (msg.type === "error" && !msg.id) notify({ state: "error", message: msg.message });
  });
  worker.on("exit", () => {
    worker = null;
    ready = false;
    for (const job of waiting.values()) job.reject(new AiError("failed", "Voice stopped unexpectedly. Try again."));
    waiting.clear();
  });
  return worker;
}

// Ask macOS for microphone access (it shows its own permission prompt the first time).
export async function micAccess() {
  if (process.platform !== "darwin" || process.env.PREPD_SMOKE === "1") return { granted: true }; // tests use a fake microphone
  const status = systemPreferences.getMediaAccessStatus("microphone");
  if (status === "granted") return { granted: true };
  if (status === "denied" || status === "restricted") return { granted: false, settings: true };
  return { granted: await systemPreferences.askForMediaAccess("microphone") };
}

// Start loading (and on first use, downloading) the speech model in the background.
export function prepareVoice() {
  start();
  if (!ready) worker.postMessage({ type: "load" });
  return { ready };
}

export function transcribeAudio({ audio, preview }) {
  if (!(audio instanceof Float32Array)) throw new AiError("bad_input", "No recording to transcribe.");
  start();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ type: "transcribe", id, audio, preview: preview === true });
  });
}

export function stopVoice() {
  if (worker) worker.kill();
}
