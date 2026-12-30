// Prepd's fast path: press Start, talk, get one fix, try again, hear the difference.
// Then the card to take with you, The Room, and Bridge. Loaded after app.js and shares its helpers.
// As in app.js, everything the AI writes is shown with textContent, never as HTML.

function button(text, onClick, cls = "btn") {
  const b = el("button", cls, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}
// A name for a story told without one: its first few words, never ending on "the" or "a".
function storyName(text) {
  const words = firstSentence(text).split(/\s+/).slice(0, 7);
  while (words.length > 2 && /^(a|an|the|and|or|but|to|of|in|on|at|for|with|my|our|i|was|we|it|that)$/i.test(words.at(-1).replace(/[^a-z]/gi, ""))) words.pop();
  return shorten(words.join(" ").replace(/[.,;:!?]+$/, ""), 80);
}

// ---------- one clean session ----------
function freshSession(over = {}) {
  for (const t of iv.tries.flat()) if (t?.url) URL.revokeObjectURL(t.url); // recordings live only in memory
  Object.assign(iv, { questions: [], role: "", i: 0, answers: [], feedback: [], followUps: [], delivery: [], times: [], tries: [], clips: [], panel: null, asks: [], asking: null, kept: [], live: true, tellNext: false,
    pending: null, plan: "", retry: false, returnRoom: false, sessionId: newId(), date: Date.now(), finished: false }, over);
}

function kickerText(q) {
  if (q.surprise) return "One you haven't prepared for";
  if (iv.retry) return "Same question, once more";
  return iv.pending ? `Question ${iv.i + 1}` : `Question ${iv.i + 1} of ${iv.questions.filter((x) => !x.surprise).length}`;
}

// ---------- when is it? ----------
const WHEN = { now: "now", tonight: "tonight", week: "week" };
let when = "tonight";
function setWhen(value) {
  when = WHEN[value] || "tonight";
  ivSetOption("data-when", when);
  if (store) store.when = when;
}

// ---------- Start: the first question needs no AI, so you're talking within seconds ----------
const ABOUT_YOU = {
  question: "Tell me about yourself.", kind: "behavioral", testing: "Whether you can say who you are and why you fit, in about a minute.",
  jd_link: "", evidence: [], keywords: [],
  outline: [{ label: "Now", cue: "who you are today" }, { label: "Before", cue: "one thing you've done that fits this job" }, { label: "Next", cue: "why this role" }],
};

function quickStart() {
  const resume = $("#resume").value.trim(), jd = $("#jd").value.trim();
  if (!resume || !jd) return;
  if (!$("#provider").value) { $("#ai").open = true; return setStatus("#ai-status", "Pick an AI to practise with first.", true); }
  if (when === "week") return bridge.open();
  const short = when === "now";
  freshSession({ questions: [{ ...ABOUT_YOU }], plan: when, type: "mixed", tellNext: !short && myStories().length < 3 });
  const withStory = iv.tellNext;
  if (withStory) tell.prefetch();
  const session = iv.sessionId;
  // The rest is written while you answer the first one.
  iv.pending = call("generateQuestions", { resume, jd, type: "mixed", count: short ? 3 : 5, level: iv.level, provider: $("#provider").value })
    .then((out) => {
      if (iv.sessionId !== session) return;
      if (!out.input_ok) throw new Error(out.input_problem);
      iv.questions.push(...out.questions.slice(0, short ? 2 : withStory ? 3 : 4));
      iv.role = out.role_title;
    })
    .catch((err) => { if (iv.sessionId === session) iv.pendingError = err.message; })
    .finally(() => {
      if (iv.sessionId !== session) return;
      iv.pending = null;
      saveSoon();
      if (!$("#iv-question").hidden && iv.i === 0) { renderProgress(); $("#iv-kicker").textContent = kickerText(iv.questions[0]); }
    });
  iv.pendingError = "";
  go("interview", () => {
    for (const v of ["setup", "summary", "debrief", "room", "story"]) $(`#iv-${v}`).hidden = true;
    $("#iv-question").hidden = false;
    renderQuestion();
    focusHeading("#page-interview");
  });
}

const surpriseDue = () => iv.plan === "tonight" && !iv.questions.some((q) => q.surprise);

// Called on the last question so far. True means "carry on" (to a new question or the summary).
async function moreQuestions() {
  const session = iv.sessionId;
  const box = $("#iv-feedback-view").hidden ? "#iv-thinking" : "#iv-fix-thinking";
  const wait = async (title, steps, work) => {
    const stop = think(title, "", box, steps);
    $("#iv-right").disabled = $("#iv-left").disabled = true;
    try { await work(); } finally { stop(); $("#iv-right").disabled = $("#iv-left").disabled = false; }
  };
  if (iv.pending) await wait("Writing your next questions", ["Reading the job", "Matching it to your resume"], () => iv.pending);
  if (iv.sessionId !== session) return false;
  if (iv.pendingError) {
    const why = iv.pendingError;
    iv.pendingError = "";
    iv.plan = "";
    const onFix = !$("#iv-feedback-view").hidden;
    if (onFix) $("#iv-right").textContent = "Finish";
    else $("#iv-left").textContent = "Skip and finish ›";
    setStatus(onFix ? "#iv-fix-status" : "#iv-status", `Couldn't write more questions: ${why} You can still finish and see your card.`, true);
    return false;
  }
  if (iv.i === iv.questions.length - 1 && surpriseDue()) {
    await wait("One more, and it's a surprise", ["Finding an angle you haven't seen"], async () => {
      try {
        const q = await call("surprise", { resume: $("#resume").value, jd: $("#jd").value, asked: iv.questions.map((x) => x.question), provider: $("#provider").value });
        if (iv.sessionId === session) iv.questions.push(q);
      } catch { iv.plan = "done"; } // it's a bonus: without it, go on to the card
    });
  }
  return iv.sessionId === session;
}

// ---------- one fix, then try again ----------
// 16-bit mono WAV, so your own recording can be played back.
function wavUrl(clips) {
  const n = clips.reduce((a, c) => a + c.length, 0);
  if (!n) return "";
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const word = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF"); view.setUint32(4, 36 + n * 2, true); word(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, "data"); view.setUint32(40, n * 2, true);
  let at = 44;
  for (const c of clips) for (const v of c) { view.setInt16(at, Math.max(-1, Math.min(1, v)) * 32767, true); at += 2; }
  return URL.createObjectURL(new Blob([view], { type: "audio/wav" }));
}

function recordTry(fb) {
  const d = combinedDelivery(iv.delivery[iv.i]);
  (iv.tries[iv.i] ||= []).push({
    average: fb.average, answer: iv.answers[iv.i],
    spoken: Boolean(d), seconds: d ? Math.round(d.speakingSeconds) : 0, fillers: d ? d.fillerCount : 0,
    url: wavUrl(iv.clips[iv.i] || []),
  });
  iv.clips[iv.i] = [];
}

let player = null;
function playTry(t) {
  stopSpeaking();
  player?.pause();
  player = new Audio(t.url);
  player.play().catch(() => {});
}

// What really changed between two attempts, from measurements, never flattery.
function changes(first, last) {
  const out = [];
  if (first.spoken && last.spoken) {
    if (last.fillers < first.fillers) out.push(`${first.fillers} → ${last.fillers} filler words`);
    if (first.seconds - last.seconds >= 5) out.push(`${first.seconds}s → ${last.seconds}s, so tighter`);
  }
  return out;
}

function renderFix(fb) {
  const tries = iv.tries[iv.i] || [];
  const first = tries[0], last = tries.at(-1);
  const again = tries.length > 1;
  const up = again ? Math.round((last.average - first.average) * 10) / 10 : 0;
  const box = $("#iv-fix");
  const parts = [];
  if (again) {
    parts.push(el("p", `fix-tag${up > 0 ? " up" : ""}`, up > 0 ? "Better" : up === 0 ? "About the same" : "The first one was stronger"));
    parts.push(el("p", "fix-move", `${first.average.toFixed(1)} → ${last.average.toFixed(1)}`));
    const moved = changes(first, last);
    if (moved.length) parts.push(el("p", "fix-more", moved.join(" · ")));
    parts.push(el("p", "fix-more", `Next fix: ${fb.fix || fb.gaps[0] || ""}`));
  } else {
    parts.push(el("p", "fix-tag", "Fix one thing"), el("p", "fix-text", fb.fix || fb.gaps[0] || "Try it once more, a little shorter."));
    if (fb.strengths[0]) parts.push(el("p", "fix-more", `Keep: ${fb.strengths[0]}`));
    const d = combinedDelivery(iv.delivery[iv.i]);
    if (d?.fillerCount >= 4) parts.push(el("p", "fix-more", `You used ${d.fillerCount} filler words.`));
  }
  const row = el("div", "ctas");
  row.append(button(again ? "Once more" : "Try it again", retryQuestion));
  if (first?.url) row.append(button(again ? "Hear your first try" : "Hear yourself", () => playTry(first), "btn ghost"));
  if (again && last.url) row.append(button("Hear this one", () => playTry(last), "btn ghost"));
  const status = el("p", "status");
  status.id = "iv-fix-status";
  status.setAttribute("role", "status");
  const wait = el("div", "thinking");
  wait.id = "iv-fix-thinking";
  wait.hidden = true;
  const orb = el("div", "orb");
  orb.setAttribute("aria-hidden", "true");
  wait.append(orb, el("p", "thinking-title"), el("p", "thinking-step"));
  const keep = goodStory(fb) ? keepRow() : null;
  box.replaceChildren(...parts, row, ...(keep ? [keep] : []), status, wait);
}

function retryQuestion() {
  player?.pause();
  iv.delivery[iv.i] = []; // a fresh attempt is measured fresh
  iv.retry = true;
  transition(() => { $("#iv-feedback-view").hidden = true; $("#iv-answer-view").hidden = false; renderQuestion(); });
}

// Scores, notes and the stronger answer stay one click away.
function setBrief(on) {
  $("#iv-feedback-view").classList.toggle("brief", on);
  $("#iv-left").textContent = on ? "Scores and a stronger answer ›" : "‹ Just the fix";
  $("#iv-left").dataset.action = "details";
  $("#iv-left").disabled = false;
}

// ---------- the card to take with you ----------
const firstSentence = (s) => (String(s || "").trim().match(/^[^.!?]+[.!?]?/)?.[0] || "").trim();

function takeaways(sum) {
  const about = iv.questions.findIndex((q) => q.question === ABOUT_YOU.question);
  const best = [...sum.done].sort((a, b) => b.fb.average - a.fb.average);
  const weakest = best.at(-1)?.fb;
  return {
    opening: about >= 0 ? shorten(firstSentence(iv.answers[about]), 160) : "",
    remember: weakest ? weakest.fix || weakest.gaps[0] || "" : "",
  };
}

function renderTake(sum) {
  const box = $("#iv-take");
  $("#iv-sum-grid").classList.toggle("brief", sum.done.length > 0);
  $("#iv-more").textContent = "See all scores";
  $("#iv-more").hidden = $("#iv-room-open").hidden = !sum.done.length;
  if (!sum.done.length) return box.replaceChildren(el("p", "", "Answer one question to get your card."));
  const t = takeaways(sum);
  const block = (name, node) => { const d = el("div", "take-row"); d.append(el("p", "eyebrow", name), node); return d; };
  const rows = [];
  if (t.opening) rows.push(block("Open with", el("p", "take-big", `“${t.opening}”`)));
  rows.push(block("Your stories", storyBlock()));
  if (t.remember) rows.push(block("Remember", el("p", "take-big", t.remember)));
  rows.push(block("Ask them", asksBlock()));
  // Proof: the question that improved most between tries.
  const moved = iv.tries.map((x, n) => ({ n, x: x || [] })).filter(({ x }) => x.length > 1).map(({ n, x }) => ({ n, first: x[0], last: x.at(-1), up: x.at(-1).average - x[0].average })).sort((a, b) => b.up - a.up)[0];
  if (moved && moved.up > 0) {
    const d = el("div", "take-proof");
    d.append(el("p", "", `You got better: ${moved.first.average.toFixed(1)} → ${moved.last.average.toFixed(1)}`));
    if (moved.first.url && moved.last.url) d.append(button("First try", () => playTry(moved.first), "btn ghost sm"), button("Latest", () => playTry(moved.last), "btn ghost sm"));
    rows.push(d);
  }
  box.replaceChildren(...rows);
}

// ---------- chat: three quick ways in ----------
const QUICK = [
  ["Quiz me", "One question at a time", () => "Quiz me. Ask me one interview question for this job, then wait for my answer."],
  ["Fix my answer", "The weakest one", () => {
    const weak = iv.questions.map((q, n) => ({ q, n, fb: iv.feedback[n] })).filter((x) => x.fb).sort((a, b) => a.fb.average - b.fb.average)[0];
    return weak ? `Fix my answer to “${weak.q.question}”. I said: “${iv.answers[weak.n]}”`.slice(0, 2000) : "Help me fix an answer. Ask me for the question and what I said.";
  }],
  ["Calm me down", "I'm nervous", () => "I'm nervous about this interview. Calm me down, and remind me of one real strength from my resume."],
];

// ---------- fit: three to bring up, one to prepare ----------
function renderLead(f) {
  $("#fit-lead").replaceChildren(...(f.talking_points.length ? f.talking_points.slice(0, 3).map((t) => el("li", "", t.point)) : [el("li", "", "Nothing here could be backed by your resume yet.")]));
  const weight = (r) => (r.importance === "must_have" ? 0 : 2) + (r.status === "missing" ? 0 : 1);
  const weak = f.requirements.filter((r) => r.status !== "met").sort((a, b) => weight(a) - weight(b))[0];
  $("#fit-weak").textContent = weak ? weak.requirement : "No clear weak spot. Nice.";
  $("#fit-weak-go").hidden = !weak;
  $("#fit-weak-go").onclick = () => {
    freshSession({ type: "mixed", role: f.role || "", questions: [{ question: `This job asks for “${weak.requirement}”. What experience do you have with that?`, kind: "behavioral",
      testing: "Whether you're honest about a gap and can show how you'd close it.", jd_link: weak.requirement, evidence: weak.evidence, keywords: [],
      outline: [{ label: "Honest", cue: "what you have and haven't done" }, { label: "Closest", cue: "the nearest real thing you've done" }, { label: "Next", cue: "how you'd learn the rest" }] }] });
    saveSoon();
    go("interview", () => { for (const v of ["setup", "summary", "debrief", "room", "story"]) $(`#iv-${v}`).hidden = true; $("#iv-question").hidden = false; renderQuestion(); focusHeading("#page-interview"); });
  };
}

// ---------- The Room ----------
const VOTE = { yes: "Yes", unsure: "Unsure", no: "No" };
const room = { run: 0, wake: null, muted: false, stop() { this.run++; this.wake?.(); if ("speechSynthesis" in window) speechSynthesis.cancel(); player?.pause(); } };

const exchanges = () => iv.questions.map((q, n) => ({ n: n + 1, question: q.question, answer: iv.feedback[n] ? [iv.answers[n], iv.followUps[n]?.answer].filter(Boolean).join("\n") : "" })).filter((x) => x.answer);

// `retried` is the number of a question that was just answered again.
function openRoom(retried = 0) {
  iv.returnRoom = false;
  const cached = !retried && iv.panel;
  ivShow("room", "forward", () => {
    $("#room-title").replaceChildren(document.createTextNode("You've left the room."), el("br"), el("span", "soft", "They're still talking."));
    for (const id of ["#room-seats", "#room-talk"]) $(id).replaceChildren();
    $("#room-end").hidden = true;
    $("#room-next").hidden = true;
    setStatus("#room-status", "");
    if (cached) setTimeout(() => { if (state.page === "interview" && !$("#iv-room").hidden && iv.panel === cached) playRoom(cached); }, 700); // unless you've left meanwhile
    else fetchRoom(retried);
  });
}

async function fetchRoom(retried) {
  const session = iv.sessionId;
  const stop = think("They're closing the door", "", "#room-thinking", ["Going over your answers", "Comparing notes", "Disagreeing a little"]);
  try {
    const out = await call("panel", { jd: $("#jd").value, exchanges: exchanges(), retried, provider: $("#provider").value });
    if (iv.sessionId !== session) return;
    out.before = retried && iv.panel ? iv.panel.panelists.map((p) => p.vote) : null;
    iv.panel = out;
    saveSoon();
    stop();
    if (state.page === "interview" && !$("#iv-room").hidden) playRoom(out);
  } catch (err) {
    setStatus("#room-status", err.message, true);
    const next = $("#room-next");
    next.hidden = false;
    next.textContent = "Try again";
    next.onclick = () => { next.hidden = true; setStatus("#room-status", ""); fetchRoom(retried); };
  } finally {
    stop();
  }
}

// Say one line in that panelist's voice; resolve when it's finished (or skipped, or muted and read).
function sayLine(line) {
  return new Promise((done) => {
    let timer = 0;
    const end = () => { clearTimeout(timer); room.wake = null; done(); };
    room.wake = end;
    const read = 1100 + line.text.length * 55;
    const en = "speechSynthesis" in window ? speechSynthesis.getVoices().filter((v) => v.lang?.startsWith("en")) : [];
    if (room.muted || !en.length) { timer = setTimeout(end, read); return; }
    const picks = [...["Samantha", "Daniel", "Karen", "Moira"].map((n) => en.find((v) => v.name.startsWith(n))).filter(Boolean), ...en];
    const u = new SpeechSynthesisUtterance(line.text);
    u.voice = picks[line.speaker % picks.length];
    u.pitch = [1.1, 0.95, 0.8][line.speaker];
    u.onend = () => { clearTimeout(timer); timer = setTimeout(end, 300); };
    u.onerror = () => { clearTimeout(timer); timer = setTimeout(end, read); };
    timer = setTimeout(end, read * 2.5); // never hang if a voice gets stuck
    speechSynthesis.speak(u);
  });
}

async function playRoom(p) {
  const run = ++room.run;
  let skip = false;
  const seats = p.panelists.map((x) => { const s = el("div", "panel seat"); s.append(el("b", "", x.role), el("span", "", x.cares), el("p", "vote", "Deciding")); return s; });
  $("#room-seats").replaceChildren(...seats);
  $("#room-talk").replaceChildren();
  $("#room-end").hidden = true;
  const next = $("#room-next");
  next.hidden = false;
  next.textContent = "Skip to the vote";
  next.onclick = () => { skip = true; if ("speechSynthesis" in window) speechSynthesis.cancel(); room.wake?.(); };
  $("#room-seats").classList.add("live");
  for (const line of p.lines) {
    if (run !== room.run) return;
    const li = el("li");
    li.append(el("b", "", p.panelists[line.speaker].role), el("p", "", line.text));
    if (line.quote) li.append(el("q", "", line.quote));
    $("#room-talk").append(li);
    seats.forEach((s, i) => s.classList.toggle("on", i === line.speaker));
    if (skip) continue;
    li.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" });
    await sayLine(line);
  }
  if (run !== room.run) return;
  $("#room-seats").classList.remove("live");
  p.panelists.forEach((x, i) => {
    seats[i].classList.remove("on");
    const v = seats[i].querySelector(".vote");
    v.className = `vote ${x.vote}`;
    v.textContent = p.before && p.before[i] !== x.vote ? `${VOTE[p.before[i]]} → ${VOTE[x.vote]}` : VOTE[x.vote];
  });
  const yes = p.panelists.filter((x) => x.vote === "yes").length;
  window.motion?.settle($("#room-title"));
  $("#room-title").replaceChildren(document.createTextNode(yes === 3 ? "Three yeses." : `${yes} of 3 said yes.`), el("br"), el("span", "soft", yes === 3 ? "You showed them what you did." : "One answer decided it."));
  const at = p.deciding_question - 1;
  const box = $("#room-end");
  box.replaceChildren(el("p", "eyebrow", yes === 3 ? "Your strongest answer" : "The answer that decided it"), el("p", "take-big", iv.questions[at]?.question || ""), ...(p.fix && yes < 3 ? [el("p", "fix-more", p.fix)] : []));
  box.hidden = false;
  $("#main").scrollTo({ top: 0 });
  window.motion?.flare();
  next.textContent = yes === 3 ? "Done" : "Go back in and fix it";
  next.onclick = yes === 3 ? () => ivShow("summary", "back", renderSummary) : () => {
    iv.i = at;
    iv.retry = true;
    iv.returnRoom = true;
    iv.delivery[at] = [];
    ivShow("question", "back", renderQuestion);
  };
}

// ---------- Bridge ----------
const KNOW = [["never", "Never heard of it"], ["idea", "Know the idea"], ["used", "Have used it"]];
const bridge = {
  data: null, busy: false,
  key: () => fitKey(),
  load(saved) { this.data = saved || null; $("#bridge-view").replaceChildren(); },
  open() {
    go("bridge", () => {
      if (this.data?.map && this.data.key === this.key()) this.map();
      else this.fetchMap();
    });
  },
  // Head, body and foot, like every other page.
  view(kicker, title, soft, body, foot = []) {
    const head = el("div", "page-head");
    const h = el("h1", "", title);
    h.tabIndex = -1;
    if (soft) h.append(el("br"), el("span", "soft", soft));
    head.append(el("p", "kicker", kicker), h);
    const main = el("div", "page-body bridge-body");
    main.append(...body);
    const bar = el("div", "page-foot");
    const status = el("p", "status");
    status.id = "bridge-status";
    status.setAttribute("role", "status");
    const right = el("div", "ctas");
    right.append(...foot);
    bar.append(status, right);
    $("#bridge-view").replaceChildren(head, main, bar);
    $("#main").scrollTop = 0;
    focusHeading("#page-bridge");
    window.motion?.page("bridge");
  },
  // Ask the AI, with the overlay on. A result that arrives after you switched job is ignored.
  async ask(name, input, title, steps) {
    if (this.busy) return null;
    this.busy = true;
    const key = this.key();
    const stop = think(title, "", "#bridge-thinking", steps);
    try {
      const out = await call(name, { ...input, provider: $("#provider").value });
      return key === this.key() ? out : null;
    } finally { stop(); this.busy = false; }
  },
  async fetchMap() {
    this.view("Bridge", "New to this job?", "Start here.", []);
    try {
      const map = await this.ask("bridgeMap", { resume: $("#resume").value, jd: $("#jd").value }, "Reading the job for you", ["Turning it into plain words", "Finding what matters most", "Looking for what you already know"]);
      if (!map) return;
      this.data = { key: this.key(), map, levels: map.skills.map((s) => s.level), lit: [], lessons: {} };
      saveSoon();
      this.map();
    } catch (err) {
      this.view("Bridge", "That didn't work.", "", [el("p", "", err.message)], [button("Try again", () => this.fetchMap())]);
    }
  },
  lit(i) { return this.data.levels[i] === "used" || this.data.lit.includes(i); },
  map(note = "") {
    const { map, levels } = this.data;
    const done = map.skills.filter((_, i) => this.lit(i)).length;
    const grid = el("div", "skills");
    grid.append(...map.skills.map((s, i) => {
      const card = el("div", `panel skill${this.lit(i) ? " lit" : ""}`);
      card.append(el("b", "", s.name), el("p", "", s.means));
      if (s.builds_on && !this.lit(i)) card.append(el("small", "", `You have: ${shorten(s.builds_on, 70)}`));
      const pick = el("select", "know");
      pick.setAttribute("aria-label", `How well do you know ${s.name}?`);
      for (const [v, name] of KNOW) { const o = el("option", "", name); o.value = v; pick.append(o); }
      pick.value = levels[i];
      pick.addEventListener("change", () => { levels[i] = pick.value; saveSoon(); this.map(); });
      const row = el("div", "skill-row");
      row.append(pick);
      if (!this.lit(i)) row.append(button("Learn it", () => this.lesson(i), "btn sm"));
      card.append(row);
      return card;
    }));
    const left = map.skills.map((s, i) => ({ s, i })).filter(({ i }) => !this.lit(i));
    const blanks = left.filter(({ i }) => levels[i] === "never");
    const truth = !left.length ? "You can explain all of it. Go and practise." : blanks.length > map.skills.length / 2
      ? `This is a big jump. Start with ${blanks[0].s.name}, and look at closer roles too.` : `Learn ${left[0].s.name} first.`;
    const plain = el("div", "panel plain");
    plain.append(el("p", "eyebrow", "What you'd do"), el("p", "take-big", map.plain), el("p", "truth", truth));
    this.view("Bridge", `${done} of ${map.skills.length} ready.`, note || "A skill lights up when you can explain it.", [plain, grid],
      [button("Practise the interview", () => { setWhen("tonight"); quickStart(); }, left.length ? "btn ghost" : "btn"), ...(left.length ? [button(`Learn ${left[0].s.name}`, () => this.lesson(left[0].i))] : [])]);
  },
  async lesson(i) {
    const skill = this.data.map.skills[i];
    try {
      const l = this.data.lessons[i] || (await this.ask("bridgeLesson", { resume: $("#resume").value, jd: $("#jd").value, skill: skill.name }, `Preparing ${skill.name}`, ["Finding what you already know", "Keeping it short"]));
      if (!l) return;
      this.data.lessons[i] = l;
      saveSoon();
      this.teach(i, l);
    } catch (err) { setStatus("#bridge-status", err.message, true); }
  },
  recap(l) {
    const two = el("div", "two");
    const a = el("div", "panel"), b = el("div", "panel");
    a.append(el("p", "eyebrow", "You know this"), el("p", "take-big", l.known));
    b.append(el("p", "eyebrow", "This is new"), el("p", "take-big", l.idea));
    if (l.example) b.append(el("pre", "", l.example));
    two.append(a, b);
    return two;
  },
  teach(i, l) {
    const next = button("Now say it", () => this.explain(i, l));
    next.hidden = true;
    const quiz = el("div", "panel quiz");
    const why = el("p", "fix-more");
    why.setAttribute("role", "status");
    const row = el("div", "ctas");
    row.append(...l.quiz.options.map((o, n) => {
      const b = button(o, () => {
        const right = n === l.quiz.answer;
        b.classList.add(right ? "right" : "wrong");
        why.textContent = right ? l.quiz.why : "Not quite. Try another.";
        if (right) next.hidden = false;
      }, "btn ghost");
      return b;
    }));
    quiz.append(el("p", "take-big", l.quiz.question), row, why);
    this.view(this.data.map.skills[i].name, l.title, "", [this.recap(l), quiz], [button("‹ Back", () => this.map(), "link"), next]);
  },
  explain(i, l) {
    let hint = 0, seenAnswer = false, first = "";
    const cues = el("ul", "cues");
    cues.append(...l.ideas.map((x) => { const li = el("li"); li.append(el("b", "", x.name), el("span", "", x.hint)); return li; }));
    const area = el("textarea");
    area.maxLength = 4000;
    area.placeholder = "Use the three ideas. A messy first try is fine.";
    area.setAttribute("aria-label", "Your answer");
    const helps = el("div", "helps");
    const steps = [["Start like this", l.starter], ["One good answer", `${l.model_answer} Now say it your way.`]];
    const more = button("Give me a hint", () => {
      const p = el("p");
      p.append(el("b", "", `${steps[hint][0]}: `), document.createTextNode(steps[hint][1]));
      helps.append(p);
      seenAnswer = hint === 1;
      hint++;
      more.textContent = "Show me an answer";
      more.hidden = hint === steps.length;
    }, "link small-link");
    const recap = this.recap(l);
    recap.hidden = true;
    const again = button("Show the lesson again", () => { recap.hidden = !recap.hidden; again.textContent = recap.hidden ? "Show the lesson again" : "Hide the lesson"; }, "link small-link");
    const say = el("p", "fix-more");
    say.setAttribute("role", "status");
    const before = el("p", "dim small");
    const tools = el("div", "ctas");
    tools.append(more, again);
    const box = el("div", "panel explain");
    box.append(cues, area, tools, helps, say, before);
    const check = button("Check my answer", async () => {
      const answer = area.value.trim();
      if (!answer) { say.textContent = "Write anything, even if it's wrong. You'll fix it from there."; return; }
      check.disabled = true;
      try {
        const out = await this.ask("bridgeCheck", { question: l.ask, ideas: l.ideas, answer }, "Reading your answer", ["Looking for the three ideas"]);
        if (!out) return;
        [...cues.children].forEach((li, n) => { li.className = out.covered[n] ? "got" : "miss"; li.lastChild.textContent = out.covered[n] ? "You said it" : l.ideas[n].nudge; });
        say.textContent = out.wrong || (out.passed ? out.say : "Keep what you wrote, and add the yellow parts.");
        if (!out.passed) { first ||= answer; return; }
        if (first) before.textContent = `Your first try: “${first}”`;
        check.hidden = more.hidden = true;
        const right = check.parentElement;
        if (seenAnswer) { // copying isn't remembering: one more go without the answer on screen
          say.textContent = "Good. Now once more without the answer showing, and it lights up.";
          right.append(button("Try without it", () => this.explain(i, l)));
        } else {
          if (!this.data.lit.includes(i)) this.data.lit.push(i);
          saveSoon();
          right.append(button("Light it up", () => { this.map(`You can explain ${this.data.map.skills[i].name}.`); window.motion?.flare(); }));
        }
      } catch (err) { setStatus("#bridge-status", err.message, true); } finally { check.disabled = false; }
    });
    this.view(this.data.map.skills[i].name, l.ask, "", [box, recap], [button("‹ Back", () => this.teach(i, l), "link"), check]);
  },
};

// ---------- your stories: talk, don't type ----------
const isStory = (s) => !s.tags.includes("ask them") && !s.tags.includes("pitch"); // older saved drafts
const newest = (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0);
const myStories = () => storyList().filter(isStory).sort(newest);
const usesLine = (s) => (s.uses?.length ? `Use it for ${s.uses.join(", ")}` : "");
const chain = (steps) => { const p = el("p", "chain"); steps.forEach((s, n) => { if (n) p.append(el("i", "", "→")); p.append(el("span", "", s.words)); }); return p; };

function saveStoryAs(out, { id = "", seed = "", fallback = "" } = {}) {
  let st = storyList().find((x) => x.id === id);
  if (!st) { st = { id: newId(), createdAt: Date.now(), tags: [], seed }; store.stories.push(st); }
  const text = out?.text || fallback;
  Object.assign(st, { title: out?.title || storyName(text), text, steps: out?.steps || [], uses: out?.uses || [], updatedAt: Date.now() });
  saveSoon();
  return st;
}

const GENERIC = [{ title: "A problem you solved", line: "" }, { title: "Something that went wrong", line: "" }, { title: "A time you helped your team", line: "" }];
const TELL_ASK = "What was going on, what did you do, and how did it end?";

const tell = {
  back: null, ideas: null, key: "", loading: null, draft: null, mode: "", audio: null, clip: "", run: 0,
  toNextQuestion: { label: "Next question", go() {
    // Questions still being written, or that failed, are explained on the question page.
    if (iv.pending || iv.pendingError) ivShow("question", "forward", () => queueMicrotask(nextQuestion));
    else nextQuestion();
  } },
  toCard: { label: "Back to your card", go: () => ivShow("summary", "back", renderSummary) },
  toSetup: { label: "Done", go: () => ivShow("setup", "back", () => renderHistory()) },

  prefetch() {
    const key = fitKey();
    if (this.key === key && (this.ideas || this.loading)) return this.loading;
    this.key = key;
    this.ideas = null;
    const job = call("storyIdeas", { resume: $("#resume").value, jd: $("#jd").value, have: storyList().map((s) => s.seed).filter(Boolean), provider: $("#provider").value })
      .then((o) => { if (this.key === key) this.ideas = o.ideas; }).catch(() => {}) // no ideas: the general ones still work
      .finally(() => { if (this.loading === job) this.loading = null; });
    return (this.loading = job);
  },
  open(back, story) {
    this.back = back;
    ivShow("story", "forward", () => (story ? this.show(story) : this.pick()));
  },
  // Every step of telling a story is one screen: a heading, a body, and what you can do next.
  screen({ kicker = "Your stories", title, soft = "", body = [], ask = "", left, actions = [] }) {
    this.run++;
    cancelRecording();
    player?.pause();
    $("#tell-kicker").textContent = kicker;
    window.motion?.settle($("#tell-title"));
    $("#tell-title").replaceChildren(document.createTextNode(title), ...(soft ? [el("br"), el("span", "soft", soft)] : []));
    $("#tell-body").replaceChildren(...body);
    $("#tell-talk").hidden = !ask;
    $("#tell-ask").textContent = ask;
    $("#story-text").value = "";
    this.typing(false);
    setStatus("#story-status", "");
    $("#tell-left").textContent = left.label;
    $("#tell-left").onclick = left.go;
    $("#tell-actions").replaceChildren(...actions);
    if (!$("#iv-story").hidden) { $("#main").scrollTop = 0; focusHeading("#page-interview"); }
  },
  typing(on) {
    $("#tell-type").hidden = !on;
    $("#story-speak").hidden = $("#story-type").hidden = on;
    if (on) $("#story-text").focus();
  },
  leave() { return { label: this.back === this.toNextQuestion ? "Skip ›" : "‹ Back", go: () => { cancelRecording(); this.run++; this.back.go(); } }; },

  async pick() {
    this.mode = "pick";
    const wait = el("p", "dim", "Finding stories in your resume…");
    const saved = storyList().slice().sort(newest);
    const told = el("div", "told");
    if (saved.length) told.append(el("p", "eyebrow", "Already saved"), ...saved.map((s) => storyRow(s, () => this.show(s))));
    this.screen({ title: "Pick one and tell it.", soft: "Just talk. Messy is fine.", body: [wait, told], left: this.leave() });
    const run = this.run;
    await this.prefetch();
    if (run !== this.run) return;
    const fresh = (this.ideas || []).filter((i) => !storyList().some((s) => s.seed && s.seed === i.line));
    const cards = el("div", "starters three");
    cards.append(...(fresh.length ? fresh : GENERIC).map((i) => { const b = button("", () => this.talk(i), "starter"); b.append(el("b", "", i.title), ...(i.line ? [el("span", "", shorten(i.line, 90))] : [])); return b; }));
    wait.replaceWith(cards);
  },
  talk(idea) {
    this.mode = "tell";
    this.draft = { id: "", seed: idea.line, title: idea.title, parts: [], question: TELL_ASK };
    this.screen({ title: idea.title, soft: "About 30 seconds.", ask: TELL_ASK, left: { label: "‹ Pick another", go: () => this.pick() } });
  },
  // Words arrived, spoken or typed.
  async heard() {
    const said = $("#story-text").value.trim();
    if ($("#iv-story").hidden || state.page !== "interview") return;
    if (!said) { if (!$("#tell-type").hidden) setStatus("#story-status", "Say or write anything. A few words is enough.", true); return; }
    if (this.mode === "practise") return this.checked(said);
    if (this.mode === "edit") this.draft.parts = [{ question: TELL_ASK, said }];
    else this.draft.parts.push({ question: this.draft.question, said });
    this.shape(this.mode === "edit");
  },
  async shape(done) {
    const d = this.draft, run = this.run;
    $("#tell-actions").replaceChildren();
    setStatus("#story-status", "");
    const stop = think("Listening back", "", "#tell-thinking", ["Finding what happened", "Finding what you did", "Making it easy to remember"]);
    const asSaid = () => this.show(saveStoryAs(null, { ...d, fallback: d.parts.map((p) => p.said).join(" ") }));
    try {
      const out = await call("shapeStory", { seed: d.seed, parts: d.parts, done, provider: $("#provider").value });
      if (run !== this.run) return; // moved on meanwhile
      if (!out.missing) return this.show(saveStoryAs(out, d));
      d.question = out.missing;
      this.screen({ title: out.missing, soft: "One short answer.", body: out.steps.length ? [chain(out.steps)] : [], ask: "Just the missing part.", left: { label: "Keep it as it is ›", go: () => this.show(saveStoryAs(out, d)) } });
    } catch (err) {
      if (run !== this.run) return;
      $("#tell-talk").hidden = true;
      setStatus("#story-status", `${err.message} What you said is safe.`, true);
      $("#tell-actions").replaceChildren(button("Keep it as I said it", asSaid, "btn ghost"), button("Try again", () => { this.shape(done); }));
    } finally { stop(); }
  },
  show(st) {
    this.mode = "show";
    const box = el("div", "panel tell-card");
    if (st.steps?.length) box.append(el("p", "eyebrow", "Remember it like this"), chain(st.steps));
    if (usesLine(st)) box.append(el("p", "fix-more", `${usesLine(st)}.`));
    const full = el("details", "more");
    full.open = !st.steps?.length;
    full.append(el("summary", "", "The full story"), el("p", "full", st.text));
    const tools = el("div", "ctas");
    tools.append(
      button("Tell it again", () => { this.mode = "tell"; this.draft = { id: st.id, seed: st.seed || "", title: st.title, parts: [], question: TELL_ASK }; this.screen({ title: st.title, soft: "One more time.", ask: TELL_ASK, left: { label: "‹ Back", go: () => this.show(st) } }); }, "link small-link"),
      button("Fix the words", () => { this.mode = "edit"; this.draft = { id: st.id, seed: st.seed || "", title: st.title, parts: [], question: TELL_ASK }; this.screen({ title: st.title, ask: "Change anything that's wrong.", left: { label: "‹ Back", go: () => this.show(st) } }); $("#story-text").value = st.text; this.typing(true); }, "link small-link"),
      button("Delete", () => { if (!confirm(`Delete “${st.title}”?`)) return; store.stories = storyList().filter((x) => x.id !== st.id); saveSoon(); this.pick(); }, "link small-link"));
    if (!isStory(st)) tools.replaceChildren(tools.lastChild); // an older draft: read it or delete it
    box.append(full, tools);
    this.screen({ title: st.title, body: [box], left: { label: "‹ All stories", go: () => this.pick() },
      actions: [...(st.steps?.length ? [button("Practise it", () => this.practise(st), "btn ghost")] : []), button(this.back.label, () => { this.run++; this.back.go(); })] });
  },
  practise(st) {
    this.mode = "practise";
    this.draft = { story: st };
    this.audio = null;
    this.screen({ title: st.title, soft: "Tell it from these words.", body: [chain(st.steps)], ask: "Use your own words each time.", left: { label: "‹ Back", go: () => this.show(st) } });
  },
  async checked(said) {
    const st = this.draft.story, run = this.run;
    const { covered } = await call("stepsCovered", { steps: st.steps, said }).catch(() => ({ covered: [] }));
    if (run !== this.run) return;
    [...$("#tell-body").querySelectorAll(".chain span")].forEach((s, n) => s.classList.add(covered[n] ? "got" : "miss"));
    const missed = st.steps.filter((_, n) => !covered[n]).map((s) => s.words);
    $("#story-text").value = "";
    this.typing(false);
    setStatus("#story-status", missed.length ? `You got ${covered.length - missed.length} of ${covered.length}. Next time, add: ${missed.join(", ")}.` : "You covered all of it.");
    if (this.clip) URL.revokeObjectURL(this.clip);
    this.clip = this.audio ? wavUrl([this.audio]) : "";
    this.audio = null;
    $("#tell-actions").replaceChildren(...(this.clip ? [button("Hear yourself", () => playTry({ url: this.clip }), "btn ghost")] : []), button(this.back.label, () => { this.run++; this.back.go(); }));
  },
};

function storyRow(s, open) {
  const b = button("", open, "story-card");
  b.append(el("b", "", s.title || "Untitled story"), el("span", "", usesLine(s) || firstSentence(s.text)));
  return b;
}

// On the card: your best three, and a way to add one.
function storyBlock() {
  const box = el("div", "story-rows");
  const mine = myStories();
  box.append(...mine.slice(0, 3).map((s) => storyRow(s, () => tell.open(tell.toCard, s))));
  box.append(button(mine.length ? (mine.length > 3 ? "All your stories ›" : "Tell another ›") : "Tell your first story ›", () => tell.open(tell.toCard), "link small-link"));
  return box;
}

// A practice answer that already tells a real story can be kept with one tap.
function goodStory(fb) {
  const q = iv.questions[iv.i];
  return q.kind === "behavioral" && q.question !== ABOUT_YOU.question && fb.scores.specificity >= 3 && iv.answers[iv.i].split(/\s+/).length >= 25;
}
function keepRow() {
  const row = el("div", "keep");
  row.append(el("p", "", iv.kept[iv.i] ? "Keep this version of your story?" : "This is a good story."), button("Keep it", (e) => keepAnswer(e.currentTarget), "btn ghost sm"));
  return row;
}
async function keepAnswer(b) {
  const n = iv.i, session = iv.sessionId, label = b.textContent;
  const kept = iv.kept;
  const parts = [{ question: iv.questions[n].question, said: iv.answers[n] }];
  if (iv.followUps[n]?.answer) parts.push({ question: iv.followUps[n].question, said: iv.followUps[n].answer });
  b.disabled = true;
  b.textContent = "Keeping…";
  const out = await call("shapeStory", { seed: "", parts, done: true, provider: $("#provider").value }).catch(() => null); // no AI? keep the words as said
  const st = saveStoryAs(out, { id: kept[n], fallback: parts.map((p) => p.said).join(" ") });
  kept[n] = st.id;
  if (b.id) { // the button in the details view is reused for every answer
    b.disabled = false;
    b.textContent = label;
    if (iv.sessionId === session && iv.i === n) setStatus("#iv-fix-status", `Kept: ${st.title}`);
  } else b.parentElement.replaceChildren(el("p", "kept", `Kept: ${st.title}`));
}

// In the hints: a story of yours that fits this question.
async function showFittingStories(q) {
  const box = $("#iv-stories");
  box.hidden = true;
  if (!myStories().length || q.question === ABOUT_YOU.question) return;
  let matches = [];
  try { matches = await call("matchStories", { question: q.question, keywords: q.keywords || [], stories: myStories() }); } catch { return; }
  if (iv.questions[iv.i] !== q) return; // moved on meanwhile
  $("#iv-stories-list").replaceChildren(...matches.slice(0, 1).map((m) => {
    const st = storyList().find((x) => x.id === m.id);
    const d = el("div", "story-fit");
    d.append(el("b", "", m.title), st?.steps?.length ? chain(st.steps) : el("p", "", shorten(st?.text || "", 140)));
    return d;
  }));
  box.hidden = matches.length === 0;
}

// "Tell me about yourself" is the hardest to start, so its first lines are one tap away.
const pitch = { key: "", out: null };
function showStartHelp(q) {
  const box = $("#iv-start-help");
  box.hidden = q.question !== ABOUT_YOU.question;
  if (box.hidden) return;
  if (pitch.out && pitch.key === fitKey()) return renderPitch(box);
  const b = button("Help me start", async () => {
    b.disabled = true;
    b.textContent = "Writing…";
    const key = fitKey();
    try {
      pitch.out = await call("buildPitch", { resume: $("#resume").value, jd: $("#jd").value, provider: $("#provider").value });
      pitch.key = key;
      renderPitch(box);
    } catch (err) { b.disabled = false; b.textContent = "Help me start"; note.textContent = err.message; }
  }, "btn ghost sm");
  const note = el("p", "small");
  note.setAttribute("role", "status");
  box.replaceChildren(b, note);
}
function renderPitch(box) {
  const { pitch: words, unverified_numbers: odd } = pitch.out;
  const start = words.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ");
  const lead = el("p", "lead-line"), all = el("details", "more"), full = el("p", "full");
  lead.append(...withPlaceholders(start));
  full.append(...withPlaceholders(words));
  all.append(el("summary", "", "See all of it"), full);
  box.replaceChildren(el("p", "eyebrow", "Start with something like"), lead, all, ...(odd.length ? [el("p", "warn", `Check ${odd.join(", ")}: not in your resume.`)] : []));
}

// Questions to ask them: written while you read your card, then saved with it.
function asksBlock() {
  const box = el("div");
  const session = iv.sessionId;
  const draw = () => { const ol = el("ol"); for (const q of iv.asks) ol.append(el("li", "", q)); box.replaceChildren(ol); };
  const load = async () => {
    box.replaceChildren(el("p", "dim", "Writing two or three good ones…"));
    iv.asking ||= call("questionsToAsk", { jd: $("#jd").value, provider: $("#provider").value }).finally(() => { iv.asking = null; });
    try {
      const out = await iv.asking;
      if (iv.sessionId !== session) return;
      if (!out.questions.length) throw new Error("No good ones this time.");
      iv.asks = out.questions.slice(0, 3).map((q) => q.question);
      saveSoon();
      draw();
    } catch (err) { if (iv.sessionId === session) offer(err.message); }
  };
  const offer = (why) => box.replaceChildren(...(why ? [el("p", "dim", why)] : []), button(why ? "Try again" : "Write me three questions", load, "link small-link"));
  if (iv.asks.length) draw();
  else if (iv.live) load();
  else offer("");
  return box;
}

// ---------- wire up ----------
for (const b of $$("[data-when]")) b.addEventListener("click", () => { setWhen(b.dataset.when); saveSoon(); });
$("#ai").addEventListener("toggle", () => requestAnimationFrame(placeRing));
$("#after-open").addEventListener("click", () => go("interview", openDebrief));
$("#iv-more").addEventListener("click", () => {
  const brief = $("#iv-sum-grid").classList.toggle("brief");
  $("#iv-more").textContent = brief ? "See all scores" : "Just the card";
});
$("#iv-room-open").addEventListener("click", () => openRoom());
$("#room-back").addEventListener("click", () => ivShow("summary", "back", renderSummary));
$("#room-mute").addEventListener("click", () => {
  room.muted = !room.muted;
  $("#room-mute").textContent = room.muted ? "Turn voices on" : "Mute voices";
  $("#room-mute").setAttribute("aria-pressed", String(room.muted));
  if (room.muted && "speechSynthesis" in window) { speechSynthesis.cancel(); }
});
$("#story-speak").addEventListener("click", () => { $("#story-text").value = ""; startRecording("story"); });
$("#story-type").addEventListener("click", () => tell.typing(true));
$("#story-done").addEventListener("click", () => tell.heard());
$("#iv-stories-open").addEventListener("click", () => tell.open(tell.toSetup));
$("#iv-save-story").addEventListener("click", () => keepAnswer($("#iv-save-story")));
$("#story-stop").addEventListener("click", stopRecording);
loadSaved().finally(loadProviders);
