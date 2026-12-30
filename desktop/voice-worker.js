// Runs in its own background process (an Electron "utility process"), so turning speech
// into text never freezes the app. Messages in: load, transcribe. Messages out: progress,
// ready, result, error.
import { loadWhisper, transcribe } from "../engine/voice/whisper.js";
import { analyzeDelivery, deliveryNotes } from "../engine/voice/delivery.js";

const port = process.parentPort;
const cacheDir = process.env.PREPD_MODEL_DIR;
const files = new Map(); // download progress per model file

function onProgress(p) {
  if (p.status !== "progress" || !p.file) return;
  files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
  let loaded = 0;
  let total = 0;
  for (const f of files.values()) { loaded += f.loaded; total += f.total; }
  if (total > 1_000_000) port.postMessage({ type: "progress", progress: Math.min(99, Math.round((loaded / total) * 100)) });
}

port.on("message", async ({ data }) => {
  try {
    if (data.type === "load") {
      await loadWhisper({ cacheDir, onProgress });
      port.postMessage({ type: "ready" });
    } else if (data.type === "transcribe") {
      const text = await transcribe(data.audio, { cacheDir, onProgress });
      // How it sounded: pace, pauses, fillers, hedging, pitch. Measured here, off the main thread.
      let delivery = null;
      if (!data.preview) try {
        delivery = analyzeDelivery(data.audio, text);
        delivery.notes = deliveryNotes(delivery);
      } catch { /* the words still count even if the measuring fails */ }
      port.postMessage({ type: "result", id: data.id, text, delivery });
    }
  } catch (err) {
    port.postMessage({ type: "error", id: data.id, code: err.code || "failed", message: err.code ? err.message : "Voice isn't working right now. Check your internet connection the first time, then try again.", detail: String(err.message) });
  }
});
