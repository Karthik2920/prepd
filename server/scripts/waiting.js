// Who asked to hear about Windows: `npm run waiting`, or `npm run waiting -- forget EMAIL`.
import { redisStore } from "../lib/store.js";
const [what, email] = process.argv.slice(2);
try {
  const store = redisStore();
  if (what === "forget") console.log((await store.forgetWaiting(String(email || "").trim().toLowerCase())) ? "Deleted." : "That email isn't on the list.");
  else {
    const rows = Object.entries(await store.waiting()).map(([email, i]) => ({ email, interview: { week: "this week", month: "this month", later: "later" }[i.when] || "no date", asked: i.day }));
    if (rows.length) console.table(rows.sort((a, b) => a.asked.localeCompare(b.asked)));
    console.log(`${rows.length} waiting.`);
  }
} catch (err) { console.error(err.message); process.exitCode = 1; }
