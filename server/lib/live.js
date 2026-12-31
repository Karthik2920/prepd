// The real thing: Redis and Claude, set up once and shared by requests.
import { makeHandlers } from "./handlers.js";
import { redisStore } from "./store.js";
import { claudeAi } from "./claude.js";
let ready;
export const live = () => (ready ||= makeHandlers({ store: redisStore(), ai: claudeAi() }));
