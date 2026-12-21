// How an answer *sounded*, measured from the recording and its transcript. Everything here is
// plain arithmetic on this computer: no AI, no guessing at feelings. Each signal is something
// a listener would notice: pace, long pauses, filler words, hedging, a flat voice, trailing off.
//
// Audio is 16 kHz mono (what the recorder sends). It's cut into 32 ms frames; a frame is
// "voiced" when it's loud enough. Pitch comes from autocorrelation on voiced frames.
export const RATE = 16000;
const FRAME = 512; // 32 ms

// Spoken fillers that survive transcription. ("um" and "uh" are often removed by the speech
// model, so they're counted when present but may be under-counted: the app says so.)
const FILLERS = ["um", "uh", "erm", "like", "you know", "basically", "actually", "literally", "i mean", "sort of like", "kind of like", "so yeah"];
const HEDGES = ["i think", "i guess", "maybe", "kind of", "sort of", "probably", "i feel like", "hopefully", "i'm not sure", "a little bit", "i believe"];

// Loudness per frame, in decibels.
export function frameLevels(audio) {
  const out = new Float32Array(Math.floor(audio.length / FRAME));
  for (let f = 0; f < out.length; f++) {
    let sum = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i++) sum += audio[i] * audio[i];
    out[f] = 10 * Math.log10(sum / FRAME + 1e-10);
  }
  return out;
}

// The pitch of one frame in Hz, or 0 when it has no clear pitch (noise, a consonant, silence).
// Autocorrelation: a voice repeats itself every pitch period; find the lag that matches best.
export function framePitch(audio, start) {
  const minLag = Math.floor(RATE / 400); // 400 Hz, a high voice
  const maxLag = Math.floor(RATE / 75); // 75 Hz, a low voice
  let energy = 0;
  for (let i = 0; i < FRAME; i++) energy += audio[start + i] * audio[start + i];
  if (energy <= 0) return 0;
  let best = 0;
  let bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < FRAME; i++) sum += audio[start + i] * audio[start + i + lag];
    const r = sum / energy;
    if (r > best) { best = r; bestLag = lag; }
  }
  return best > 0.5 ? RATE / bestLag : 0;
}

function count(text, phrases) {
  const lower = ` ${text.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ")} `;
  const found = {};
  for (const p of phrases) {
    const n = lower.split(` ${p} `).length - 1;
    if (n) found[p] = n;
  }
  return found;
}
const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const std = (xs) => {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};

export function analyzeDelivery(audio, transcript) {
  const levels = frameLevels(audio);
  const seconds = audio.length / RATE;
  const words = String(transcript || "").split(/\s+/).filter(Boolean).length;

  // Voiced frames: within 30 dB of the loudest stretch, and above a floor.
  const sorted = [...levels].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)] ?? -100;
  const threshold = Math.max(loud - 30, -55);
  const voiced = Array.from(levels, (l) => l > threshold);
  const first = voiced.indexOf(true);
  const last = voiced.lastIndexOf(true);

  // Pauses: silent runs inside the answer (not before the first word or after the last).
  const pauses = [];
  let run = 0;
  for (let f = Math.max(first, 0); f <= last; f++) {
    if (!voiced[f]) run++;
    else { if (run * FRAME / RATE >= 2) pauses.push(Math.round((run * FRAME / RATE) * 10) / 10); run = 0; }
  }
  const spokenFrames = first < 0 ? 0 : last - first + 1;
  const pausedSeconds = pauses.reduce((a, b) => a + b, 0);
  const speakingSeconds = Math.max(0.5, (spokenFrames * FRAME) / RATE - pausedSeconds);
  const wpm = Math.round((words / speakingSeconds) * 60);

  // Pitch variety in semitones (how much the voice moves), and volume variety in dB.
  const pitches = [];
  for (let f = 0; f < levels.length; f++) if (voiced[f]) { const p = framePitch(audio, f * FRAME); if (p) pitches.push(p); }
  const median = [...pitches].sort((a, b) => a - b)[Math.floor(pitches.length / 2)] || 1;
  const semitones = pitches.map((p) => 12 * Math.log2(p / median)).filter((s) => Math.abs(s) < 12); // drop octave errors
  const pitchVariety = Math.round(std(semitones) * 10) / 10;
  const voicedLevels = levels.filter((_, f) => voiced[f]);
  const volumeVariety = Math.round(std(voicedLevels) * 10) / 10;

  // Trailing off: the last fifth of the answer much quieter than the rest.
  const span = voicedLevels.length;
  const tail = voicedLevels.slice(Math.floor(span * 0.8));
  const body = voicedLevels.slice(0, Math.floor(span * 0.8));
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const trailingOff = span > 40 && avg(body) - avg(tail) > 6;

  const fillers = count(transcript, FILLERS);
  const hedges = count(transcript, HEDGES);
  const minutes = Math.max(speakingSeconds / 60, 0.25);
  return {
    seconds: Math.round(seconds * 10) / 10,
    speakingSeconds: Math.round(speakingSeconds * 10) / 10,
    words, wpm,
    pace: words < 8 ? "unknown" : wpm < 110 ? "slow" : wpm > 175 ? "fast" : "good",
    pauses, // seconds of each pause of 2 s or more
    fillers, fillerCount: total(fillers), fillersPerMinute: Math.round((total(fillers) / minutes) * 10) / 10,
    hedges, hedgeCount: total(hedges),
    pitchVariety, flat: pitches.length >= 30 && pitchVariety < 1.5,
    volumeVariety, trailingOff,
  };
}

// Turn the measurements into short, kind, specific notes. Each note says what to do.
export function deliveryNotes(d) {
  const notes = [];
  if (d.pace === "fast") notes.push(`${d.wpm} words a minute is fast. Slow down a little and let your key points land.`);
  else if (d.pace === "slow") notes.push(`${d.wpm} words a minute is on the slow side. Keep sentences moving so the story doesn't stall.`);
  if (d.pauses.length >= 2) notes.push(`${d.pauses.length} long pauses. A short pause is fine; plan your next point (STAR helps) to avoid long ones.`);
  if (d.fillersPerMinute >= 4) {
    const top = Object.entries(d.fillers).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([w, n]) => `“${w}” ×${n}`).join(", ");
    notes.push(`Filler words: ${top}. Try a silent pause instead.`);
  }
  if (d.hedgeCount >= 2) {
    const top = Object.entries(d.hedges).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([w, n]) => `“${w}” ×${n}`).join(", ");
    notes.push(`Hedging: ${top}. Say what you did with certainty.`);
  }
  if (d.flat) notes.push("Your voice stayed quite flat. Lift your tone on the result: it's the part they'll remember.");
  if (d.trailingOff) notes.push("You got quieter at the end. Finish as strongly as you started.");
  return notes;
}
