// The real thing: Redis and Claude, set up once and shared by requests.
import { makeHandlers } from "./handlers.js";
import { redisStore } from "./store.js";
import { claudeAi } from "./claude.js";
let ready;
// If something isn't set up yet, say so politely instead of crashing.
const notReady = (err) => { console.error("setup", err.message); const no = () => Response.json({ error: { code: "server", message: "Prepd isn't ready yet. Please try again later." } }, { status: 503 }); return { code: no, ask: no }; };
export const live = () => { try { if (!process.env.ANTHROPIC_API_KEY) throw new Error("No Anthropic key is set."); return (ready ||= makeHandlers({ store: redisStore(), ai: claudeAi() })); } catch (err) { return notReady(err); } };
