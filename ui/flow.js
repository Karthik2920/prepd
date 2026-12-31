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
  Object.assign(iv, { questions: [], role: "", i: 0, answers: [], feedback: [], followUps: [], delivery: [], times: [], tries: [], clips: [], panel: null, asks: [], asking: null, kept: [], live: true, finishing: null, view: "question", fixNote: "",
    pending: null, plan: "", retry: false, returnRoom: false, sessionId: newId(), date: Date.now(), finished: false }, over);
}

function kickerText(q) {
  if (q.surprise) return "One you haven't prepared for";
  if (iv.retry) return "Once more";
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

let starting = false;
async function quickStart() {
  if (starting) return; // a double click must not use up two interviews
  starting = true;
  try { await beginQuick(); } finally { starting = false; }
}
async function beginQuick() {
  const resume = $("#resume").value.trim(), jd = $("#jd").value.trim();
  if (!resume || !jd) return;
  if (!$("#provider").value) { $("#ai").open = true; return setStatus("#ai-status", "Pick an AI to practise with first.", true); }
  // Out of free interviews: say so now, not halfway through one.
  if ($("#provider").value === "prepd" && (await freshLeft()) === 0) { $("#ai").open = true; placeRing(); return setStatus("#ai-status", "You’ve used all your free interviews. Thank you for trying Prepd! You can still practise with your own AI.", true); }
  const short = when === "now";
  freshSession({ questions: [{ ...ABOUT_YOU }], plan: short ? "now" : "tonight", type: "mixed" });
  voice.ready(ABOUT_YOU.question);
  const session = iv.sessionId;
  // The rest is written while you answer the first one.
  iv.pendingError = "";
  iv.pending = call("generateQuestions", { resume, jd, type: "mixed", count: short ? 3 : 5, level: iv.level, provider: $("#provider").value })
    .then((out) => {
      if (iv.sessionId !== session) return;
      if (!out.input_ok) throw new Error(out.input_problem);
      iv.questions.push(...out.questions.slice(0, short ? 2 : 3));
      iv.role = out.role_title;
      voice.ready(iv.questions[1]?.question);
    })
    .catch((err) => { if (iv.sessionId === session) iv.pendingError = err.message; })
    .finally(() => {
      if (iv.sessionId !== session) return;
      iv.pending = null;
      saveSoon();
      if (!$("#iv-question").hidden && iv.i === 0) $("#iv-kicker").textContent = kickerText(iv.questions[0]);
    });
  const begin = () => ivShow("question", "forward", renderQuestion);
  rooms.hurry = short; // minutes to go: no time to sit down and look around
  if (short || voice.remembered("mic-ok")) go("interview", begin);
  else micCheck(begin);
}

// Only before your first practice: can Maya hear you?
function micCheck(then) {
  go("interview", () => ivShow("mic", "forward", () => {
    $("#iv-mic-note").textContent = "";
    $("#iv-mic-test").hidden = $("#iv-mic-skip").hidden = false;
    $("#iv-mic-go").hidden = true;
    $("#iv-mic-go").onclick = then;
    $("#iv-mic-skip").onclick = then;
    speakQuestion($("#iv-mic-title").textContent);
  }));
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
    else $("#iv-left").textContent = "Skip and finish";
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
    weak: fb.weak_quote || "", strong: fb.strong_quote || "",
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

// A sheet of paper with your own words on it. The words the fix is about are underlined.
function sheet(tag, words, weak = "") {
  const d = el("div", "sheet"), p = el("p"), n = words.split(/\s+/).length;
  d.dataset.size = n > 32 ? "small" : n > 14 ? "mid" : "big";
  if (weak) p.append(el("span", "weak-words", words)); else p.textContent = words;
  d.append(el("p", "tag", tag), p);
  return d;
}
const inShort = (text) => shorten(text.replace(/\s+/g, " ").trim(), 170);

function renderFix(fb) {
  const tries = iv.tries[iv.i] || [], first = tries[0], last = tries.at(-1), again = tries.length > 1;
  const up = again ? Math.round((last.average - first.average) * 10) / 10 : 0;
  const move = fb.fix || fb.gaps[0] || "Say it once more, a little shorter.";
  iv.fixNote = move;
  const parts = [];
  if (again) {
    const two = el("div", "sheets-two");
    two.append(sheet("Before", first.weak || inShort(first.answer)), sheet("Now", fb.strong_quote || inShort(last.answer)));
    const moved = changes(first, last);
    parts.push(el("h1", "fix-text", up > 0 ? "Hear the difference?" : up === 0 ? "About the same. Try one more thing." : "The first one was stronger."), two,
      el("p", `fix-tag${up > 0 ? " up" : ""}`, [`${first.average.toFixed(1)} → ${last.average.toFixed(1)}`, ...moved].join(" · ")), el("p", "fix-more", up > 0 ? `If you want one more: ${move}` : move));
  } else {
    parts.push(sheet("You said", fb.weak_quote || inShort(iv.answers[iv.i]), fb.weak_quote), el("h1", "fix-text", move));
    const d = combinedDelivery(iv.delivery[iv.i]);
    const why = [fb.fix_why, d?.fillerCount >= 4 ? `You also used ${d.fillerCount} filler words.` : ""].filter(Boolean).join(" ");
    if (why) parts.push(el("p", "fix-more", why));
  }
  for (const h of parts) if (h.tagName === "H1") h.tabIndex = -1;
  const row = el("div", "row");
  row.append(button(again ? "Try once more" : "Say it better", retryQuestion, again && up > 0 ? "quiet" : "next"));
  if (first?.url) row.append(button(again ? "Hear your first try" : "Hear yourself", () => playTry(first), "quiet"));
  if (again && last.url) row.append(button("Hear this one", () => playTry(last), "quiet"));
  const status = el("p", "status");
  status.id = "iv-fix-status";
  status.setAttribute("role", "status");
  const wait = el("div", "thinking");
  wait.id = "iv-fix-thinking";
  wait.hidden = true;
  wait.append(el("p", "thinking-title"), el("p", "thinking-step"));
  $("#iv-right").className = again && up > 0 ? "next" : "quiet"; // one big button at a time
  $("#iv-fix").replaceChildren(...parts, row, ...(goodStory(fb) ? [keepRow()] : []), status, wait);
}

async function retryQuestion() {
  if (!(await settled())) return;
  player?.pause();
  iv.delivery[iv.i] = []; // a fresh attempt is measured fresh
  iv.retry = true;
  $("#iv-feedback-view").hidden = true;
  $("#iv-answer-view").hidden = false;
  renderQuestion();
  $("#main").scrollTop = 0;
}

// Scores, notes and the stronger answer stay one click away.
function setBrief(on) {
  $("#iv-feedback-view").classList.toggle("brief", on);
  $("#iv-left").textContent = on ? "Scores and a stronger answer" : "Just the fix";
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

// The question that improved most between tries.
const bestMove = () => iv.tries.map((x) => x || []).filter((x) => x.length > 1).map((x) => ({ first: x[0], last: x.at(-1), up: x.at(-1).average - x[0].average })).filter((x) => x.up > 0).sort((a, b) => b.up - a.up)[0] || null;

function renderTake(sum) {
  const box = $("#iv-take");
  $("#iv-sum-grid").classList.add("brief");
  $("#iv-more").textContent = "See all scores";
  box.hidden = $("#iv-more").hidden = $("#iv-room-open").hidden = $("#iv-save-card").hidden = !sum.done.length;
  $("#iv-room-open").textContent = iv.panel ? "Hear them again" : "Hear what they’d say";
  if (!sum.done.length) return;
  const t = takeaways(sum);
  const block = (name, node) => { const d = el("div", "take-row"); d.append(el("p", "eyebrow", name), node); return d; };
  // Your own best words: the strongest thing you said, from the answer that scored highest.
  const top = [...sum.done].sort((a, b) => b.fb.average - a.fb.average)[0];
  const words = top.fb.strong_quote || t.opening || firstSentence(iv.answers[top.n]);
  const rows = [];
  if (words) rows.push(block("Say this", el("p", "words", shorten(words, 150))));
  if (t.remember) rows.push(block("Remember", el("p", "", t.remember)));
  rows.push(block("Your stories", storyBlock()), block("Ask them", asksBlock()));
  const moved = bestMove();
  if (moved?.first.url && moved.last.url) {
    const d = el("div", "take-proof");
    d.append(button("Hear your first try", () => playTry(moved.first), "link small-link"), button("Hear your best one", () => playTry(moved.last), "link small-link"));
    rows.push(d);
  }
  box.replaceChildren(...rows);
}

// The card as a picture, so it can go on your phone.
async function saveCard() {
  const c = document.createElement("canvas");
  c.width = 1000;
  const g = c.getContext("2d");
  const lines = [];
  const put = (text, font, height, gap = 0) => {
    g.font = font;
    let l = "";
    for (const w of text.split(/\s+/)) { if (l && g.measureText(`${l} ${w}`).width > 840) { lines.push([l, font, height, 0]); l = w; } else l = l ? `${l} ${w}` : w; }
    if (l) lines.push([l, font, height, gap]);
  };
  for (const row of $$("#iv-take .take-row")) {
    put(row.querySelector(".eyebrow").textContent, '700 30px "Avenir Next", sans-serif', 46);
    const words = row.querySelector(".words"), list = [...row.querySelectorAll("li, .story-card b")];
    if (words) put(words.textContent, '500 68px "Helvetica Neue", Helvetica, sans-serif', 76, 40);
    else if (list.length) list.forEach((x, i) => put(`${x.tagName === "LI" ? `${i + 1}. ` : ""}${x.textContent}`, '400 36px "Avenir Next", sans-serif', 50, i === list.length - 1 ? 36 : 8));
    else if (row.querySelector("p:not(.eyebrow):not(.dim)")) put(row.querySelector("p:not(.eyebrow)").textContent, '400 38px "Avenir Next", sans-serif', 52, 36);
    else lines.pop(); // nothing under this heading yet
  }
  c.height = Math.round(150 + lines.reduce((n, [, , h, gap]) => n + h + gap, 0));
  g.fillStyle = "#fbeedd"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#e84a1f"; g.fillRect(0, 0, c.width, 26);
  g.fillStyle = "#4b1424";
  let y = 80;
  for (const [text, font, h, gap] of lines) { g.font = font; g.fillText(text, 80, y + h * 0.78); y += h + gap; }
  const bin = atob(c.toDataURL("image/png").split(",")[1]);
  try {
    const out = await call("saveCard", { bytes: Uint8Array.from(bin, (x) => x.charCodeAt(0)) });
    setStatus("#iv-copy-status", out.saved ? `Saved: ${out.file}` : "");
  } catch (err) { setStatus("#iv-copy-status", err.message, true); }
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
    go("interview", () => ivShow("question", "forward", renderQuestion));
  };
}

// ---------- The Room ----------
const VOTE = { yes: "Yes", unsure: "Unsure", no: "No" };
const panel = { run: 0, wake: null, stop() { this.run++; voice.stop(); this.wake?.(); player?.pause(); } };

const exchanges = () => iv.questions.map((q, n) => ({ n: n + 1, question: q.question, answer: iv.feedback[n] ? [iv.answers[n], iv.followUps[n]?.answer].filter(Boolean).join("\n") : "" })).filter((x) => x.answer);

// `retried` is the number of a question that was just answered again.
function openRoom(retried = 0) {
  iv.returnRoom = false;
  iv.finished = true;
  saveSoon();
  const cached = !retried && iv.panel;
  ivShow("room", "forward", () => {
    $("#room-title").textContent = "You’ve left. They’re talking about you.";
    $("#room-seats").className = "";
    $("#room-seats").replaceChildren(...["ana", "maya", "dev"].map((w) => { const d = el("div", "seat"); d.append(people.figure(w)); return d; }));
    $("#room-talk").replaceChildren();
    $("#room-line").textContent = $("#room-who").textContent = "";
    $("#room-quote").hidden = $("#room-end").hidden = $("#room-next").hidden = $("#room-step").hidden = $("#room-all").hidden = true;
    $("#room-now").hidden = false;
    setStatus("#room-status", "");
    if (cached) setTimeout(() => { if (state.page === "interview" && !$("#iv-room").hidden && iv.panel === cached) playRoom(cached); }, 500); // unless you've left meanwhile
    else fetchRoom(retried);
  });
}

async function fetchRoom(retried) {
  const session = iv.sessionId;
  const stop = think("They’re closing the door", "", "#room-thinking", ["Going over your answers", "Comparing notes", "Disagreeing a little"]);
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
    next.className = "next";
    next.textContent = "Try again";
    next.onclick = () => { next.hidden = true; setStatus("#room-status", ""); fetchRoom(retried); };
  } finally {
    stop();
  }
}

// One line, in that person's own voice. Without voices, it stays up long enough to read.
function sayLine(line, who, seat) {
  return new Promise((done) => {
    let timer = 0, over = false;
    const end = () => { if (over) return; over = true; clearTimeout(timer); seat.classList.remove("speaking"); panel.wake = null; done(); };
    panel.wake = end;
    voice.say(line.text, who, () => seat.classList.add("speaking")).then((heard) => { if (!over) timer = setTimeout(end, heard ? 450 : 1300 + line.text.length * 58); });
  });
}

async function playRoom(p) {
  const run = ++panel.run, cast = people.cast(p.panelists.map((x) => x.role));
  let skip = false;
  const seats = p.panelists.map((x, i) => { const s = el("div", "seat"); s.append(people.figure(cast[i]), el("p", "vote", "")); s.title = x.cares; return s; });
  $("#room-seats").replaceChildren(...seats);
  $("#room-seats").className = "live";
  $("#room-talk").replaceChildren();
  $("#room-end").hidden = $("#room-all").hidden = true;
  $("#room-now").hidden = false;
  const named = (i) => `${people.PEOPLE[cast[i]].name}, ${p.panelists[i].role.toLowerCase()}`;
  const next = $("#room-next"), step = $("#room-step");
  next.hidden = step.hidden = false;
  next.className = "quiet";
  step.className = "next";
  step.textContent = "Next";
  step.onclick = () => { voice.stop(); panel.wake?.(); };
  next.textContent = "Skip to the vote";
  next.onclick = () => { skip = true; voice.stop(); panel.wake?.(); };
  for (const [n, line] of p.lines.entries()) {
    if (run !== panel.run) return;
    const li = el("li");
    li.append(el("b", "", named(line.speaker)), el("p", "", line.text));
    if (line.quote) li.append(el("q", "", line.quote));
    $("#room-talk").append(li);
    if (skip) continue;
    seats.forEach((s, i) => s.classList.toggle("on", i === line.speaker));
    $("#room-who").textContent = named(line.speaker);
    $("#room-line").textContent = line.text;
    $("#room-quote").textContent = line.quote || "";
    $("#room-quote").hidden = !line.quote;
    const after = p.lines[n + 1];
    if (after) voice.ready(after.text, cast[after.speaker]);
    await sayLine(line, cast[line.speaker], seats[line.speaker]);
  }
  if (run !== panel.run) return;
  $("#room-seats").className = "";
  p.panelists.forEach((x, i) => {
    seats[i].classList.remove("on");
    const v = seats[i].querySelector(".vote");
    v.className = `vote ${x.vote}`;
    v.style.animationDelay = `${i * 0.28}s`; // one stamp after another
    setTimeout(() => { if (run === panel.run) sound.play("stamp"); }, i * 280 + 60);
    v.textContent = p.before && p.before[i] !== x.vote ? `${VOTE[p.before[i]]} → ${VOTE[x.vote]}` : VOTE[x.vote];
  });
  const yes = p.panelists.filter((x) => x.vote === "yes").length;
  $("#room-title").textContent = yes === 3 ? "Three yeses." : `${yes} of 3 said yes. One answer decided it.`;
  const at = p.deciding_question - 1;
  $("#room-end").replaceChildren(el("p", "eyebrow", yes === 3 ? "Your strongest answer" : "The answer that decided it"), el("p", "take-big", iv.questions[at]?.question || ""), ...(p.fix && yes < 3 ? [el("p", "fix-more", p.fix)] : []));
  $("#room-end").hidden = $("#room-all").hidden = false;
  $("#room-now").hidden = step.hidden = true;
  next.className = "next";
  next.textContent = yes === 3 ? "Get your card" : "Go back in and fix it";
  $("#room-back").hidden = yes === 3;
  next.onclick = yes === 3 ? () => ivShow("summary", "back", renderSummary) : () => {
    iv.i = at;
    iv.retry = true;
    iv.returnRoom = true;
    iv.fixNote = p.fix;
    iv.delivery[at] = [];
    ivShow("question", "back", renderQuestion);
  };
}

// ---------- Bridge ----------
// Learn the job. A lamp for each thing they'll ask about: dark means learn it, a glow means your resume
// already proves it, and it only shines once you've said it out loud.
const SVGNS = "http://www.w3.org/2000/svg";
function lampPicture() {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 260 420");
  svg.setAttribute("preserveAspectRatio", "xMidYMax meet");
  svg.setAttribute("aria-hidden", "true");
  for (const [cls, d] of [["cone", "M64 214L-10 420H270L196 214Z"], ["cord", "M127-900h6V150h-6Z"], ["shade", "M106 146h48l44 68H62Z"], ["bulb", "M62 214a68 11 0 1 0 136 0a68 11 0 1 0 -136 0Z"]]) {
    const n = document.createElementNS(SVGNS, "path");
    n.setAttribute("class", cls);
    n.setAttribute("d", d);
    svg.append(n);
  }
  return svg;
}

const bridge = {
  data: null, busy: false, at: -1, now: null, preparing: new Map(),
  key: () => fitKey(),
  load(saved) { this.data = saved || null; this.at = -1; this.preparing.clear(); $("#bridge-view").replaceChildren(); $("#learn-say").hidden = true; },
  open(i) {
    go("bridge", () => {
      if (this.data?.map && this.data.key === this.key()) { if (i >= 0) this.begin(i); else this.map(); } else this.fetchMap();
    });
  },
  put(cls, ...nodes) {
    $("#learn-say").hidden = true;
    $("#bridge-view").className = `iv ${cls}`;
    $("#bridge-view").replaceChildren(...nodes);
    for (const h of $$("#bridge-view h1")) h.tabIndex = -1;
    $("#main").scrollTop = 0;
    focusHeading("#page-bridge");
  },
  // Ask the AI, with the wait on screen. A result that arrives after you switched job is ignored.
  async ask(name, input, title, steps) {
    if (this.busy) return null;
    this.busy = true;
    const key = this.key(), stop = think(title, "", "#bridge-thinking", steps);
    try {
      const out = await call(name, { ...input, provider: $("#provider").value });
      return key === this.key() ? out : null;
    } finally { stop(); this.busy = false; }
  },
  async fetchMap() {
    this.put("lesson");
    try {
      const map = await this.ask("bridgeMap", { resume: $("#resume").value, jd: $("#jd").value }, "Reading the job for you", ["Turning it into plain words", "Finding what matters most", "Looking for what you already know"]);
      if (!map) return;
      this.data = { key: this.key(), map, levels: map.skills.map((s) => s.level), lit: [], lessons: {} };
      saveSoon();
      this.map();
    } catch (err) {
      const row = el("div", "row");
      row.append(button("Try again", () => this.fetchMap(), "next"));
      this.put("lesson", el("h1", "", "The lights won’t come on."), el("p", "tip", err.message), row);
    }
  },
  has(i) { return this.data.levels[i] === "used"; },
  lit(i) { return this.data.lit.includes(i); },
  map() {
    const { map, lit } = this.data, all = map.skills.length;
    if (this.at < 0 || this.at >= all) this.at = Math.max(0, map.skills.findIndex((_, i) => !this.lit(i)));
    document.body.dataset.lit = String(Math.round((lit.length / all) * 5));
    const lamps = el("div");
    lamps.id = "lamps";
    lamps.append(...map.skills.map((s, i) => {
      const b = el("button", `bulb-btn${this.has(i) ? " has" : ""}${this.lit(i) ? " lit" : ""}`), name = el("span", "name");
      b.type = "button";
      b.setAttribute("aria-pressed", String(i === this.at));
      name.append(el("b", "", s.name), el("small", "", this.lit(i) ? "Ready" : this.has(i) ? "Say it" : "Learn it"));
      b.append(lampPicture(), name);
      b.addEventListener("click", () => { this.at = i; this.map(); $$(".bulb-btn")[i].focus({ preventScroll: true }); });
      return b;
    }));
    const i = this.at, s = map.skills[i], words = el("div", "lamp-words"), row = el("div", "row");
    const title = lit.length === all ? "Every light is on." : this.lit(i) ? `${lit.length} of ${all} ready. Pick another.` : this.has(i) ? `${s.name} is yours. Can you say it?` : `${s.name}: ${this.data.levels[i] === "idea" ? "you’re close." : "new to you."}`;
    words.append(el("h1", "", title), el("p", "", s.means), ...(s.builds_on ? [el("p", "", `${this.has(i) ? "Your proof" : "A head start"}: “${shorten(s.builds_on, 110)}”`)] : []));
    if (this.lit(i)) row.append(button(nextStop()[0], () => nextStop()[1](), "next"), button("Say it again", () => this.begin(i), "quiet"));
    else row.append(button(this.has(i) ? "Say it out loud" : "Learn it in two minutes", () => this.begin(i), "next"),
      button(this.has(i) ? "I’d rather learn it" : "I’ve used this already", () => { this.data.levels[i] = this.has(i) ? "idea" : "used"; saveSoon(); this.map(); }, "quiet"));
    const proof = button("Your proof", () => openFit(), "quiet");
    proof.dataset.go = "fit";
    row.append(proof);
    if (lit.length && !this.lit(i)) row.append(button(nextStop()[0], () => nextStop()[1](), "quiet"));
    this.put("lamps-view", lamps, words, row);
    if (!this.lit(i)) this.prepare(i).catch(() => {}); // written while you read, so there's less to wait for
  },
  prepare(i) {
    if (this.data.lessons[i]) return Promise.resolve(this.data.lessons[i]);
    if (!this.preparing.has(i)) {
      const key = this.key(), data = this.data;
      const job = call("bridgeLesson", { resume: $("#resume").value, jd: $("#jd").value, skill: data.map.skills[i].name, provider: $("#provider").value })
        .then((l) => { if (key === this.key() && data === this.data) { data.lessons[i] = l; saveSoon(); } return l; })
        .finally(() => this.preparing.delete(i));
      this.preparing.set(i, job);
    }
    return this.preparing.get(i);
  },
  async begin(i) {
    this.at = i;
    const data = this.data;
    const stop = data.lessons[i] ? () => {} : think(`Getting ${data.map.skills[i].name} ready`, "", "#bridge-thinking", ["Finding what you already know", "Keeping it short"]);
    try {
      const l = await this.prepare(i);
      if (data !== this.data || this.at !== i || state.page !== "bridge") return;
      if (this.has(i)) this.explain(i, l); else this.teach(i, l);
    } catch (err) {
      if (state.page !== "bridge") return;
      const row = el("div", "row");
      row.append(button("Try again", () => this.begin(i), "next"), button("Back to the lamps", () => this.map(), "quiet"));
      this.put("lesson", el("h1", "", "That lesson didn’t load."), el("p", "tip", err.message), row);
    } finally { stop(); }
  },
  // The idea, something to do with your hands, then say it.
  teach(i, l) {
    const tip = el("p", "tip", ""), title = el("h1", "", l.title), row = el("div", "row");
    tip.setAttribute("role", "status");
    const next = button("Now say it", () => this.explain(i, l), "next");
    next.hidden = true;
    const done = (heading, text) => { if (heading) title.textContent = heading; tip.textContent = text; next.hidden = false; };
    const act = (l.activity && this[`do_${l.activity.kind}`]) ? this[`do_${l.activity.kind}`](l.activity, tip, done, title) : this.do_pick(l.quiz, tip, done);
    row.append(next, button("Back to the lamps", () => this.map(), "quiet"));
    const idea = el("p", "tip", `${l.known} ${l.idea}`.trim());
    this.put("lesson", title, idea, act, tip, ...(l.example && l.activity?.kind !== "sort" && l.example.length < 160 ? [el("pre", "", l.example)] : []), row);
  },
  // Three drawers: open the right one, pull the right cards.
  do_sort(a, tip, done, title) {
    const cab = el("div", "cab"), drawers = el("div", "drawers"), sheets = el("div", "sheets"), right = a.drawers.find((d) => d.cards.some((c) => c.right)), want = right.cards.filter((c) => c.right).length;
    tip.textContent = `${a.goal.replace(/[.]$/, "")}. Which drawer? Open one.`;
    drawers.append(...a.drawers.map((d) => {
      const b = button(d.name, () => {
        sound.play("drawer");
        [...drawers.children].forEach((x) => x.classList.toggle("pulled", x === b));
        tip.textContent = d === right ? `Right drawer. Now pull out ${want === 1 ? "the one" : `the ${want}`} you need.` : "Not in here. Try another drawer.";
        sheets.replaceChildren(...d.cards.map((c, n) => {
          const card = button("", () => {
            if (!c.right) { card.classList.remove("no"); void card.offsetWidth; card.classList.add("no"); sound.play("wrong"); tip.textContent = `${c.text}: ${c.detail.toLowerCase()}. Leave that one in.`; return; }
            card.classList.add("got");
            sound.play("paper");
            const got = sheets.querySelectorAll(".got").length;
            if (got < want) { tip.textContent = "Yes. Keep going."; return; }
            for (const x of sheets.children) { x.disabled = true; if (!x.classList.contains("got")) x.classList.add("dim"); }
            done("That’s it.", a.took);
          }, "card-sheet");
          card.style.setProperty("--i", String(n));
          card.append(el("span", "", c.text), el("em", "", c.detail));
          card.disabled = d !== right;
          return card;
        }));
      }, "");
      return b;
    }));
    cab.append(drawers, sheets);
    return cab;
  },
  // A wordy message: click away what nobody needs.
  do_cut(a, tip, done) {
    const p = el("div", "trim"), extra = a.parts.filter((x) => !x.keep).length;
    tip.textContent = "Click the parts that add nothing.";
    for (const x of a.parts) {
      const b = button(x.text, () => {
        if (x.keep) { b.classList.add("keep"); tip.textContent = "Keep that. It’s the point."; return; }
        b.classList.add("gone");
        sound.play("snip");
        const left = extra - p.querySelectorAll(".gone").length;
        if (left) { tip.textContent = `Good. ${left} more to cut.`; return; }
        const count = (t) => t.split(/\s+/).length, all = a.parts.reduce((n, y) => n + count(y.text), 0), kept = a.parts.filter((y) => y.keep);
        for (const y of p.children) y.disabled = true;
        done(`${all} words became ${kept.reduce((n, y) => n + count(y.text), 0)}.`, a.took);
      }, "");
      p.append(b, document.createTextNode(" "));
    }
    return p;
  },
  // Join each thing to what it does.
  do_match(a, tip, done) {
    const box = el("div", "pairs"), order = [1, 2, 0];
    let pick = null, left = a.pairs.length;
    tip.textContent = "Click one on the left, then what it does.";
    const lefts = a.pairs.map((x, n) => { const b = button(x.left, () => { lefts.forEach((y) => y.classList.toggle("sel", y === b)); pick = n; }, ""); return b; });
    const rights = order.map((n) => {
      const b = button(a.pairs[n].right, () => {
        if (pick === null) { tip.textContent = "Click one on the left first."; return; }
        if (pick !== n) { b.classList.remove("no"); void b.offsetWidth; b.classList.add("no"); sound.play("wrong"); tip.textContent = "Not that one. Try again."; return; }
        sound.play("right");
        for (const y of [b, lefts[n]]) { y.classList.remove("sel"); y.classList.add("ok"); y.disabled = true; }
        b.textContent = `${a.pairs[n].left}: ${a.pairs[n].right}`;
        pick = null;
        if (--left) tip.textContent = "Yes."; else done("", a.took);
      }, "");
      return b;
    });
    lefts.forEach((b, n) => box.append(b, rights[n]));
    return box;
  },
  do_pick(quiz, tip, done) {
    const box = el("div", "pick");
    tip.textContent = quiz.question;
    box.append(...quiz.options.map((o, n) => {
      const b = button(o, () => {
        if (n !== quiz.answer) { b.classList.add("wrong"); sound.play("wrong"); tip.textContent = `Not quite. ${quiz.question}`; return; }
        b.classList.add("right");
        sound.play("right");
        for (const x of box.children) x.disabled = true;
        done("", quiz.why);
      }, "");
      return b;
    }));
    return box;
  },
  // Say it in your own words. The three ideas are your cues; the lamp shines when you've said them.
  explain(i, l) {
    this.now = { i, l, hint: 0, seen: false };
    this.put("lesson", el("h1", "", l.ask));
    $("#learn-say").hidden = false;
    $("#learn-cues").replaceChildren(...l.ideas.map((x) => { const li = el("li"); li.append(el("b", "", x.name), el("span", "", x.hint)); return li; }));
    $("#learn-text").value = "";
    $("#learn-helps").replaceChildren();
    $("#learn-hint").hidden = false;
    $("#learn-hint").textContent = "Give me a hint";
    $("#learn-check").textContent = "Check it";
    $("#learn-check").onclick = () => this.heard(true);
    setStatus("#learn-status", this.has(i) ? `Your proof: “${shorten(this.data.map.skills[i].builds_on, 110)}”` : "");
    this.say("ready");
  },
  say(mode) {
    const typing = mode === "type" || mode === "check";
    $("#learn-text").hidden = !typing;
    $("#learn-speak").hidden = mode === "live" || mode === "done";
    $("#learn-speak").className = mode === "ready" ? "next" : "quiet";
    $("#learn-speak").textContent = mode === "check" ? "Say it again" : mode === "type" ? "Speak instead" : "Speak";
    $("#learn-stop").hidden = mode !== "live";
    $("#learn-check").hidden = !typing && mode !== "done";
    $("#learn-type").hidden = mode !== "ready";
    if (mode === "type") $("#learn-text").focus();
  },
  hint() {
    const { l } = this.now, [name, text] = [["Start like this", l.starter], ["One good answer", `${l.model_answer} Now say it your way.`]][this.now.hint];
    const p = el("p");
    p.append(el("b", "", `${name}: `), document.createTextNode(text));
    $("#learn-helps").append(p);
    this.now.seen ||= this.now.hint === 1;
    this.now.hint++;
    $("#learn-hint").textContent = "Show me an answer";
    $("#learn-hint").hidden = this.now.hint > 1;
  },
  async heard(asked = false) {
    const now = this.now, answer = $("#learn-text").value.trim();
    if (state.page !== "bridge" || $("#learn-say").hidden || !now) return;
    if (!answer) { if (asked) setStatus("#learn-status", "Say anything, even if it’s wrong. You’ll fix it from there."); return; }
    try {
      const out = await this.ask("bridgeCheck", { question: now.l.ask, ideas: now.l.ideas, answer }, "Listening back", ["Looking for the three ideas"]);
      if (!out || now !== this.now) return;
      [...$("#learn-cues").children].forEach((li, n) => { li.className = out.covered[n] ? "got" : "miss"; li.lastChild.textContent = out.covered[n] ? "You said it" : now.l.ideas[n].nudge; });
      if (!out.passed) { setStatus("#learn-status", out.wrong || "Nearly. Add what’s still white, and say it again."); return this.say("check"); }
      this.say("done");
      $("#learn-hint").hidden = true;
      const go = $("#learn-check");
      if (now.seen) { // copying isn't remembering: one more go without the answer on screen
        setStatus("#learn-status", "Good. Once more without the answer showing, and the light comes on.");
        go.textContent = "Say it without help";
        go.onclick = () => this.explain(now.i, now.l);
        return;
      }
      if (!this.data.lit.includes(now.i)) this.data.lit.push(now.i);
      saveSoon();
      setStatus("#learn-status", out.say);
      go.textContent = "Turn the light on";
      go.onclick = () => { this.map(); sound.play("lamp"); };
    } catch (err) { setStatus("#learn-status", `${err.message} Your words are still here.`, true); this.say("check"); }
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
  toHall: { label: "Back to the hallway", go: () => go("hall") },
  // The Stories door: the shelf, wherever the interview was left.
  visit() { this.back = this.toHall; go("interview", () => ivShow("story", "forward", () => this.pick()), "stories"); },
  say(mode) { $("#tell-talk").dataset.say = mode; },
  toCard: { label: "Back to your card", go: () => ivShow("summary", "back", renderSummary) },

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
  screen({ title, soft = "", body = [], ask = "", left, actions = [] }) {
    this.run++;
    cancelRecording();
    player?.pause();
    $("#tell-title").textContent = title;
    $("#tell-kicker").textContent = soft;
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
    this.say(on ? "type" : "ready");
    if (on) $("#story-text").focus();
  },
  leave() { return { label: this.back.label, go: () => { cancelRecording(); this.run++; this.back.go(); } }; },

  // The shelf. Told stories are books; the ones your resume suggests are still blank.
  async pick() {
    this.mode = "pick";
    const saved = storyList().slice().sort(newest), shelf = el("div");
    shelf.id = "shelf";
    const COVERS = [["#ff5426", "#2b0b02"], ["#ffc42e", "#3a1400"], ["#f6b3c3", "#4b1424"], ["#fbeedd", "#1d4a38"], ["#7fa3ff", "#0f1c6b"]];
    const book = (title, open, i, cover) => {
      const b = button("", () => { sound.play("book"); open(); }, `book${cover ? "" : " blank"}`);
      b.append(el("b", "", shorten(title, 34)));
      b.title = title;
      b.style.setProperty("--h", `${[94, 82, 90, 76, 86][i % 5]}%`);
      if (cover) { b.style.setProperty("--b", cover[0]); b.style.setProperty("--f", cover[1]); }
      return b;
    };
    shelf.append(...saved.map((s, i) => book(s.title || "Untitled story", () => this.show(s), i, COVERS[i % COVERS.length])));
    this.screen({ title: saved.length ? "Your stories" : "Tell one, and it goes on the shelf.", soft: saved.length ? "Open one, or tell a new one. Just talk." : "Just talk. Messy is fine.", body: [shelf], left: this.leave(), actions: [button("Tell a new one", () => this.talk({ title: "A new story", line: "" }, true), "next")] });
    const run = this.run;
    await this.prefetch();
    if (run !== this.run) return;
    const fresh = (this.ideas || []).filter((i) => !storyList().some((s) => s.seed && s.seed === i.line));
    shelf.append(...(fresh.length ? fresh : GENERIC).map((idea, i) => { const b = book(idea.title, () => this.talk(idea, true), i + saved.length); if (idea.line) b.title = idea.line; return b; }));
  },
  // `listen` starts the microphone straight away: you came here to talk.
  talk(idea, listen = false) {
    this.mode = "tell";
    this.draft = { id: "", seed: idea.line, title: idea.title, parts: [], question: TELL_ASK };
    this.screen({ title: idea.title, soft: idea.line ? `From your resume: “${shorten(idea.line, 120)}”` : "", ask: TELL_ASK, left: { label: "Back to the shelf", go: () => this.pick() } });
    if (listen) startRecording("story");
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
      this.screen({ title: out.missing, soft: "One short answer.", body: out.steps.length ? [chain(out.steps)] : [], ask: "Just the missing part.", left: { label: "Keep it as it is", go: () => this.show(saveStoryAs(out, d)) } });
    } catch (err) {
      if (run !== this.run) return;
      $("#tell-talk").hidden = true;
      setStatus("#story-status", `${err.message} What you said is safe.`, true);
      $("#tell-actions").replaceChildren(button("Try again", () => { this.shape(done); }, "next"), button("Keep it as I said it", asSaid, "quiet"));
    } finally { stop(); }
  },
  show(st) {
    this.mode = "show";
    const box = el("div", "tell-card open-book");
    if (st.steps?.length) box.append(el("p", "eyebrow", "Remember it like this"), chain(st.steps));
    if (usesLine(st)) box.append(el("p", "fix-more", `${usesLine(st)}.`));
    const full = el("details", "more");
    full.open = !st.steps?.length;
    full.append(el("summary", "", "The full story"), el("p", "full", st.text));
    const tools = el("div", "ctas");
    tools.append(
      button("Tell it again", () => { this.mode = "tell"; this.draft = { id: st.id, seed: st.seed || "", title: st.title, parts: [], question: TELL_ASK }; this.screen({ title: st.title, soft: "One more time.", ask: TELL_ASK, left: { label: "Back", go: () => this.show(st) } }); }, "link small-link"),
      button("Fix the words", () => { this.mode = "edit"; this.draft = { id: st.id, seed: st.seed || "", title: st.title, parts: [], question: TELL_ASK }; this.screen({ title: st.title, ask: "Change anything that's wrong.", left: { label: "Back", go: () => this.show(st) } }); $("#story-text").value = st.text; this.typing(true); }, "link small-link"),
      button("Delete", () => { if (!confirm(`Delete “${st.title}”?`)) return; store.stories = storyList().filter((x) => x.id !== st.id); saveSoon(); this.pick(); }, "link small-link"));
    if (!isStory(st)) tools.replaceChildren(tools.lastChild); // an older draft: read it or delete it
    box.append(full, tools);
    this.screen({ title: st.title, body: [box], left: { label: "Back to the shelf", go: () => this.pick() },
      actions: [...(st.steps?.length ? [button("Practise it", () => this.practise(st), "next")] : []), ...(this.back === this.toHall ? [] : [button(this.back.label, () => { this.run++; this.back.go(); }, "quiet")])] });
  },
  practise(st) {
    this.mode = "practise";
    this.draft = { story: st };
    this.audio = null;
    this.screen({ title: st.title, soft: "Tell it from these words.", body: [chain(st.steps)], ask: "Use your own words each time.", left: { label: "Back", go: () => this.show(st) } });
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
    $("#tell-actions").replaceChildren(...(this.clip ? [button("Hear yourself", () => playTry({ url: this.clip }), "quiet")] : []), button("Tell it again", () => this.practise(st), "next"));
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
  box.append(button(mine.length ? (mine.length > 3 ? "All your stories" : "Tell another") : "Tell your first story", () => tell.open(tell.toCard), "link small-link"));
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
    d.append(el("b", "", `Your story fits: ${m.title}`), st?.steps?.length ? chain(st.steps) : el("p", "", shorten(st?.text || "", 140)));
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
  }, "quiet");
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
for (const b of $$("[data-when]")) b.addEventListener("click", () => {
  setWhen(b.dataset.when);
  saveSoon();
  state.back = false;
  if (when === "now") quickStart(); // straight to the question
  else go("hall");
});
$("#after-open").addEventListener("click", () => go("interview", openDebrief));
$("#iv-more").addEventListener("click", () => {
  const brief = $("#iv-sum-grid").classList.toggle("brief");
  $("#iv-more").textContent = brief ? "See all scores" : "Just the card";
  if (!brief) $$("#iv-summary [data-count]").forEach(countUp);
});
$("#iv-room-open").addEventListener("click", () => openRoom());
$("#room-back").addEventListener("click", () => ivShow("summary", "back", renderSummary));
$("#learn-speak").addEventListener("click", () => { $("#learn-text").value = ""; startRecording("learn"); });
$("#learn-stop").addEventListener("click", stopRecording);
$("#learn-type").addEventListener("click", () => bridge.say("type"));
$("#learn-hint").addEventListener("click", () => bridge.hint());
$("#learn-back").addEventListener("click", () => { cancelRecording(); bridge.now = null; bridge.map(); });
$("#story-speak").addEventListener("click", () => { $("#story-text").value = ""; startRecording("story"); });
$("#story-type").addEventListener("click", () => tell.typing(true));
$("#story-done").addEventListener("click", () => tell.heard());
$("#iv-save-story").addEventListener("click", () => keepAnswer($("#iv-save-story")));
$("#story-stop").addEventListener("click", stopRecording);
loadSaved().finally(async () => {
  update();
  await Promise.all([loadProviders(), voice.check()]);
  renderMute();
  // Been here before? The wall opens and you're in the hallway.
  if ($("#resume").value.trim() && $("#jd").value.trim() && state.page === "setup" && state.desk === "resume") { state.back = true; go("hall"); }
});
