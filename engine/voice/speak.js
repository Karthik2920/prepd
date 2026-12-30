// Turns a line of text into speech with Kokoro (Apache 2.0), on this computer. One voice per person,
// so you always know who's talking. The model is downloaded once, and only when the user asks for it.
import { existsSync } from "node:fs";
import path from "node:path";
import { AiError } from "../errors.js";

export const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const PEOPLE = {
  maya: { voice: "af_heart", speed: 0.97 },
  dev: { voice: "am_michael", speed: 1 },
  ana: { voice: "bf_emma", speed: 1 },
};

// Downloads are renamed into place when complete, so if the file is there it's whole.
export const hasVoices = (cacheDir) => existsSync(path.join(cacheDir, MODEL, "onnx", "model.onnx")) && existsSync(path.join(cacheDir, MODEL, "tokenizer.json"));

// Text as a person would say it: no quote marks, brackets or bullets, and never very long.
export function sayable(text) {
  return String(text || "")
    .replace(/\((?:mock)\)\s*/gi, "")
    .replace(/[“”"*_`#[\]]/g, "")
    .replace(/…/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

let loading = null;
export function loadVoices({ cacheDir, onProgress, download = false }) {
  if (!loading) {
    if (!download && !hasVoices(cacheDir)) return Promise.reject(new AiError("no_voices", "The voices aren't on this Mac yet."));
    loading = (async () => {
      const { env } = await import("@huggingface/transformers");
      env.cacheDir = cacheDir;
      const { KokoroTTS } = await import("kokoro-js");
      return KokoroTTS.from_pretrained(MODEL, { dtype: "fp32", device: "cpu", progress_callback: onProgress });
    })();
    loading.catch(() => { loading = null; }); // try again next time
  }
  return loading;
}

export async function speak(text, who, options) {
  const line = sayable(text);
  const person = Object.hasOwn(PEOPLE, who) ? PEOPLE[who] : PEOPLE.maya;
  if (!line) throw new AiError("bad_input", "Nothing to say.");
  const model = await loadVoices(options);
  const out = await model.generate(line, person);
  return { audio: out.audio, rate: out.sampling_rate };
}
