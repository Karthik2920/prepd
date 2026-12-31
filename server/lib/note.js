// "Tell us what to fix" in the app: keeps what someone typed, an email only if they want a reply, and which Prepd they have.
import { createHash, randomUUID } from "node:crypto";
const TRIES = 6, A_DAY = 300, MOST = 2000; // an hour from one address; from everyone in a day; kept in all
// One line of plain text: nothing that could act on the terminal it's read in.
const plain = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, max) : "");

export function makeNote({ store }) {
  const say = (status, body) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  return async function note(req) {
    if (req.headers.get("x-prepd") !== "app") return say(403, { error: "Please send this from Prepd." }); // a web page can't add this header
    try {
      const raw = await req.text();
      let b = null; try { b = raw.length < 12_000 ? JSON.parse(raw) : null; } catch { /* not ours */ }
      const text = plain(b?.text, 2000), email = plain(b?.email, 200).toLowerCase();
      if (text.length < 3) return say(400, { error: "Write a few words first." });
      if (email && !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z0-9-]{2,}$/.test(email)) return say(400, { error: "That email doesn't look right." });
      const who = createHash("sha256").update(`prepd ${req.headers.get("x-real-ip") || "local"}`).digest("hex").slice(0, 16);
      const mine = `notes:${who}:${Math.floor(Date.now() / 3_600_000)}`, today = `notes:all:${new Date().toISOString().slice(0, 10)}`;
      const tries = await store.add(mine, 1); await store.expire(mine, 3600);
      if (tries > TRIES) return say(429, { error: "That's a lot of notes. Please wait an hour." });
      const all = await store.add(today, 1); await store.expire(today, 90_000);
      if (all > A_DAY || Object.keys(await store.notes()).length >= MOST) return say(503, { error: "We can't take more notes right now. Please try tomorrow." });
      await store.saveNote(randomUUID().slice(0, 8), { text, email, app: plain(b.app, 20), mac: plain(b.mac, 20), problem: plain(b.problem, 60), at: new Date().toISOString().slice(0, 16) });
      return say(200, { ok: true });
    } catch (err) { console.error("note", err.name); return say(500, { error: "That didn't send. Please try again." }); }
  };
}
