// The interviewers' voices, in a background process of their own, so speaking never freezes the
// window or waits for speech-to-text. Messages in: load, speak. Out: progress, ready, result, error.
import { loadVoices, speak } from "../engine/voice/speak.js";

const port = process.parentPort;
const cacheDir = process.env.PREPD_MODEL_DIR;
const files = new Map();

function onProgress(p) {
  if (p.status !== "progress" || !p.file) return;
  files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
  let loaded = 0, total = 0;
  for (const f of files.values()) { loaded += f.loaded; total += f.total; }
  if (total > 1_000_000) port.postMessage({ type: "progress", progress: Math.min(99, Math.round((loaded / total) * 100)) });
}

let queue = Promise.resolve(); // one line at a time, in the order they were asked for
port.on("message", ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.type === "load") {
        await loadVoices({ cacheDir, onProgress, download: data.download === true });
        port.postMessage({ type: "ready", id: data.id });
      } else if (data.type === "speak") {
        const { audio, rate } = await speak(data.text, data.who, { cacheDir });
        port.postMessage({ type: "result", id: data.id, audio, rate });
      }
    } catch (err) {
      port.postMessage({ type: "error", id: data.id, code: err.code || "failed", message: err.code ? err.message : "The voices couldn't start. Check your internet connection if this is the first time.", detail: String(err.message) });
    }
  });
});
