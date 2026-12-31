// Try the server on this Mac: `npm run dev`. Codes live in memory and vanish when it stops.
// With --fake no AI is used and nothing is spent.
import { makeHandlers } from "../lib/handlers.js";
import { memoryStore } from "../lib/store.js";
import { claudeAi } from "../lib/claude.js";
import { newCode } from "../lib/codes.js";
import { fakeAi } from "./fake.js";
import { serve } from "./serve.js";
const store = memoryStore();
const { base } = await serve(makeHandlers({ store, ai: process.argv.includes("--fake") ? fakeAi() : claudeAi() }), 8787);
console.log(`Prepd's server is on ${base}\nCode: ${await newCode(store, "Test")}\nOpen the app with: PREPD_SERVER=${base} npm run app`);
