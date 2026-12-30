// The people you talk to: how they look (flat drawings) and how they sound (Kokoro, on this Mac).
// If the voices aren't here yet, are muted, or fail, the words are still on screen: never a robot voice.
(() => {
  const NS = "http://www.w3.org/2000/svg";
  const HAIR = {
    bob: ["M112 200q-8-128 88-128t88 128v66q-18 16-42 10V160H154v116q-24 6-42-10Z", "M132 178q0-82 68-82t68 82q-44-6-70-42q-18 34-66 42Z"],
    short: ["", "M130 176q-10-98 70-98t70 98q-8-36-26-46q-50 12-88-6q-18 14-26 52Z"],
    bun: ["M200 34a34 34 0 1 1-.1 0Z", "M130 182q-6-102 70-102t70 102q-10-46-70-52q-60 6-70 52Z"],
  };
  const PEOPLE = {
    maya: { name: "Maya", role: "hiring manager", skin: "#c98a62", hair: "#2a0a13", coat: "#1d4a38", style: "bob" },
    dev: { name: "Dev", role: "engineer", skin: "#8a5636", hair: "#160509", coat: "#e84a1f", style: "short", glasses: true },
    ana: { name: "Ana", role: "recruiter", skin: "#e8b48c", hair: "#7a2d12", coat: "#2440dc", style: "bun" },
  };
  const svg = (tag, attrs = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
  const path = (d, fill, more = {}) => svg("path", { d, fill, ...more });
  const line = (d, stroke, width) => path(d, "none", { stroke, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });

  function figure(who, desk = false) {
    const p = PEOPLE[who], [back, front] = HAIR[p.style];
    const dot = (cx) => svg("circle", { cx, cy: 206, r: 6.5 }), ring = (cx) => svg("circle", { cx, cy: 206, r: 21 });
    const head = svg("g", { class: "head" },
      path("M136 176q0-76 64-76t64 76v34q0 88-64 88t-64-88Z", p.skin), path(front, p.hair), line("M156 184q14-9 28-2M216 182q14-7 28 2", p.hair, 6),
      svg("g", { class: "eye", fill: "#22080f" }, dot(171), dot(229)),
      ...(p.glasses ? [svg("g", { fill: "none", stroke: "#22080f", "stroke-width": 5 }, ring(171), ring(229), path("M192 204h16", "none"))] : []),
      line("M201 212l-7 26h11", "#0004", 4), svg("g", { class: "shut" }, line("M180 260q20 13 40 0", "#7a1f2b", 6)),
      svg("ellipse", { class: "open", cx: 200, cy: 262, rx: 17, ry: 11, fill: "#5e1420" }));
    const out = svg("svg", { viewBox: desk ? "0 0 400 520" : "0 28 400 500", "aria-hidden": "true", class: "person" },
      svg("g", { class: "head" }, ...(back ? [path(back, p.hair)] : [])),
      path("M56 560C56 400 110 342 200 342S344 400 344 560Z", p.coat), path("M160 344L200 424L240 344Z", "#fff3d9"),
      path("M172 270h56v66q-28 34-56 0Z", p.skin), path("M172 292q28 24 56 0v14q-28 24-56 0Z", "#0002"), head);
    if (desk) {
      out.append(path("M-1400 446H1400V640H-1400Z", "#7a1d06"), path("M-1400 446H1400V460H-1400Z", "#a62c0b"), path("M118 474l120-10 26 40-140 14Z", "#fff3d9"),
        svg("g", { class: "hand" }, line("M232 480l-34-34", "#22080f", 7), svg("ellipse", { cx: 246, cy: 478, rx: 30, ry: 19, fill: p.skin }), path("M262 462q56-24 74-6l-4 34q-40 14-68 4Z", p.coat)));
    }
    return out;
  }
  // Which of the three plays each panelist the AI came up with: matched by job, and never the same person twice.
  function cast(roles) {
    const left = ["ana", "maya", "dev"], out = [];
    const want = (r) => (/recruit|talent|people|\bhr\b|human/i.test(r) ? "ana" : /manag|head|director|chief|founder|owner/i.test(r) ? "maya" : "dev");
    roles.forEach((r, i) => { const w = want(r); if (left.includes(w)) { out[i] = w; left.splice(left.indexOf(w), 1); } });
    roles.forEach((_, i) => { out[i] ||= left.shift() || "maya"; });
    return out;
  }

  // ---------- sound ----------
  const remembered = (k) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
  const remember = (k, on) => { try { if (on) localStorage.setItem(k, "1"); else localStorage.removeItem(k); } catch { /* private storage off: it just isn't remembered */ } };
  const made = new Map(); // "who|text" -> promise of a sound URL
  let muted = remembered("voices-off"), have = false, now = null, played = [];
  const watchers = [];
  const changed = () => watchers.forEach((f) => f());

  function wav({ audio, rate }) {
    const view = new DataView(new ArrayBuffer(44 + audio.length * 2));
    const word = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    word(0, "RIFF"); view.setUint32(4, 36 + audio.length * 2, true); word(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); word(36, "data"); view.setUint32(40, audio.length * 2, true);
    audio.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
    return URL.createObjectURL(new Blob([view], { type: "audio/wav" }));
  }
  function make(text, who) {
    const key = `${who}|${text}`;
    if (!made.has(key)) {
      const job = window.prepd.speak({ text, who }).then((r) => { if (!r.ok) throw new Error(r.error.message); return wav(r.data); });
      made.set(key, job);
      job.catch(() => made.delete(key));
      if (made.size > 60) { const [old, url] = made.entries().next().value; made.delete(old); url.then((u) => URL.revokeObjectURL(u)).catch(() => {}); }
    }
    return made.get(key);
  }
  const on = () => have && !muted;
  // Get a line ready before it's needed, so nobody waits for it.
  const ready = (text, who = "maya") => { if (on() && text) make(text, who).catch(() => {}); };

  function stop() { const n = now; now = null; if (n) { n.audio?.pause(); n.end(false); } }
  // Say it. Resolves true when the line was heard, false if it was stopped or couldn't be spoken.
  function say(text, who = "maya", onStart) {
    stop();
    if (!on() || !text) return Promise.resolve(false);
    return new Promise((resolve) => {
      const me = now = { audio: null, end: (v) => { if (now === me) now = null; resolve(v); } };
      make(text, who).then((url) => {
        if (now !== me) return;
        me.audio = new Audio(url);
        me.audio.onended = () => me.end(true);
        me.audio.onerror = () => me.end(false);
        return me.audio.play().then(() => { played.push({ who, text }); onStart?.(); });
      }).catch(() => me.end(false));
    });
  }
  async function check() {
    const r = await window.prepd.voicesReady().catch(() => null);
    have = Boolean(r?.ok && r.data.ready);
    changed();
  }
  async function download() {
    const r = await window.prepd.getVoices();
    if (!r.ok) throw new Error(r.error.message);
    have = true;
    muted = false;
    remember("voices-off", false);
    changed();
  }
  function mute(v) { muted = v; remember("voices-off", v); if (v) stop(); changed(); }

  window.people = { PEOPLE, figure, cast };
  window.voice = { say, stop, ready, check, download, mute, on, watch: (f) => watchers.push(f), remembered, remember, get have() { return have; }, get muted() { return muted; }, get played() { return played; } };
})();
