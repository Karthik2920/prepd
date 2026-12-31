// What people told us from inside Prepd: `npm run notes`, or `npm run notes -- done ID` to delete one.
import { redisStore } from "../lib/store.js";
const [what, id] = process.argv.slice(2);
try {
  const store = redisStore();
  if (what === "done") console.log((await store.dropNote(String(id || ""))) ? "Deleted." : "No note with that ID.");
  else {
    const rows = Object.entries(await store.notes()).sort((a, b) => a[1].at.localeCompare(b[1].at));
    for (const [key, n] of rows) console.log(`\n${n.at.replace("T", " ")}  Prepd ${n.app}, macOS ${n.mac}  [${key}]${n.email ? `\nReply to: ${n.email}` : ""}${n.problem ? `\nLast error: ${n.problem}` : ""}\n${n.text}`);
    console.log(`\n${rows.length} notes.`);
  }
} catch (err) { console.error(err.message); process.exitCode = 1; }
