// The two times Prepd itself goes online: to see if there's a newer Prepd, and to send a note someone wrote to us.
import { app, net } from "electron";
import { isNewer, versionIn } from "../engine/version.js";
import { AiError } from "../engine/errors.js";

const testing = process.env.PREPD_SMOKE === "1", local = process.env.PREPD_ONLINE; // tests use a pretend server, or none
const SITE = local || (testing ? "" : "https://karthiksaraf.dev"), SERVER = local || (testing ? "" : "https://prepd-server.vercel.app");
let problem = ""; // which part last failed and how, never what was written
export const sawProblem = (name, code) => { problem = `${name} ${code || "failed"}`; };

// Quiet if anything goes wrong: an update is never worth bothering someone about.
export async function newerPrepd() {
  if (!SITE) return { version: "" };
  try {
    const res = await net.fetch(`${SITE}/prepd/version.json`, { signal: AbortSignal.timeout(8000), credentials: "omit", cache: "no-store" });
    const v = res.ok ? versionIn(await res.text()) : "";
    return { version: isNewer(v, app.getVersion()) ? v : "" };
  } catch { return { version: "" }; }
}
export const aboutNote = () => ({ app: app.getVersion(), mac: process.getSystemVersion(), problem });
export async function sendNote({ text, email }) {
  const no = (message, detail) => new AiError("not_sent", message, detail);
  let res;
  try {
    res = await net.fetch(`${SERVER}/api/note`, { method: "POST", signal: AbortSignal.timeout(15_000), credentials: "omit", headers: { "content-type": "application/json", "x-prepd": "app" },
      body: JSON.stringify({ text: String(text || "").slice(0, 2000), email: String(email || "").slice(0, 200), ...aboutNote() }) });
  } catch (err) { throw no("That didn't send. Check your internet and try again.", err.message); }
  if (!res.ok) throw no((await res.json().catch(() => ({}))).error || "That didn't send. Please try again.");
  return true;
}
