// The invite code, kept in its own small file in Prepd's private folder. The page never needs to store it.
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { prepd } from "../engine/providers/prepd.js";

export function inviteKeeper(file) {
  let loaded;
  // Read once, before anything asks which AIs are ready.
  const load = () => (loaded ||= readFile(file(), "utf8").then((t) => prepd.remember(JSON.parse(t))).catch(() => {}));
  return {
    load,
    status: async () => { await load(); return prepd.status(); },
    async use({ code }) {
      await load();
      const s = await prepd.redeem(String(code || "").slice(0, 60));
      await writeFile(file(), JSON.stringify({ code: s.code, name: s.name }), { mode: 0o600 });
      return s;
    },
    async drop() { await load(); prepd.forget(); await rm(file(), { force: true }); return prepd.status(); },
  };
}
export const inviteFile = (dir) => path.join(dir, "prepd-invite.json");
