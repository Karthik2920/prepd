import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscript, readWav, transcribe } from "../engine/voice/whisper.js";

test("silence labels and stock silence phrases are not treated as speech", () => {
  assert.equal(cleanTranscript(" you"), "");
  assert.equal(cleanTranscript("Thank you."), "");
  assert.equal(cleanTranscript("[BLANK_AUDIO]"), "");
  assert.equal(cleanTranscript("I built a  service. (music)"), "I built a service.");
  assert.equal(cleanTranscript("Thank you for the question. I built a service."), "Thank you for the question. I built a service.");
});

test("too-short or too-long recordings are refused before the model loads", async () => {
  await assert.rejects(transcribe(new Float32Array(100)), { code: "bad_input" });
  await assert.rejects(transcribe(new Float32Array(16000 * 60 * 6)), /5 minutes/);
});

test("reads a 16-bit WAV into samples between -1 and 1", () => {
  const samples = [0, 16384, -32768];
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24); buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => buf.writeInt16LE(v, 44 + i * 2));
  assert.deepEqual([...readWav(new Uint8Array(buf))], [0, 0.5, -1]);
});
