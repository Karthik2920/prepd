// The Ember sky: a slow orange sunrise behind every page.
// A few soft blobs drawn on a canvas at 1/8 of the window's size (cheap to draw), then blurred by CSS.
// `window.glow.rise` lifts the sunrise (0 = low, 1 = high) and `window.glow.power` brightens it;
// motion.js animates both as you move through the app. Nothing here touches the page's content.
(() => {
  const canvas = document.getElementById("glow");
  if (!canvas) return;
  const g = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const glow = (window.glow = { rise: 0, power: 1 });

  // Dark: a sunrise in a night sky. Light: the same sun at dawn, softer peach tones that tint the cream page.
  const NIGHT = [
    { c: [255, 106, 26], x: 0.5, y: 1.12, r: 0.75, sx: 0.06, sy: 0.04, sp: 0.17 },
    { c: [255, 178, 122], x: 0.42, y: 1.02, r: 0.38, sx: 0.12, sy: 0.05, sp: 0.23 },
    { c: [184, 50, 26], x: 0.8, y: 1.0, r: 0.55, sx: 0.08, sy: 0.06, sp: 0.11 },
    { c: [120, 40, 90], x: 0.12, y: 0.95, r: 0.5, sx: 0.07, sy: 0.05, sp: 0.13 },
  ];
  const DAWN = [
    { c: [255, 150, 90], x: 0.5, y: 1.12, r: 0.75, sx: 0.06, sy: 0.04, sp: 0.17 },
    { c: [255, 200, 150], x: 0.42, y: 1.02, r: 0.38, sx: 0.12, sy: 0.05, sp: 0.23 },
    { c: [255, 120, 100], x: 0.8, y: 1.0, r: 0.55, sx: 0.08, sy: 0.06, sp: 0.11 },
    { c: [230, 170, 210], x: 0.12, y: 0.95, r: 0.5, sx: 0.07, sy: 0.05, sp: 0.13 },
  ];
  let blobs = NIGHT;
  let strength = 0.55;
  const setScheme = (scheme) => { blobs = scheme === "light" ? DAWN : NIGHT; strength = scheme === "light" ? 0.42 : 0.55; };
  setScheme(document.documentElement.dataset.scheme);
  addEventListener("prepd-scheme", (e) => setScheme(e.detail));

  function size() {
    canvas.width = Math.ceil(innerWidth / 8);
    canvas.height = Math.ceil(innerHeight / 8);
  }

  function draw(seconds) {
    const w = canvas.width, h = canvas.height;
    g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = "lighter";
    const a = Math.min(1, strength * glow.power);
    for (const b of blobs) {
      const x = (b.x + Math.sin(seconds * b.sp) * b.sx) * w;
      const y = (b.y - glow.rise * 0.35 + Math.cos(seconds * b.sp * 1.3) * b.sy) * h;
      const r = b.r * Math.max(w, h) * (0.9 + glow.rise * 0.25);
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(${b.c},${a})`);
      grad.addColorStop(1, `rgba(${b.c},0)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
    }
  }

  function frame(time) {
    // No drawing while the window is hidden, and a still sky when "Reduce motion" is on.
    if (!document.hidden) draw(still.matches ? 0 : time / 1000);
    requestAnimationFrame(frame);
  }

  size();
  addEventListener("resize", size);
  requestAnimationFrame(frame);
})();
