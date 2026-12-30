// Find an installed CLI. A desktop app opened from the Dock or Start menu does NOT get
// the PATH your terminal has, so `claude` may be installed but invisible to the app.
// We search PATH plus the places these tools usually install themselves.
import { access, constants } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const HOME = homedir();
export const COMMON_DIRS = [
  path.join(HOME, ".local", "bin"),
  path.join(HOME, ".claude", "local"),
  path.join(HOME, ".npm-global", "bin"),
  path.join(HOME, ".bun", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
];

// Windows note for the packaging step: npm installs CLIs there as .cmd files, which Node
// will not spawn without a shell. We'll handle that when we build the Windows installer.
export async function findBinary(name, extraDirs = []) {
  const dirs = [...(process.env.PATH || "").split(path.delimiter), ...COMMON_DIRS, ...extraDirs].filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of new Set(dirs)) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // not here, keep looking
      }
    }
  }
  return null;
}
