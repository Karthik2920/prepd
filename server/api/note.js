import { makeNote } from "../lib/note.js";
import { redisStore } from "../lib/store.js";
let ready;
export const POST = (req) => (ready ||= makeNote({ store: redisStore() }))(req);
