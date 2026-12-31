// "Tell me when it's ready" on the landing page: keeps an email, when their interview is, and the day they asked.
import { createHash } from "node:crypto";
const SITES = ["https://karthiksaraf.dev", "https://www.karthiksaraf.dev"], WHEN = ["week", "month", "later", "none"];
const TRIES = 10, MOST = 5000; // an hour from one address; people in all

export function makeWait({ store, sites = SITES }) {
  return async function wait(req) {
    const from = req.headers.get("origin"), ok = sites.includes(from);
    const headers = { "cache-control": "no-store", vary: "origin", ...(ok ? { "access-control-allow-origin": from, "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST" } : {}) };
    const say = (status, body) => Response.json(body, { status, headers });
    if (!ok) return say(403, { error: "Please use the form on Prepd's page." });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      const text = await req.text();
      let b = null; try { b = text.length < 2000 ? JSON.parse(text) : null; } catch { /* not ours */ }
      const email = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
      if (email.length > 200 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z0-9-]{2,}$/.test(email)) return say(400, { error: "That email doesn't look right." });
      const key = `waits:${createHash("sha256").update(`prepd ${req.headers.get("x-real-ip") || "local"}`).digest("hex").slice(0, 16)}:${Math.floor(Date.now() / 3_600_000)}`;
      const tries = await store.add(key, 1); await store.expire(key, 3600);
      if (tries > TRIES) return say(429, { error: "Too many tries. Please wait an hour." });
      const all = await store.waiting();
      if (!all[email] && Object.keys(all).length >= MOST) return say(503, { error: "The list is full right now." });
      await store.saveWaiting(email, { when: WHEN.includes(b.when) ? b.when : "none", day: all[email]?.day || new Date().toISOString().slice(0, 10) });
      return say(200, { ok: true }); // the same answer whether or not they were already on it
    } catch (err) { console.error("wait", err.name); return say(500, { error: "That didn't save. Please try again." }); }
  };
}
