// Copies the app's instructions to the AI into the server (only the server's folder is put online).
// Run after changing any prompt: `npm run build`. A test fails if you forget.
import { writeFileSync } from "node:fs";
import { TASKS } from "../../engine/tasks.js";
writeFileSync(new URL("../lib/tasks.json", import.meta.url), JSON.stringify(TASKS, null, 1) + "\n");
console.log(`${Object.keys(TASKS).length} tasks written`);
