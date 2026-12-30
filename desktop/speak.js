// Main-process side of the interviewers' voices: starts the worker when first needed and passes lines to it.
import { app, utilityProcess } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AiError } from "../engine/errors.js";
import { hasVoices } from "../engine/voice/speak.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const modelDir = () => process.env.PREPD_MODELS || path.join(app.getPath("userData"), "models");
const waiting = new Map();
let worker = null, nextId = 1, notify = () => {};
export const onSpeakChange = (fn) => { notify = fn; };

function start() {
  if (worker) return worker;
  worker = utilityProcess.fork(path.join(here, "speak-worker.js"), [], { serviceName: "Prepd interviewers", env: { ...process.env, PREPD_MODEL_DIR: modelDir() } });
  worker.on("message", (msg) => {
    if (msg.type === "progress") return notify({ state: "downloading", progress: msg.progress });
    const job = waiting.get(msg.id);
    if (!job) return;
    waiting.delete(msg.id);
    if (msg.type === "ready") { notify({ state: "ready" }); job.resolve({ ready: true }); }
    else if (msg.type === "result") job.resolve({ audio: msg.audio, rate: msg.rate });
    else { console.error("[speak]", msg.detail); job.reject(new AiError(msg.code, msg.message)); }
  });
  worker.on("exit", () => {
    worker = null;
    for (const job of waiting.values()) job.reject(new AiError("failed", "The voices stopped. Prepd will show the words instead."));
    waiting.clear();
  });
  return worker;
}
const send = (msg) => new Promise((resolve, reject) => { const id = nextId++; waiting.set(id, { resolve, reject }); start().postMessage({ ...msg, id }); });

// Are the voices on this Mac? If so, warm them up, so the first question starts quickly.
export function voicesReady() {
  const ready = hasVoices(modelDir());
  if (ready && !worker) send({ type: "load" }).catch(() => {});
  return { ready };
}
export const getVoices = () => send({ type: "load", download: true }); // only when the user asks: about 320 MB
export function speakLine({ text, who }) {
  if (!hasVoices(modelDir())) throw new AiError("no_voices", "The voices aren't on this Mac yet.");
  return send({ type: "speak", text: String(text || "").slice(0, 1000), who: String(who || "maya") });
}
export const stopSpeakWorker = () => { if (worker) worker.kill(); };
