import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeDelivery, deliveryNotes, framePitch, RATE } from "../engine/voice/delivery.js";

// A voice-like sound: a pitch with two harmonics, `seconds` long. `pitchAt(t)` gives Hz over time.
function voice(seconds, pitchAt = () => 150, loud = 0.3) {
  const out = new Float32Array(Math.round(seconds * RATE));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * pitchAt(t)) / RATE;
    const a = typeof loud === "function" ? loud(t) : loud;
    out[i] = a * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase));
  }
  return out;
}
const join = (...parts) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const silence = (s) => new Float32Array(Math.round(s * RATE));
const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

test("pitch tracking finds a known pitch", () => {
  const a = voice(0.2, () => 200);
  assert.ok(Math.abs(framePitch(a, 0) - 200) < 8, String(framePitch(a, 0)));
  assert.equal(framePitch(silence(0.1), 0), 0);
});

test("pace is words per minute of actual speaking, not counting long pauses", () => {
  const audio = join(voice(10), silence(4), voice(10)); // 20 s of speech around a 4 s pause
  const d = analyzeDelivery(audio, words(50));
  assert.deepEqual(d.pauses.map(Math.round), [4]);
  assert.ok(Math.abs(d.wpm - 150) <= 6, String(d.wpm)); // 50 words in 20 s of speech
  assert.equal(d.pace, "good");
  assert.equal(analyzeDelivery(voice(20), words(80)).pace, "fast"); // 240 wpm
});

test("a flat voice is flagged; a moving one is not", () => {
  assert.equal(analyzeDelivery(voice(8, () => 150), words(20)).flat, true);
  const lively = analyzeDelivery(voice(8, (t) => 150 * 2 ** (Math.sin(t * 2) * 5 / 12)), words(20)); // ±5 semitones
  assert.equal(lively.flat, false);
  assert.ok(lively.pitchVariety > 2, String(lively.pitchVariety));
});

test("trailing off at the end is noticed", () => {
  const fading = voice(10, () => 160, (t) => (t < 8 ? 0.3 : 0.03));
  assert.equal(analyzeDelivery(fading, words(25)).trailingOff, true);
  assert.equal(analyzeDelivery(voice(10), words(25)).trailingOff, false);
});

test("fillers and hedges are counted as whole phrases", () => {
  const d = analyzeDelivery(voice(20), "So like I think we basically, like, maybe fixed it. You know, I think it worked. I liked it.");
  assert.deepEqual(d.fillers, { like: 2, "you know": 1, basically: 1 }); // "liked" is not "like"
  assert.deepEqual(d.hedges, { "i think": 2, maybe: 1 });
});

test("notes say what to do, and stay quiet when delivery is fine", () => {
  const notes = deliveryNotes({ pace: "fast", wpm: 190, pauses: [3, 2.5], fillers: { like: 5 }, fillersPerMinute: 5, hedges: { "i think": 2 }, hedgeCount: 2, flat: true, trailingOff: true });
  assert.equal(notes.length, 6);
  assert.ok(notes[0].includes("190"));
  assert.deepEqual(deliveryNotes({ pace: "good", wpm: 140, pauses: [], fillers: {}, fillersPerMinute: 0, hedges: {}, hedgeCount: 0, flat: false, trailingOff: false }), []);
});
