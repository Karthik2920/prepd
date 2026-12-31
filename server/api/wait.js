import { makeWait } from "../lib/wait.js";
import { redisStore } from "../lib/store.js";
let ready;
const run = (req) => (ready ||= makeWait({ store: redisStore() }))(req);
export const POST = run, OPTIONS = run;
