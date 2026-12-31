// Making invite codes. No letters or numbers that look alike (I, L, O, U, 0, 1).
import { randomInt } from "node:crypto";
const LETTERS = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const showCode = (id) => `PREPD-${id.slice(0, 4)}-${id.slice(4)}`;
export async function newCode(store, name, interviews = 3) {
  name = String(name || "").trim().slice(0, 40);
  if (!name) throw new Error("Who is it for?");
  if (!Number.isInteger(interviews) || interviews < 1 || interviews > 50) throw new Error("Interviews must be a number from 1 to 50.");
  let id;
  do id = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join(""); while (await store.code(id));
  await store.saveCode(id, { name, interviews, made: new Date().toISOString().slice(0, 10) });
  return showCode(id);
}
