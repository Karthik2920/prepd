// Speech to text on this computer, with Whisper (an open speech model) via Transformers.js.
// The model is downloaded once (~75 MB) and cached; audio never leaves the computer.
import { AiError } from "../errors.js";

export const MODEL = "onnx-community/whisper-base.en"; // English, small enough to be quick on a laptop
export const SAMPLE_RATE = 16_000; // Whisper expects 16 kHz mono audio
export const MAX_SECONDS = 5 * 60;

let asr = null;

// Load the model once per process. onProgress gets download updates on first use.
export async function loadWhisper({ cacheDir, onProgress } = {}) {
  if (!asr) {
    const { pipeline, env } = await import("@huggingface/transformers");
    if (cacheDir) env.cacheDir = cacheDir;
    asr = pipeline("automatic-speech-recognition", MODEL, { dtype: "q8", device: "cpu", progress_callback: onProgress });
    asr.catch(() => { asr = null; }); // a failed download can be retried
  }
  return asr;
}

// Whisper sometimes writes sound labels instead of words when it hears silence or noise,
// and on near-silence it famously "hears" a few stock phrases. A transcript that is only one
// of those is treated as nothing.
const SILENCE_PHRASES = /^(you|thank you|thanks|thanks for watching|bye|okay|\.+)[.!]?$/i;
export function cleanTranscript(text) {
  const clean = String(text || "")
    .replace(/\[(blank_audio|music|noise|silence|inaudible)[^\]]*\]/gi, " ")
    .replace(/\((music|noise|silence|inaudible|laughs?|sighs?)[^)]*\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return SILENCE_PHRASES.test(clean) ? "" : clean;
}

// audio: Float32Array of 16 kHz mono samples between -1 and 1.
export async function transcribe(audio, options = {}) {
  if (!(audio instanceof Float32Array) || audio.length < SAMPLE_RATE / 4) throw new AiError("bad_input", "That recording was too short. Try again and speak for a few seconds.");
  if (audio.length > SAMPLE_RATE * MAX_SECONDS) throw new AiError("bad_input", "Recordings can be up to 5 minutes long.");
  const run = await loadWhisper(options);
  const out = await run(audio, { chunk_length_s: 30, stride_length_s: 5 });
  const text = cleanTranscript(out.text);
  if (!text) throw new AiError("bad_input", "Prepd didn't catch any words. Check your microphone and try again.");
  return text;
}

// Read a 16 kHz mono WAV file (32-bit float or 16-bit) into samples. Used by tests and scripts.
export function readWav(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let offset = 12;
  let format = null;
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(...buffer.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") format = { code: view.getUint16(offset + 8, true), bits: view.getUint16(offset + 22, true) };
    if (id === "data") {
      const start = offset + 8;
      if (format && format.bits === 32 && (format.code === 3 || format.code === 0xfffe)) {
        return new Float32Array(buffer.buffer.slice(buffer.byteOffset + start, buffer.byteOffset + start + size));
      }
      const out = new Float32Array(size / 2);
      for (let i = 0; i < out.length; i++) out[i] = view.getInt16(start + i * 2, true) / 32768;
      return out;
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error("Not a WAV file");
}
