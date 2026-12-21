// Copies the browser files Prepd's window needs out of node_modules into ui/vendor/.
// The window may only load its own files (see the Content-Security-Policy in ui/index.html),
// so libraries are copied in rather than loaded from the internet. Runs after `npm install`.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "ui", "vendor");
mkdirSync(out, { recursive: true });
for (const f of ["gsap.min.js", "SplitText.min.js"]) copyFileSync(join(root, "node_modules", "gsap", "dist", f), join(out, f));
console.log("Copied GSAP into ui/vendor");
