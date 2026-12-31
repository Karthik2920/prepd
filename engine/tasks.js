// Every kind of request Prepd makes to an AI, by name. Prepd's server keeps its own copy of this list
// (server/lib/tasks.json, written by `npm run build` in server/), so an invite code can only be used
// for these jobs, never as a general-purpose AI.
import * as P from "./prompts.js";
import * as B from "./bridge.js";
import * as R from "./room.js";
import * as T from "./tell.js";

export const TASKS = {
  fit: { system: P.FIT_SYSTEM, schema: P.FIT_SCHEMA },
  questions: { system: P.QUESTIONS_SYSTEM, schema: P.QUESTIONS_SCHEMA }, // starts an interview
  followUp: { system: P.FOLLOWUP_SYSTEM, schema: P.FOLLOWUP_SCHEMA },
  feedback: { system: P.FEEDBACK_SYSTEM, schema: P.FEEDBACK_SCHEMA },
  panel: { system: R.PANEL_SYSTEM, schema: R.PANEL_SCHEMA },
  surprise: { system: R.SURPRISE_SYSTEM, schema: R.SURPRISE_SCHEMA },
  chat: { system: P.CHAT_SYSTEM, schema: P.CHAT_SCHEMA },
  bullets: { system: P.BULLETS_SYSTEM, schema: P.BULLETS_SCHEMA },
  pitch: { system: P.PITCH_SYSTEM, schema: P.PITCH_SCHEMA },
  askThem: { system: P.ASK_SYSTEM, schema: P.ASK_SCHEMA },
  map: { system: B.MAP_SYSTEM, schema: B.MAP_SCHEMA },
  lesson: { system: B.LESSON_SYSTEM, schema: B.LESSON_SCHEMA },
  check: { system: B.CHECK_SYSTEM, schema: B.CHECK_SCHEMA },
  storyIdeas: { system: T.IDEAS_SYSTEM, schema: T.IDEAS_SCHEMA },
  shape: { system: T.SHAPE_SYSTEM, schema: T.SHAPE_SCHEMA },
};

export const taskOf = (system) => Object.keys(TASKS).find((name) => TASKS[name].system === system) || "";
