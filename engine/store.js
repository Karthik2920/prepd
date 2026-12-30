// Saving Prepd's work on this computer: one JSON file in the app's private folder.
// It holds the resume, and the jobs you're preparing for; each job keeps its description,
// its fit result, its interviews and its chats.
//
// Everything that comes in (from the window, or read back from disk) goes through normalize():
// unknown fields are dropped, text is capped, lists are trimmed. So a damaged or edited file
// can never break the app or grow without limit. Writes are atomic: a temporary file is
// written first and then renamed over the old one, so a crash mid-save can't corrupt it.
import { readFile, writeFile, rename, mkdir, unlink, copyFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { STORY_LIMITS } from "./stories.js";

export const STORE_LIMITS = {
  resume: 12_000, jd: 8_000, title: 160, jobs: 50, interviews: 40, chats: 20, messages: 60,
  message: 4_000, bytes: 8 * 1024 * 1024,
};
const VERSION = 1;

export function emptyStore() {
  return { version: VERSION, resume: { text: "", fileName: "", detail: "" }, jobs: [], stories: [], activeJobId: "", provider: "", when: "" };
}

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v) => (Number.isFinite(v) ? v : 0);
const list = (v, max) => (Array.isArray(v) ? v.slice(-max) : []);
const id = (v) => (typeof v === "string" && /^[A-Za-z0-9-]{6,64}$/.test(v) ? v : randomUUID());
// Data Prepd itself produced (fit results, questions, feedback): kept as plain JSON, size-capped.
function plain(v, maxChars) {
  if (v === null || v === undefined) return null;
  try {
    const s = JSON.stringify(v);
    return s.length > maxChars ? null : JSON.parse(s);
  } catch {
    return null;
  }
}

function normalizeMessage(m) {
  return { role: m && m.role === "assistant" ? "assistant" : "user", content: str(m && m.content, STORE_LIMITS.message),
    follow_ups: list(m && m.follow_ups, 3).map((f) => str(f, 200)).filter(Boolean),
    unverified: list(m && m.unverified, 20).map((f) => str(f, 40)).filter(Boolean) };
}

function normalizeInterview(iv) {
  if (!iv || typeof iv !== "object") return null;
  return {
    id: id(iv.id), date: num(iv.date), type: str(iv.type, 20), count: num(iv.count), role: str(iv.role, STORE_LIMITS.title),
    questions: plain(list(iv.questions, 12), 120_000) || [],
    answers: list(iv.answers, 12).map((a) => str(a, STORE_LIMITS.message)),
    feedback: plain(list(iv.feedback, 12), 120_000) || [],
    followUps: list(iv.followUps, 12).map((f) => (f && typeof f === "object" ? { question: str(f.question, 400), about: str(f.about, 400), answer: str(f.answer, STORE_LIMITS.message) } : null)),
    delivery: plain(list(iv.delivery, 12), 60_000) || [],
    times: list(iv.times, 12).map(num),
    tries: plain(list(iv.tries, 12), 60_000) || [], // scores of each attempt at a question (never the audio)
    panel: plain(iv.panel, 40_000),                // what the panel said, if you listened
    asks: list(iv.asks, 3).map((q) => str(q, 300)).filter(Boolean), // questions to ask them
    finished: iv.finished === true,
  };
}

function normalizeJob(j) {
  if (!j || typeof j !== "object") return null;
  return {
    id: id(j.id), title: str(j.title, STORE_LIMITS.title), company: str(j.company, STORE_LIMITS.title),
    jd: str(j.jd, STORE_LIMITS.jd),
    source: j.source && typeof j.source === "object" ? { host: str(j.source.host, 200), url: str(j.source.url, 2000) } : null,
    createdAt: num(j.createdAt), updatedAt: num(j.updatedAt),
    bridge: plain(j.bridge, 200_000),
    fit: plain(j.fit, 200_000), fitKey: str(j.fitKey, STORE_LIMITS.resume + STORE_LIMITS.jd + 10),
    interviews: list(j.interviews, STORE_LIMITS.interviews).map(normalizeInterview).filter(Boolean),
    // Notes from real interviews: what they asked, how it went.
    debriefs: list(j.debriefs, 30).filter((d) => d && typeof d === "object").map((d) => ({ id: id(d.id), date: num(d.date),
      questions: list(d.questions, 20).map((q) => str(q, 400)).filter(Boolean), outcome: str(d.outcome, 20), notes: str(d.notes, STORE_LIMITS.message) })),
    chats: list(j.chats, STORE_LIMITS.chats).map((c) => ({ id: id(c && c.id), date: num(c && c.date),
      messages: list(c && c.messages, STORE_LIMITS.messages).map(normalizeMessage).filter((m) => m.content) })),
  };
}

// The one gate everything passes through.
export function normalize(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const out = emptyStore();
  const r = s.resume && typeof s.resume === "object" ? s.resume : {};
  out.resume = { text: str(r.text, STORE_LIMITS.resume), fileName: str(r.fileName, 260), detail: str(r.detail, 300) };
  const seen = new Set();
  out.jobs = list(s.jobs, STORE_LIMITS.jobs).map(normalizeJob).filter((j) => j && !seen.has(j.id) && seen.add(j.id));
  out.activeJobId = out.jobs.some((j) => j.id === s.activeJobId) ? s.activeJobId : (out.jobs.at(-1)?.id || "");
  out.provider = /^[a-z]{1,20}$/.test(s.provider || "") ? s.provider : "";
  out.when = ["now", "tonight", "week"].includes(s.when) ? s.when : "";
  // The story bank belongs to the person, not to a job.
  out.stories = list(s.stories, STORY_LIMITS.stories).filter((x) => x && typeof x === "object").map((x) => ({
    id: id(x.id), title: str(x.title, STORY_LIMITS.title), text: str(x.text, STORY_LIMITS.text),
    tags: list(x.tags, STORY_LIMITS.tags).filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim().slice(0, STORY_LIMITS.tag)),
    // A few words to remember it by, what it's good for, and the resume line it began from.
    steps: list(x.steps, 5).filter((t) => t && typeof t === "object").map((t) => ({ words: str(t.words, 60), quote: str(t.quote, 200) })).filter((t) => t.words),
    uses: list(x.uses, 3).map((u) => str(u, 40)).filter(Boolean), seed: str(x.seed, 300),
    createdAt: num(x.createdAt), updatedAt: num(x.updatedAt),
  }));
  return out;
}

// Read the saved file. Missing: a fresh store. Unreadable: set it aside as .broken and start fresh,
// so the user's data is never silently thrown away.
export async function readStore(file) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return emptyStore();
    throw err;
  }
  try {
    return normalize(JSON.parse(text));
  } catch {
    await copyFile(file, `${file}.broken`).catch(() => {});
    return emptyStore();
  }
}

export async function writeStore(file, data) {
  const clean = normalize(data);
  const text = JSON.stringify(clean);
  if (Buffer.byteLength(text) > STORE_LIMITS.bytes) throw Object.assign(new Error("Your saved data is too large. Delete some old jobs."), { code: "bad_input" });
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 }); // only this user can read it
  await rename(tmp, file);
  return clean;
}

export async function deleteStore(file) {
  await unlink(file).catch((err) => { if (err.code !== "ENOENT") throw err; });
}
