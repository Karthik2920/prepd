// Prepd's building: a hallway you walk through, with a room behind each door.
// app.js decides which page shows; this file moves you there. Colours and layout are in hall.css,
// which looks at two things on <body>: data-room (where you are) and data-look (what's on the walls).
(() => {
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const body = document.body;
  let mx = 0, my = 0;

  // ---------- the chair: thousands of dots on the surface of a few soft boxes, lit from the pointer ----------
  const dots = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // the same chair every time
  // centre, half-sizes, roundness (higher is boxier), how many dots, how far it leans back
  function part([x, y, z], [a, b, c], e, count, lean = 0) {
    for (let i = 0; i < count; i++) {
      const area = [b * c, a * c, a * b];
      const pick = rnd() * (area[0] + area[1] + area[2]);
      const p = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
      p[pick < area[0] ? 0 : pick < area[0] + area[1] ? 1 : 2] = rnd() < 0.5 ? -1 : 1;
      const len = (Math.abs(p[0]) ** e + Math.abs(p[1]) ** e + Math.abs(p[2]) ** e) ** (1 / e);
      const u = p.map((v) => v / len);
      const n = u.map((v, k) => (Math.sign(v) * Math.abs(v) ** (e - 1)) / [a, b, c][k]);
      const l = Math.hypot(...n);
      dots.push([x + u[0] * a, y + u[1] * b, z + u[2] * c + lean * u[1] * b, n[0] / l, n[1] / l, n[2] / l, rnd()]);
    }
  }
  function build() {
    part([0, -0.02, 0], [0.62, 0.13, 0.58], 5, 13000);
    part([0, 0.78, -0.56], [0.6, 0.56, 0.1], 5, 16000, -0.16);
    for (const x of [-0.52, 0.52]) for (const z of [-0.46, 0.46]) part([x, -0.68, z], [0.055, 0.58, 0.055], 6, 2600);
    for (const x of [-0.68, 0.68]) { part([x, 0.36, -0.02], [0.065, 0.05, 0.56], 5, 3000); part([x, 0.12, 0.44], [0.045, 0.24, 0.045], 6, 1000); }
    part([0, -0.95, -0.46], [0.5, 0.035, 0.035], 5, 1000);
  }

  let angle = -0.55, drawn = "";

  function draw(canvas) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const aim = mx * 0.95 - 0.35;
    angle = calm() ? -0.55 : angle + (aim - angle) * 0.1;
    // Nothing moved since last time? Then there's nothing to draw.
    const now = [canvas.id, w, h, angle.toFixed(3), calm() ? 0 : mx.toFixed(2), calm() ? 0 : my.toFixed(2)].join();
    if (now === drawn) return;
    drawn = now;
    if (!dots.length) build();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const c = Math.cos(angle), s = Math.sin(angle), ct = Math.cos(0.2), st = Math.sin(0.2);
    const size = Math.min(h * 0.335, w * 0.42), x0 = w / 2, y0 = h * 0.5, cell = 5, cols = Math.ceil(w / cell) + 2;
    const front = new Float32Array(cols * (Math.ceil(h / cell) + 2)).fill(-9);
    let light = [mx * 0.9, -my * 0.8 + 0.35, 0.75];
    const ll = Math.hypot(...light);
    light = light.map((v) => v / ll);
    g.fillStyle = "#143829";
    g.beginPath();
    g.ellipse(x0 - mx * 40, y0 + size * 1.27, size * 1.05, size * 0.2, 0, 0, 7);
    g.fill();
    const seen = [];
    for (const p of dots) {
      const nz0 = -p[3] * s + p[5] * c, nz = p[4] * st + nz0 * ct;
      if (nz < 0) continue; // facing away
      const x = p[0] * c + p[2] * s, z = -p[0] * s + p[2] * c;
      const y = p[1] * ct - z * st, near = p[1] * st + z * ct, f = 5 / (5 - near);
      const px = x0 + x * f * size, py = y0 - y * f * size;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const at = Math.floor(py / cell) * cols + Math.floor(px / cell);
      if (near > front[at]) front[at] = near;
      seen.push(px, py, near, Math.max(0, (p[3] * c + p[5] * s) * light[0] + (p[4] * ct - nz0 * st) * light[1] + nz * light[2]), p[6], at);
    }
    g.fillStyle = "#f3ecd9";
    for (let k = 0; k < seen.length; k += 6) {
      if (seen[k + 2] < front[seen[k + 5]] - 0.1 || seen[k + 4] > 0.1 + seen[k + 3] * 1.05) continue; // hidden, or in shade
      const r = 1.1 + seen[k + 3] * 1.2;
      g.fillRect(seen[k], seen[k + 1], r, r);
    }
  }
  // ---------- the hallway ----------
  // Each side door: which page it opens, its sign, which wall, and how far along.
  const DOORS = [
    { room: "learn", go: "bridge", sign: "Learn the job", left: true, at: 1000 },
    { room: "stories", go: "stories", sign: "Your stories", left: false, at: 1700 },
    { room: "chat", go: "chat", sign: "Chat", left: true, at: 2500 },
    { room: "interview", go: "interview", sign: "Your interview" },
  ];
  const el = (tag, cls = "", text = "") => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
  for (const d of DOORS) {
    const door = el("div", "door"), sign = el("div", "sign", d.sign), leaf = el("span", "leaf");
    leaf.append(el("i"), el("i"), el("i"), el("i"));
    door.append(leaf);
    door.dataset.door = sign.dataset.door = d.go;
    door.dataset.paint = sign.dataset.paint = d.room;
    if (d.room === "interview") {
      door.classList.add("last");
      $("#world .end").append(door);
      sign.style.setProperty("--x", "0px");
      sign.style.setProperty("--z", "-4330px");
      sign.classList.add("high");
    } else {
      door.style[d.left ? "left" : "right"] = `${d.at - 195}px`;
      $(d.left ? "#wl" : "#wr").append(door);
      sign.style.setProperty("--x", d.left ? "-390px" : "390px");
      sign.style.setProperty("--z", `${-(d.at - 230)}px`);
    }
    $("#world").append(sign);
    d.node = door;
  }

  // ---------- the camera ----------
  const cam = { e: 40, x: 0, yaw: 0 };
  let steps = 0;
  let want = 40, here = "desk", trip = null, walked = false, sat = false;
  function place() {
    const h = innerHeight, u = Math.max(h / 900, innerWidth / 1500), tall = innerWidth < h * 0.8, squash = tall ? 0.74 : 1, depth = h * (tall ? 0.52 : 0.82);
    body.style.setProperty("--us", String(1 / squash));
    $("#view").style.perspective = `${depth}px`;
    const bob = calm() ? 0 : Math.sin(cam.e / 70) * 5, look = calm() ? 0 : 1;
    $("#world").style.transform = `translateZ(${depth}px) rotateX(${(-my * 2.2 * look).toFixed(2)}deg) rotateY(${(cam.yaw + mx * 3.5 * look).toFixed(2)}deg) scale3d(${u * squash}, ${u}, ${u}) translate3d(${-cam.x}px, ${bob.toFixed(1)}px, ${cam.e}px)`;
    const pace = Math.floor(cam.e / 270);
    if (pace !== steps && !calm()) window.sound?.step(trip ? 0.9 : 0.7); // a footstep every stride
    steps = pace;
    $("#you").style.bottom = `${Math.min(100, cam.e / 33)}%`;
  }

  // Which wall you face, how far along you stand: the stops on the way from one room to another.
  const doorOf = (room) => DOORS.find((d) => d.room === room);
  function route(from, to) {
    const quick = walked, legs = [];
    if (from === "interview") legs.push([{ e: 3300, x: 0, yaw: 0 }, to === "hall" ? 800 : 250]);
    else if (doorOf(from)) legs.push([{ e: doorOf(from).at - 200, x: 0, yaw: 0 }, to === "hall" ? 700 : 280]);
    if (to === "hall" && from === "desk") legs.push([{ e: 150, x: 0, yaw: 0 }, 1500]);
    if (to === "desk") legs.push([{ e: 40, x: 0, yaw: 0 }, 450]);
    if (to === "interview") legs.push([{ e: 4330, x: 0, yaw: 0 }, api.hurry ? 900 : quick ? 650 : 2300]);
    else if (doorOf(to)) {
      const d = doorOf(to), s = d.left ? -1 : 1;
      legs.push([{ e: d.at - 420, x: 0, yaw: 0 }, quick ? 300 : 1100], [{ e: d.at, x: 60 * s, yaw: 90 * s }, quick ? 380 : 900]);
    }
    return legs;
  }

  // Walk to a room, then `arrive` puts its page up. A click or key on the way skips straight there.
  // Timers decide when each stretch is over; drawing only follows, so a hidden window still arrives.
  function travel(to, arrive, { straight = false } = {}) {
    trip?.finish();
    const from = here, legs = straight || calm() ? [] : route(from, to);
    here = to;
    const timers = [];
    let done = false, leg = null;
    const finish = () => {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      removeEventListener("pointerdown", skip, true);
      removeEventListener("keydown", skip, true);
      const end = legs.at(-1)?.[0];
      if (end) Object.assign(cam, end);
      else if (to === "interview") Object.assign(cam, { e: 4330, x: 0, yaw: 0 });
      else if (doorOf(to)) { const s = doorOf(to).left ? -1 : 1; Object.assign(cam, { e: doorOf(to).at, x: 60 * s, yaw: 90 * s }); }
      else Object.assign(cam, { e: to === "desk" ? 40 : from === "desk" ? 150 : cam.yaw ? doorOf(from)?.at - 200 || 150 : Math.min(cam.e, 3300), x: 0, yaw: 0 });
      want = cam.e;
      trip = null;
      if (to !== "desk") walked = true;
      body.dataset.room = to;
      for (const d of DOORS) d.node.classList.toggle("open", d.room === to);
      arrive();
      sync();
      body.classList.remove("moving", "sitting");
      place();
    };
    const skip = (e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); e.stopPropagation(); finish(); };
    trip = { finish, step(now) { if (!leg) return; const t = Math.min(1, (now - leg.t0) / leg.ms), k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; for (const p in leg.to) cam[p] = leg.from[p] + (leg.to[p] - leg.from[p]) * k; place(); } };
    if (!legs.length) return finish();
    body.classList.add("moving");
    if (from === "desk") window.sound?.play("wall");
    else if (from !== "hall") window.sound?.play("shut");
    body.dataset.room = "hall";
    doorOf(to)?.node.classList.add("open");
    let at = from === "desk" ? 250 : 60; // the wall starts to part first
    for (const [stop, ms] of legs) {
      timers.push(setTimeout(() => { if (leg) Object.assign(cam, leg.to); leg = { from: { ...cam }, to: stop, t0: performance.now(), ms }; }, at));
      at += ms;
    }
    if (to !== "hall" && to !== "desk") timers.push(setTimeout(() => window.sound?.play("door"), Math.max(60, at - (legs.at(-1)[1] + 250)))); // it opens as you turn to it
    if (to === "interview" && !sat && !api.hurry) { // the first time, there's a moment to sit down
      sat = true;
      timers.push(setTimeout(() => { if (leg) Object.assign(cam, leg.to); leg = null; body.classList.add("sitting"); window.sound?.play("chair"); }, at));
      at += 1900;
    }
    timers.push(setTimeout(finish, at + 20), setTimeout(() => { addEventListener("pointerdown", skip, true); addEventListener("keydown", skip, true); }, 150));
  }

  // ---------- what's on the walls ----------
  // Read from what's showing, so a room can never be the wrong colour for its page.
  const seen = (id) => { const n = document.getElementById(id); return Boolean(n) && !n.hidden; };
  function look() {
    if (seen("page-setup")) return "desk";
    if (seen("page-hall")) return "hall";
    if (seen("page-bridge")) return "learn";
    if (seen("page-fit")) return "fit";
    if (seen("page-chat")) return "chat";
    if (seen("iv-story")) return "stories";
    if (seen("iv-question")) return seen("iv-feedback-view") ? "fix" : "talk";
    if (seen("iv-mic")) return "talk";
    if (seen("iv-room")) return "panel";
    if (seen("iv-summary")) return "card";
    return "setup";
  }
  const PLAN = { learn: "bridge", stories: "stories", chat: "chat", interview: "interview", desk: "setup" };
  function sync() {
    const now = look();
    if (body.dataset.look !== now) body.dataset.look = now;
    $("#out").textContent = here === "interview" ? "Leave the interview" : "Back to the hallway";
    for (const b of $$("#plan [data-go]")) { if (b.dataset.go === PLAN[here]) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
  }
  new MutationObserver(() => { if (!trip) sync(); }).observe($("#main"), { attributes: true, attributeFilter: ["hidden"], subtree: true });

  // ---------- walking by hand: scroll, arrow keys, drag ----------
  const open = (go) => document.querySelector(`#plan [data-go="${go}"]`)?.click();
  function push(by) {
    if (here !== "hall" || trip) return;
    want = Math.max(40, Math.min(3560, want + by));
    if (by > 0 && want >= 3560 && cam.e > 3250) open("interview");
  }
  addEventListener("wheel", (e) => { if (!$("#ai").open) push(e.deltaY * 1.3); }, { passive: true });
  addEventListener("keydown", (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.metaKey || e.ctrlKey || $("#ai").open) return;
    if (e.key === "ArrowUp") push(330);
    if (e.key === "ArrowDown") push(-330);
  });
  addEventListener("pointermove", (e) => { mx = (e.clientX / innerWidth) * 2 - 1; my = (e.clientY / innerHeight) * 2 - 1; });
  let drag = null, slid = 0;
  $("#view").addEventListener("pointerdown", (e) => { drag = e.clientY; slid = 0; });
  addEventListener("pointermove", (e) => { if (drag === null) return; const d = drag - e.clientY; slid += Math.abs(d); push(d * 3.2); drag = e.clientY; });
  for (const n of ["pointerup", "pointercancel"]) addEventListener(n, () => { drag = null; });
  $("#view").addEventListener("click", (e) => { const d = e.target.closest("[data-door]"); if (d && slid < 10 && here === "hall") open(d.dataset.door); });
  $("#plan-open").addEventListener("click", () => { const on = body.classList.toggle("map"); $("#plan-open").setAttribute("aria-expanded", String(on)); $("#plan-open").textContent = on ? "Close" : "Floor plan"; });
  $("#plan").addEventListener("click", () => { body.classList.remove("map"); $("#plan-open").setAttribute("aria-expanded", "false"); $("#plan-open").textContent = "Floor plan"; });
  addEventListener("resize", place);

  let last = 0;
  function frame(t) {
    if (!document.hidden) {
      if (trip) trip.step(performance.now());
      else if (here === "hall") { const v = (want - cam.e) * 0.09; if (Math.abs(v) > 0.05) cam.e += v; place(); }
      if (body.classList.contains("sitting") && t - last > 30) { last = t; draw($("#chair")); }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  place();

  const api = { travel, sync, finish: () => trip?.finish(), walking: () => Boolean(trip), here: () => here, hurry: false };
  window.rooms = api;
})();
