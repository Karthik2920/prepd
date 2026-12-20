// Manual check of on-device speech to text: `npm run try:voice`.
// macOS's `say` speaks a sample answer into a WAV file, then Whisper transcribes it.
// The first run downloads the model (~75 MB) into .cache/models.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readWav, transcribe } from "../engine/voice/whisper.js";

const sentence = "At my internship I fixed a login bug that affected three hundred users. I added input validation and a regression test, so it never came back.";
const dir = mkdtempSync(path.join(tmpdir(), "prepd-voice-"));
const wav = path.join(dir, "answer.wav");
execFileSync("say", ["-o", wav, "--data-format=LEF32@16000", sentence]);
const audio = readWav(readFileSync(wav));
rmSync(dir, { recursive: true, force: true });
console.log(`Audio: ${(audio.length / 16000).toFixed(1)} s`);

let last = "";
const started = Date.now();
const text = await transcribe(audio, {
  cacheDir: path.resolve(".cache/models"),
  onProgress: (p) => {
    if (p.status === "progress" && p.file?.endsWith(".onnx")) {
      const line = `Downloading ${p.file}: ${Math.round(p.progress)}%`;
      if (line !== last && Math.round(p.progress) % 25 === 0) console.log((last = line));
    }
  },
});
console.log(`First run (with download and load): ${((Date.now() - started) / 1000).toFixed(1)} s`);
const again = Date.now();
await transcribe(audio, { cacheDir: path.resolve(".cache/models") });
console.log(`Second run (model ready): ${((Date.now() - again) / 1000).toFixed(1)} s`);
console.log(`\nSaid:  ${sentence}\nHeard: ${text}`);
