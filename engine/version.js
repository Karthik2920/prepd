// Is there a newer Prepd? Only plain versions like 1.2.3 count.
const parts = (v) => (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v.split(".").map(Number) : null);
export function versionIn(text) { try { const v = JSON.parse(text.slice(0, 500)).version; return parts(v) ? v : ""; } catch { return ""; } }
export function isNewer(there, here) {
  const a = parts(there), b = parts(here); if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
