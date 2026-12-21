// Light or dark. Runs before the page draws, so it never flashes the wrong theme.
// "system" (the default) follows the Mac's Appearance setting and changes live with it;
// the top-bar button cycles system → light → dark and remembers the choice on this computer.
(() => {
  const KEY = "prepd-theme";
  const mac = matchMedia("(prefers-color-scheme: dark)");
  const ORDER = ["system", "light", "dark"];
  const LABEL = { system: "Theme: same as your Mac", light: "Theme: light", dark: "Theme: dark" };
  // Icons are drawn with DOM calls, not HTML strings, like everything else in the app.
  const ICON = {
    system: [["circle", { cx: 12, cy: 12, r: 8 }], ["path", { d: "M12 4a8 8 0 0 1 0 16z", fill: "currentColor" }]],
    light: [["circle", { cx: 12, cy: 12, r: 4 }], ["path", { d: "M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" }]],
    dark: [["path", { d: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" }]],
  };

  let choice = "system";
  try { choice = localStorage.getItem(KEY) || "system"; } catch { /* private storage off: just follow the Mac */ }
  if (!ORDER.includes(choice)) choice = "system";

  function apply() {
    const scheme = choice === "system" ? (mac.matches ? "dark" : "light") : choice;
    document.documentElement.dataset.scheme = scheme;
    const btn = document.getElementById("theme");
    if (btn) {
      btn.title = LABEL[choice];
      btn.setAttribute("aria-label", LABEL[choice]);
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      for (const [tag, attrs] of ICON[choice]) {
        const n = document.createElementNS(ns, tag);
        for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", ...attrs })) n.setAttribute(k, String(v));
        svg.append(n);
      }
      btn.replaceChildren(svg);
    }
    window.dispatchEvent(new CustomEvent("prepd-scheme", { detail: scheme }));
  }

  apply();
  mac.addEventListener("change", () => { if (choice === "system") apply(); });
  document.addEventListener("DOMContentLoaded", () => {
    apply();
    document.getElementById("theme")?.addEventListener("click", () => {
      choice = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length];
      try { localStorage.setItem(KEY, choice); } catch { /* not remembered, still applied */ }
      apply();
    });
  });
})();
