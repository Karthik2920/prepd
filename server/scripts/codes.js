// Invite codes, from Terminal:
//   npm run codes                    everyone, what they've used and what it cost
//   npm run codes -- new Riya Sam    a code for each name (3 interviews each)
//   npm run codes -- more CODE 2     two more interviews
//   npm run codes -- off CODE        stop a code (`on CODE` brings it back)
import { redisStore } from "../lib/store.js";
import { newCode, showCode } from "../lib/codes.js";
import { cleanCode } from "../lib/handlers.js";

const [what = "list", ...rest] = process.argv.slice(2);
try {
  const store = redisStore();
  if (what === "new") {
    if (!rest.length) throw new Error("Add a name: npm run codes -- new Riya");
    for (const name of rest) console.log(`${name}: ${await newCode(store, name)}`);
  } else if (["off", "on", "more"].includes(what)) {
    const id = cleanCode(rest[0]), info = await store.code(id);
    if (!info) throw new Error("There's no code like that.");
    const more = Number(rest[1] || 1);
    if (what === "more" && !(Number.isInteger(more) && more > 0 && more <= 50)) throw new Error("How many more? Use a number from 1 to 50.");
    await store.saveCode(id, what === "more" ? { ...info, interviews: info.interviews + more } : { ...info, off: what === "off" });
    console.log(`${info.name}: ${what === "more" ? `${more} more` : what}`);
  } else if (what === "list") {
    const rows = [];
    for (const [id, c] of Object.entries(await store.codes())) rows.push({ name: c.name, code: showCode(id), interviews: `${await store.count(`used:${id}`)} of ${c.interviews}`, cost: `$${((await store.count(`spent:${id}`)) / 1e6).toFixed(2)}`, on: c.off ? "off" : "on" });
    if (rows.length) console.table(rows); else console.log("No codes yet. Make one: npm run codes -- new Riya");
    console.log(`Spent so far: $${((await store.count("spent")) / 1e6).toFixed(2)}`);
  } else throw new Error("Use: new, more, off, on, or nothing for the list.");
} catch (err) { console.error(err.message); process.exitCode = 1; }
