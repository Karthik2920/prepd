// The window's code. It reaches the engine only through window.prepd (see preload.cjs).
// All AI and web text is shown with textContent, never as HTML, so it can't inject markup or scripts.
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const state = { page: "setup", desk: "resume", fit: null, fitKey: "", fitRunning: false, busy: false, jobSource: null };
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches; // the Mac's "Reduce motion" setting

// Make an element with optional class and text.
function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// A link that opens in the user's browser (the main process sends new windows there).
function webLink(href, text) {
  const a = el("a", "", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

// Call the engine; throw a normal Error (with .code) if it failed.
async function call(name, input) {
  const r = await window.prepd[name](input);
  if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data;
}

function setStatus(id, content, isError = false) {
  const s = $(id);
  s.replaceChildren(...[].concat(content).map((c) => (typeof c === "string" ? document.createTextNode(c) : c)));
  s.classList.toggle("error", isError);
}

// Switch a segmented control: mark the chosen button and show its view.
function choose(groupAttr, value, views) {
  for (const b of $$(`[${groupAttr}]`)) b.setAttribute("aria-pressed", String(b.getAttribute(groupAttr) === value));
  for (const [key, id] of Object.entries(views)) $(id).hidden = key !== value;
  placeThumbs();
  play($(views[value]));
}

// ---------- motion helpers ----------
// Restart an element's entrance animation (see .play in styles.css).
function play(node) {
  if (!node) return;
  node.classList.remove("play");
  void node.offsetWidth; // force the browser to notice the class was removed
  node.classList.add("play");
}

// Move keyboard and screen-reader focus to the heading that's actually on screen.
function focusHeading(scope) {
  const h = $$(`${scope} h1`).find((x) => x.offsetParent);
  if (h) h.focus({ preventScroll: true });
}

// Slide each pill (.thumb) under the chosen item of its group.
function placeThumbs() {
  for (const thumb of $$(".thumb")) {
    const group = thumb.parentElement;
    if (!group.offsetParent) continue; // hidden: placed when it's shown
    const chosen = group.querySelector('[aria-pressed="true"], [aria-selected="true"], [aria-current="page"]');
    thumb.style.opacity = chosen ? "1" : "0";
    if (!chosen) continue;
    thumb.style.width = `${chosen.offsetWidth}px`;
    thumb.style.transform = `translateX(${chosen.offsetLeft}px)`;
    if (!thumb.classList.contains("ready")) requestAnimationFrame(() => thumb.classList.add("ready")); // no slide on first placement
  }
}

// Count a number up from 0, easing out. With "Reduce motion" on, it just shows the number.
function countUp(node) {
  const to = Number(node.dataset.count);
  const suffix = node.dataset.suffix || "";
  const places = Number(node.dataset.decimals || 0);
  const show = (v) => `${v.toFixed(places)}${suffix}`;
  if (calm() || !to) return void (node.textContent = show(to));
  const start = performance.now();
  const ms = 1200;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / ms);
    const v = to * (1 - Math.pow(1 - t, 3));
    node.textContent = show(places ? v : Math.round(v));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- pages ----------
// Swap what's on the walls. Moving from room to room is hall.js's job.
function transition(change) { change(); return Promise.resolve(); }

// Which room each page is in. The stories shelf shares the interview's page, so its door says which.
const ROOM = { setup: "desk", hall: "hall", bridge: "learn", fit: "learn", chat: "chat", interview: "interview" };

function go(page, after, room = ROOM[page]) {
  cancelRecording();
  stopSpeaking();
  panel.stop(); // nothing keeps running in a room you've left
  const swap = () => {
    state.page = page;
    for (const p of $$(".page")) p.hidden = p.id !== `page-${page}`;
    $("#main").scrollTop = 0;
    if (page === "setup") update();
    if (page === "hall") renderHall();
    if (after) after();
    placeThumbs();
    focusHeading(`#page-${page}`); // screen readers announce the new page
  };
  if (room === rooms.here()) { rooms.finish(); swap(); } else rooms.travel(room, swap);
}

const GLYPH = { prepd: "P", claude: "C", codex: "G", ollama: "L", mock: "P", gemini: "G" };

async function loadProviders() {
  try {
    providerList = await call("detectProviders");
  } catch {
    providerList = [];
  }
  const ready = providerList.filter((p) => p.installed && p.signedIn);
  $("#provider").replaceChildren(...ready.map((p) => {
    const opt = el("option", "", p.label);
    opt.value = p.id;
    return opt;
  }));
  // The AI saved last time, if it's still signed in; otherwise prefer a real AI over practice mode.
  const saved = ready.find((p) => p.id === store?.provider);
  const real = ready.find((p) => p.id !== "mock");
  if (saved || real) $("#provider").value = (saved || real).id;
  renderAiCards();
  if (!real) showLocal(); // nothing set up yet: the free one is the easiest place to start
  providerChanged();
}

// The free AI, one button at a time: get Ollama, open it, download the AI. It notices each step by itself.
const local = { watching: 0, busy: false, step: "" };
function showLocal() {
  $("#local").hidden = false;
  clearInterval(local.watching);
  local.watching = setInterval(() => { if ($("#ai").open && !local.busy) checkLocal(); }, 2000);
  return checkLocal();
}
function hideLocal() { clearInterval(local.watching); $("#local").hidden = true; }
async function checkLocal() {
  const s = await call("localStatus").catch(() => null);
  if (!s || local.busy || $("#local").hidden) return;
  if (s.ready) {
    hideLocal();
    await loadProviders();
    pickProvider("ollama");
    return setStatus("#ai-status", "Ready. Your words stay on this Mac.");
  }
  const step = s.running ? "download" : s.app ? "open" : "get";
  if (step === local.step) return;
  local.step = step;
  const at = ["get", "open", "download"].indexOf(step);
  [...$("#local-steps").children].forEach((li, i) => { li.classList.toggle("done", i < at); li.classList.toggle("now", i === at); });
  $("#local-steps").lastElementChild.textContent = `Download the AI (${s.size}, once)`;
  $("#local-go").textContent = { get: "Get Ollama", open: "Open Ollama", download: "Download the AI" }[step];
  $("#local-note").textContent = { get: "Opens ollama.com. Drag it to Applications, then come back here.", open: "", download: "" }[step];
}
async function localGo() {
  if (local.busy) return;
  if (local.step === "get") return window.open("https://ollama.com/download");
  if (local.step === "open") { $("#local-note").textContent = "Opening…"; return call("openLocal").catch((err) => { $("#local-note").textContent = err.message; }); }
  local.busy = true;
  $("#local-go").disabled = true;
  $("#local-bar").hidden = false;
  $("#local-go").textContent = "Downloading";
  $("#local-note").textContent = "Starting…";
  try {
    await call("getLocal");
  } catch (err) {
    $("#local-note").textContent = err.message;
    $("#local-go").textContent = "Try again";
  } finally {
    local.busy = false;
    $("#local-go").disabled = false;
    $("#local-bar").hidden = true;
  }
  checkLocal();
}
window.prepd.onLocal(({ share }) => {
  const n = Math.min(99, Math.floor(share * 100));
  $("#local-bar i").style.width = `${n}%`;
  $("#local-bar").setAttribute("aria-valuenow", n);
  $("#local-note").textContent = `${n}%. You can close this and look around.`;
});

function renderAiCards() {
  const own = providerList.find((p) => p.id === "prepd" && !p.hidden);
  const mine = Boolean(own?.signedIn);
  $("#invite").hidden = !own || mine;
  $("#invite-note").hidden = !own;
  $("#invite-drop").hidden = !mine;
  // Prepd's own AI is a card once there's a code; until then it's the box to type one in.
  const real = providerList.filter((p) => p.id !== "mock" && (p.id !== "prepd" || mine));
  // Gemini is planned: show it so people know it's coming, but it can't be picked yet.
  const cards = providerList.some((p) => p.id === "claude") ? [...real, { id: "gemini", label: "Gemini", soon: true }] : real;
  const row = $("#ai-row");
  row.querySelectorAll(".ai-opt, .ai-mock").forEach((n) => n.remove());
  for (const p of cards) {
    const ok = p.installed && p.signedIn;
    const b = el("button", `ai-opt${ok ? "" : " off"}`);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.ai = p.id;
    // Not ready: still clickable, so it can explain how to set it up.
    if (!ok) b.setAttribute("aria-disabled", "true");
    if (p.soon) b.disabled = true;
    const text = el("span", "ai-text");
    const note = p.soon ? "Coming soon"
      : p.id === "prepd" ? leftText(p.left)
      : p.id === "ollama" ? (ok ? "Runs on this Mac" : "Runs on this Mac · set up")
      : ok ? `Your ${p.label} plan` : p.installed ? "Sign in · how" : "Set up · how";
    text.append(el("b", "", p.label), el("small", "", note));
    b.append(el("span", "logo", GLYPH[p.id] || p.label[0]), text, el("span", "radio"));
    b.addEventListener("click", () => {
      if (ok) { setStatus("#ai-status", ""); pickProvider(p.id); return; }
      if (p.id === "ollama") { setStatus("#ai-status", ""); return showLocal(); }
      setStatus("#ai-status", `${p.label}: ${p.setup}`);
    });
    row.append(b);
  }
  // Practise without any AI (made-up but realistic answers): useful to try the app first.
  if (providerList.some((p) => p.id === "mock")) {
    const m = el("button", "link small-link ai-mock", "Or try it without an AI");
    m.type = "button";
    m.addEventListener("click", () => pickProvider("mock"));
    row.append(m);
  }
}

const leftText = (n) => (Number.isInteger(n) ? `${n} interview${n === 1 ? "" : "s"} left` : "Your invite");

// Type an invite code: once it's checked, Prepd's own AI is ready and chosen.
async function useInvite() {
  const go = $("#invite-go");
  if (go.disabled) return;
  go.disabled = true;
  setStatus("#ai-status", "Checking your code…");
  try {
    const s = await call("useInvite", { code: $("#invite-code").value });
    $("#invite-code").value = "";
    await loadProviders();
    pickProvider("prepd");
    setStatus("#ai-status", `You’re in${s.name ? `, ${s.name}` : ""}. ${leftText(s.left)}.`);
    $("#ai-close").focus();
  } catch (err) {
    setStatus("#ai-status", err.message, true);
  } finally {
    go.disabled = false;
  }
}
async function dropInvite() {
  await call("dropInvite").catch(() => {});
  await loadProviders();
  setStatus("#ai-status", "Your code is removed from this Mac.");
}
// How many interviews are left changes as you practise.
async function freshLeft() {
  const own = providerList.find((p) => p.id === "prepd");
  if (!own?.signedIn) return null;
  own.left = (await call("inviteStatus").catch(() => own)).left;
  renderAiCards();
  $$(".ai-opt").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.ai === $("#provider").value)));
  placeRing();
  return own.left;
}

function pickProvider(id) {
  if (![...$("#provider").options].some((o) => o.value === id)) return;
  $("#provider").value = id;
  providerChanged();
}

// Keep the cards, the pill and everything that depends on the AI in step with the select.
function providerChanged() {
  const id = $("#provider").value;
  const label = $("#provider").selectedOptions[0]?.textContent || "No AI";
  $("#model-name").textContent = id === "mock" ? "Practice mode" : id ? label : "Pick an AI";
  $("#model-dot").classList.toggle("ready", Boolean(id));
  $("#ai-now").textContent = $("#model-name").textContent;
  if (!id || (id === "mock" && !store?.provider && !state.askedAi)) { state.askedAi = true; $("#ai").open = true; } // nothing real picked yet: show the choices once
  $$(".ai-opt").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.ai === id)));
  $$(".ai-mock").forEach((b) => b.classList.toggle("on", id === "mock"));
  placeRing();
  update();
  chatInputChanged();
}

// The selection ring sits over the chosen card (motion.js makes it glide).
function placeRing() {
  const ring = $("#sel-ring");
  const btn = $(".ai-opt[aria-checked=true]");
  if (!ring || !btn || !btn.offsetParent) { if (ring) ring.style.opacity = "0"; return; }
  const box = { x: btn.offsetLeft, y: btn.offsetTop, width: btn.offsetWidth, height: btn.offsetHeight };
  if (window.motion) window.motion.ring(ring, box);
  else Object.assign(ring.style, { opacity: "1", transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.width}px`, height: `${box.height}px` });
}

// "Get ready for Northwind Labs." when the job says who it's for.
function companyOf(jd) {
  // Look line by line, so a name never runs on into the next line ("Northwind Labs" + "About the role").
  const NAME = String.raw`([A-Z][\w&.'-]*(?:[ \t]+[A-Z][\w&.'-]*){0,3})`;
  for (const line of jd.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4)) {
    const m = line.match(new RegExp(String.raw`\bat[ \t]+` + NAME)) || line.match(new RegExp("^" + NAME + String.raw`[ \t]+(?:is hiring|careers)`, "i"));
    if (m) return m[1].replace(/[.,]$/, "");
  }
  return "";
}

function updateHeadline() {
  const company = companyOf($("#jd").value);
  const jd = $("#jd").value.trim();
  $("#job-title").replaceChildren(...(company ? [document.createTextNode("You’re meeting"), el("br"), document.createTextNode(`${company}.`)] : [document.createTextNode("Who are you"), el("br"), document.createTextNode("meeting?")]));
  $("#when-title").textContent = company ? `${company}. When is it?` : "When is it?";
  $("#jd").dataset.size = jd.length > 90 ? "long" : "short";
  $("#job-title").closest(".q").classList.toggle("filled", jd.length > 90 || Boolean(store?.jobs.length));
}

// ---------- page 1: resume ----------
const resumeViews = { upload: "#resume-upload", paste: "#resume-paste" };

async function readFile(file) {
  if (!file) return;
  setStatus("#resume-status", `Reading ${file.name}…`);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const out = await call("readResumeFile", { name: file.name, bytes });
    $("#resume").value = out.text;
    const kind = { pdf: "PDF", docx: "Word", doc: "Word 97-2003", txt: "Text", rtf: "RTF" }[out.format] || "File";
    const pages = out.pages ? ` · ${out.pages} ${out.pages === 1 ? "page" : "pages"}` : "";
    $("#file-name").textContent = file.name;
    $("#file-detail").textContent = `${kind}${pages} · ${out.characters.toLocaleString("en-US")} characters read${out.truncated ? " (trimmed to the limit)" : ""}`;
    $("#drop").hidden = true;
    $("#file-card").hidden = false;
    play($("#file-card"));
    setStatus("#resume-status", /pdf/.test(out.format || "") ? "Has columns or tables? Check the text: PDFs can mix up the order." : "");
  } catch (err) {
    setStatus("#resume-status", err.message, true);
  } finally {
    $("#file").value = ""; // allow picking the same file again
    update();
  }
}

// Three of your own lines that will carry the interview: the ones with a result in them first.
// Plain code, no AI, so it's instant and always word for word.
function standOut(text) {
  const lines = text.split("\n").map((l) => l.replace(/^\s*[-•*▪◦●■·]+\s*/, "").trim()).filter((l) => l.length > 28 && l.length < 260 && /^[A-Z0-9“"]/.test(l) && !/@|https?:|linkedin|github\.com/i.test(l) && l.split(" ").length > 5);
  const weight = (l) => (/\d+\s?%|[$£€]\s?\d|\b\d[\d,]*\+?\s+(users|people|students|customers|teams?|hours|orders)/i.test(l) ? 3 : /\d/.test(l) ? 1 : 0) + (/^(built|led|made|created|designed|launched|cut|reduced|increased|fixed|wrote|ran|taught|managed|improved|started|won|grew)\b/i.test(l) ? 2 : 0);
  return lines.map((l, i) => ({ l, i, w: weight(l) })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w || a.i - b.i).slice(0, 3).sort((a, b) => a.i - b.i).map((x) => shorten(x.l, 92));
}
function renderFound() {
  const got = !$("#file-card").hidden && Boolean($("#resume").value.trim());
  if (got && !renderFound.got && state.page === "setup" && state.desk === "resume") setTimeout(() => sound.play("stamp"), 180); // lands with the "Got it" stamp
  renderFound.got = got;
  const lines = standOut($("#resume").value), pasted = !$("#resume-paste").hidden;
  $("#found").hidden = pasted || !lines.length;
  $("#found").replaceChildren(...lines.map((l, i) => { const li = el("li", "", l); li.style.setProperty("--i", String(i)); return li; }));
  const has = Boolean($("#resume").value.trim());
  $("#resume-next").hidden = !has;
  $("#resume-next").closest(".q").classList.toggle("has", has);
  $("#setup-title").replaceChildren(...(has && !pasted ? [document.createTextNode("Good. We’ll use these.")] : [document.createTextNode("First,"), el("br"), document.createTextNode("who are you?")]));
  $("#resume-lede").hidden = has && !pasted;
}

function resetUpload() {
  $("#drop").hidden = false;
  $("#file-card").hidden = true;
}

// ---------- page 2: job ----------
const jobViews = { paste: "#job-paste", link: "#job-link" };

async function fetchJob(event) {
  event.preventDefault();
  const url = $("#job-url").value.trim();
  if (!url) return setStatus("#job-status", "Paste a link to the job posting first.", true);
  const button = $("#fetch");
  button.disabled = true;
  button.replaceChildren(el("span", "spin"), document.createTextNode("Fetching…"));
  setStatus("#job-status", "Reading the posting…");
  try {
    const job = await call("fetchJob", { url });
    $("#jd").value = job.text;
    state.jobSource = { host: job.host, url: job.url };
    const src = $("#job-source");
    src.replaceChildren(
      document.createTextNode(`Read from ${job.host}${job.source === "structured" ? " (the posting's own data)" : ""}. Check it, then `),
      webLink(job.url, "open the original ›"),
    );
    src.hidden = false;
    choose("data-job", "paste", jobViews);
    setStatus("#job-status", job.truncated ? "The posting was long, so it was trimmed to 8,000 characters." : "");
  } catch (err) {
    if (err.code === "needs_browser") {
      // LinkedIn and similar: go straight to Prepd's browser so the user can sign in.
      setStatus("#job-status", "");
      openBrowser(url);
    } else if (err.code === "not_readable" || err.code === "timeout") {
      setStatus("#job-status", err.message, true);
      showBrowserCard("offer", { title: "Try it in Prepd's browser", note: "If the site needs a sign-in or loads the job late, open it in Prepd and pick it from the page." });
    } else {
      setStatus("#job-status", err.message, true);
    }
  } finally {
    button.disabled = false;
    button.textContent = "Fetch";
    update();
  }
}

// ---------- Prepd's browser (sites that need a sign-in) ----------
let browserUrl = "";

function showBrowserCard(state, { title, note } = {}) {
  const card = $("#browser-card");
  card.hidden = false;
  card.className = `browser-card ${state}`;
  $("#browser-title").textContent = title;
  $("#browser-note").textContent = note;
  $("#browser-open").hidden = state === "waiting" || state === "found";
  $("#browser-use").hidden = !(state === "waiting" || state === "found");
}

async function openBrowser(url) {
  browserUrl = url || browserUrl || $("#job-url").value.trim();
  try {
    await call("openJobPage", { url: browserUrl });
  } catch (err) {
    setStatus("#job-status", err.message, true);
  }
}

// Updates sent by the main process while Prepd's browser window is open.
function onJobPage(info) {
  const site = (info.host || "the site").replace(/^www\./, "");
  if (info.state === "loading" || info.state === "waiting") {
    showBrowserCard("waiting", {
      title: `Waiting for the job on ${site}…`,
      note: "Sign in if asked, and open the job. This updates on its own when the description is on screen.",
    });
  } else if (info.state === "found") {
    showBrowserCard("found", { title: `Found: ${info.title}`, note: "Click Use this job to bring the description into Prepd." });
  } else if (info.state === "closed" && !$("#browser-card").classList.contains("done")) {
    showBrowserCard("offer", { title: "Prepd's browser was closed", note: "Open it again to sign in and pick the job." });
  }
}

async function useJob() {
  const button = $("#browser-use");
  button.disabled = true;
  try {
    const job = await call("captureJobPage");
    $("#jd").value = job.text;
    state.jobSource = { host: job.host, url: job.url };
    const src = $("#job-source");
    src.replaceChildren(document.createTextNode(`Read from ${job.host} (the page you opened in Prepd). Check it, then `), webLink(job.url, "open the original ›"));
    src.hidden = false;
    $("#browser-card").classList.add("done");
    $("#browser-card").hidden = true;
    choose("data-job", "paste", jobViews);
    setStatus("#job-status", job.truncated ? "The posting was long, so it was trimmed to 8,000 characters." : "");
  } catch (err) {
    setStatus("#job-status", err.message, true);
  } finally {
    button.disabled = false;
    update();
  }
}

// ---------- page 4: mock interview ----------
const iv = { type: "mixed", count: 5, level: "entry", questions: [], role: "", i: 0, answers: [], feedback: [], followUps: [], delivery: [], times: [], tries: [], clips: [], panel: null, pending: null, plan: "", retry: false, returnRoom: false, probe: true, stage: "answer", hideHints: false, sessionId: "", date: 0, finished: false };
const RUBRIC = [
  ["relevance", "Answers the question"],
  ["structure", "Structure (STAR)"],
  ["specificity", "Specific details"],
  ["role_fit", "Fits the role"],
  ["credibility", "Sounds true and owned"],
  ["standout", "Stands out"],
];
const WORK_ON = { relevance: "stay on the question", structure: "structure (STAR)", specificity: "more specific details", role_fit: "show fit for the role", credibility: "own it: say what you did", standout: "make it memorable" };
const LEVEL_NOTES = { entry: "Intern, graduate or up to 2 years: clear thinking and owning your tasks.", mid: "2–6 years: owning features, trade-offs and measurable results.", senior: "6+ years: scope beyond your own work, influence and ambiguity." };
// The scores an answer actually has (answers saved before the 6-score update have 4).
const scored = (fb) => RUBRIC.filter(([k]) => Number.isFinite(fb?.scores?.[k]));
const TYPE_NOTES = {
  recruiter: "The first call: your background, why this role, what you want next.",
  resume: "Every question digs into one line of your resume. Know the details.",
  negotiation: "Role-play with a recruiter after an offer. No real figures: practise the moves.",
  mixed: "Half “tell me about a time…”, half skills and problem solving.",
  behavioral: "Stories about real situations: teamwork, problems, results.",
  technical: "Skills, design choices and problem solving for this role.",
};
const COUNT_NOTES = { 3: "About 10 minutes.", 5: "About 15–20 minutes.", 8: "About 30 minutes, like a full round." };
const FEEDBACK_STEPS = ["Checking it answers the question", "Looking for Situation, Task, Action and Result", "Comparing it with the job", "Writing a stronger version from your resume"];

// Put up one of the interview's views. `iv.view` remembers where you were, so you can walk out and come back.
const IV_VIEWS = ["setup", "mic", "question", "summary", "debrief", "room", "story"];
function ivShow(view, dir = "forward", change) {
  cancelRecording();
  stopSpeaking();
  panel.stop();
  for (const v of IV_VIEWS) $(`#iv-${v}`).hidden = v !== view;
  if (view !== "story") iv.view = view;
  if (change) change();
  $("#main").scrollTop = 0;
  placeThumbs();
  focusHeading("#page-interview");
}

function ivSetOption(attr, value) {
  for (const b of $$(`[${attr}]`)) b.setAttribute("aria-pressed", String(b.getAttribute(attr) === String(value)));
  placeThumbs();
}

function renderSetupNotes() {
  $("#iv-type-note").textContent = TYPE_NOTES[iv.type];
  const company = companyOf($("#jd").value);
  $("#iv-style-wrap").hidden = !company;
  $("#iv-style-label").textContent = `${company}${company.endsWith("s") ? "'" : "'s"} interview style`; // Labs' not Labs's
  $("#iv-level-note").textContent = LEVEL_NOTES[iv.level];
  $("#iv-count-note").textContent = COUNT_NOTES[iv.count];
}

async function startInterview() {
  const resume = $("#resume").value.trim();
  const jd = $("#jd").value.trim();
  if (!resume || !jd) return setStatus("#iv-setup-status", "Add your resume and the job first.", true);
  const provider = $("#provider").value;
  const label = $("#provider").selectedOptions[0]?.textContent || "the AI";
  const button = $("#iv-start");
  button.disabled = true;
  setStatus("#iv-setup-status", "");
  const stop = think(provider === "mock" ? "Writing your questions" : `Asking ${label}`, provider === "mock" ? "" : "Usually 10–20 seconds.", "#iv-setup-thinking",
    ["Reading the job description", "Finding what they'll want to test", "Matching it to your resume", "Writing your questions"]);
  try {
    const companyStyle = $("#iv-style").checked ? companyOf(jd) : "";
    const out = await call("generateQuestions", { resume, jd, type: iv.type, count: iv.count, level: iv.level, companyStyle, provider });
    if (!out.input_ok) return setStatus("#iv-setup-status", out.input_problem, true);
    freshSession({ questions: out.questions, role: out.role_title });
    saveSoon();
    stop();
    ivShow("question", "forward", renderQuestion);
  } catch (err) {
    setStatus("#iv-setup-status", err.message, true);
  } finally {
    stop();
    button.disabled = false;
  }
}

function renderQuestion() {
  const q = iv.questions[iv.i];
  const last = iv.i === iv.questions.length - 1;
  $("#iv-kicker").textContent = kickerText(q);
  setQuestion(q.question);
  $("#iv-testing").textContent = q.testing;
  $("#iv-jd").textContent = q.jd_link;
  $("#iv-jd-wrap").hidden = !q.jd_link;
  $("#iv-evidence").replaceChildren(...q.evidence.map((e) => el("li", "", e)));
  $("#iv-ev-wrap").hidden = !q.evidence.length;
  // Hints: cues to build your own answer, and words from the job to work in.
  iv.peek = false;
  $("#iv-outline").replaceChildren(...(q.surprise ? [{ label: "Clue", cue: q.clue || "" }] : q.outline || []).map((o, n) => {
    const li = el("li", "cascade");
    li.style.setProperty("--i", String(n));
    li.append(el("b", "", o.label), el("span", "", o.cue));
    return li;
  }));
  $("#iv-keywords").replaceChildren(...(q.keywords || []).slice(0, 4).map((k) => el("span", "", k)));
  applyHints();
  play($("#iv-hints-body"));
  cancelRecording();
  iv.stage = "answer";
  $("#iv-follow").hidden = true;
  iv.nudged = false;
  sayMode("ready");
  $("#iv-answer").value = iv.retry ? "" : iv.answers[iv.i] || ""; // a retry starts from a clean page
  iv.clips[iv.i] = [];
  iv.times[iv.i] = 0;
  startTimer();
  setStatus("#iv-status", iv.retry && iv.fixNote ? `This time: ${iv.fixNote}` : "");
  $("#iv-answer-view").hidden = false;
  $("#iv-feedback-view").hidden = true;
  $("#iv-left").textContent = last && !iv.pending && !surpriseDue() ? "Skip and finish" : "Skip this one";
  $("#iv-right").textContent = "Yes, that’s it";
  $("#iv-right").dataset.action = "submit";
  $("#iv-right").className = "next";
  $("#iv-left").dataset.action = "skip";
  updateWords();
  showFittingStories(q);
  showStartHelp(q);
  if (!iv.retry) ask(q.question, () => iv.questions[iv.i] === q && iv.stage === "answer");
}

// The interviewer: who's talking, and what their face is doing.
const mood = (m) => { if (m === "write" && $("#person").className !== "write") sound.play("pencil", { every: 2500 }); $("#person").className = m; };
function setQuestion(text) {
  $("#iv-q").textContent = text;
  $("#iv-q").dataset.long = String(text.length > 105);
}
// Ask it out loud. The words are already on screen, so without voices nothing is missing.
function ask(text, still = () => true) {
  setTimeout(() => { if (still() && !rec.stream && !$("#iv-question").hidden && !rooms.walking()) speakQuestion(text); }, 250);
  const next = iv.questions[iv.i + 1];
  if (next) voice.ready(next.question);
}

// Answering has four states: ready to speak, listening, checking your words, or typing. hall.css shows the right buttons.
function sayMode(m) {
  $("#iv-answer-view").dataset.say = m;
  $("#iv-speak").textContent = m === "check" ? "Say more" : m === "type" ? "Speak instead" : "Speak";
  $("#iv-right").textContent = m === "type" ? "I’m done" : $("#iv-feedback-view").hidden ? "Yes, that’s it" : $("#iv-right").textContent;
  if (m === "live") mood("lean");
  else if (m !== "ready") mood("");
}

// ---------- spoken questions: Maya, on this Mac ----------
async function speakQuestion(text) {
  mood("");
  const heard = voice.say(text, "maya", () => mood("speaking"));
  await heard;
  if ($("#person").className === "speaking") mood("");
}
const stopSpeaking = () => voice.stop();

// ---------- mic check: a live level meter for 3 seconds ----------
async function testMic() {
  const note = $("#iv-mic-note"), bars = [...$("#hello").children], button = $("#iv-mic-test");
  stopSpeaking();
  const access = await call("micAccess").catch(() => ({ granted: false }));
  if (!access.granted) { note.textContent = "Prepd isn’t allowed to use the microphone. Turn it on in System Settings → Privacy & Security → Microphone. Or skip, and type."; return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { note.textContent = "Couldn't start the microphone. Check that one is connected."; return; }
  button.disabled = true;
  mood("lean");
  note.textContent = "Listening…";
  const ctx = new AudioContext();
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const data = new Uint8Array(an.fftSize);
  let peak = 0;
  const end = performance.now() + 3000;
  await new Promise((done) => {
    const frame = () => {
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      const level = Math.min(1, Math.sqrt(sum / data.length) * 5);
      peak = Math.max(peak, level);
      bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.max(0.14, level * (0.5 + 0.5 * Math.abs(Math.sin(i * 1.7 + performance.now() / 90))))})`; });
      if (performance.now() < end) requestAnimationFrame(frame); else done();
    };
    requestAnimationFrame(frame);
  });
  for (const t of stream.getTracks()) t.stop();
  ctx.close().catch(() => {});
  bars.forEach((b) => { b.style.transform = ""; });
  mood("");
  button.disabled = false;
  note.textContent = peak > 0.25 ? "I can hear you." : peak > 0.06 ? "A bit quiet: move closer or raise the input volume." : "Too quiet. Check your microphone is on and selected in System Settings → Sound.";
  if (peak > 0.06) { voice.remember("mic-ok", true); $("#iv-mic-go").hidden = false; $("#iv-mic-skip").hidden = true; button.hidden = true; }
}

// ---------- answer timer: real answers run about 2 minutes ----------
const timer = { start: 0, id: 0 };
function startTimer() {
  stopTimer();
  timer.start = performance.now() - (iv.times[iv.i] || 0) * 1000;
  const tick = () => {
    const secs = Math.floor((performance.now() - timer.start) / 1000);
    const t = $("#iv-timer");
    t.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    t.classList.toggle("warn", secs >= 120 && secs < 180);
    t.classList.toggle("over", secs >= 180);
  };
  tick();
  timer.id = setInterval(tick, 500);
}
function stopTimer() {
  if (!timer.id) return;
  clearInterval(timer.id);
  timer.id = 0;
  iv.times[iv.i] = Math.round((performance.now() - timer.start) / 1000);
}

// Your words are the biggest thing on the screen, and shrink only to make room for more of them.
function sizeWords(node, words) {
  node.dataset.size = words <= 22 ? "big" : words <= 60 ? "mid" : "small";
}

// Words from the job light up as soon as you use them, spoken or typed.
function lightKeywords(text) {
  const lower = text.toLowerCase();
  for (const chip of $$("#iv-keywords span")) {
    const used = lower.includes(chip.textContent.toLowerCase());
    if (used && !chip.classList.contains("used")) window.motion?.pop(chip);
    chip.classList.toggle("used", used);
  }
}

// Which hint you'd be on by now, by how long you've talked. A guide, not a mark: it never says you've covered it.
function guide(text) {
  const words = text.trim().split(/\s+/).filter(Boolean).length, items = $$("#iv-outline li");
  const at = Math.min(items.length - 1, Math.floor((words / 75) * items.length));
  items.forEach((li, i) => li.classList.toggle("now", i === at));
}

function updateWords() {
  const text = $("#iv-answer").value;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  sizeWords($("#iv-answer"), words);
  lightKeywords(text);
  $("#iv-words").textContent = String(words);
  guide(text);
  if ($("#iv-right").dataset.action === "submit") $("#iv-right").disabled = words < 3 || state.busy;
}

async function submitAnswer() {
  if (rec.stream) await stopRecording();
  const typed = $("#iv-answer").value.trim();
  const q = iv.questions[iv.i];
  if (iv.stage === "answer" && !iv.nudged && typed.split(/\s+/).length < 10) {
    iv.nudged = true;
    return setStatus("#iv-status", "That was quick. Want to say a bit more? If not, press it again.");
  }
  mood("write");
  const provider = $("#provider").value;
  const label = $("#provider").selectedOptions[0]?.textContent || "the AI";
  const ctx = { resume: $("#resume").value, jd: $("#jd").value, question: q.question, level: iv.level, type: iv.type, provider };
  state.busy = true;
  $("#iv-right").disabled = true;
  setStatus("#iv-status", "");

  // First answer, with follow-ups on: the interviewer may probe before giving feedback.
  if (iv.stage === "answer") {
    iv.answers[iv.i] = typed;
    iv.followUps[iv.i] = null;
    if (iv.probe && iv.plan !== "now" && !iv.retry) {
      const stop = think("Maya is writing that down…", "", "#iv-thinking", ["Reading your answer", "Deciding what to ask next"]);
      try {
        const fu = await call("followUp", { ...ctx, answer: typed });
        stop();
        if (fu.needed) {
          iv.followUps[iv.i] = { question: fu.follow_up, about: fu.about, answer: "" };
          saveSoon();
          showFollowUp();
          return;
        }
      } catch {
        // No follow-up this time; go straight on to feedback.
      } finally {
        stop();
        state.busy = false;
        mood("");
        updateWords();
      }
      state.busy = true;
    }
  } else {
    iv.followUps[iv.i].answer = typed; // the reply to the follow-up
  }
  await giveFeedback(ctx, label);
}

// The interviewer's follow-up: the first answer shrinks into a quote, the box clears for the reply.
function showFollowUp() {
  const fu = iv.followUps[iv.i];
  iv.stage = "follow";
  $("#iv-first").textContent = shorten(iv.answers[iv.i], 170);
  $("#iv-follow").hidden = false;
  $("#iv-kicker").textContent = "One follow-up";
  $("#iv-start-help").hidden = true; // that was for the first question
  setQuestion(fu.question);
  $("#iv-outline").replaceChildren();
  $("#iv-answer").value = "";
  sayMode("ready");
  $("#iv-left").textContent = "Skip this one";
  $("#iv-left").dataset.action = "skip-follow";
  setStatus("#iv-status", "");
  updateWords();
  ask(fu.question, () => iv.stage === "follow");
  focusHeading("#iv-question");
}

// The fix arrives first and goes straight on screen; the scores land a few seconds later.
// Buttons that need the whole answer wait for it: see `settled`.
let early = null;
window.prepd.onEarly((info) => { if (early && info.id === early.id) early.show(info); });
async function settled() {
  if (!iv.finishing) return true;
  setStatus("#iv-fix-status", "One second, still adding up your scores…");
  return iv.finishing;
}
const showFix = () => { $("#iv-answer-view").hidden = true; $("#iv-feedback-view").hidden = false; };

async function giveFeedback(ctx, label) {
  stopTimer();
  const fu = iv.followUps[iv.i];
  const answer = iv.answers[iv.i];
  stopSpeaking();
  mood("write");
  state.busy = true;
  $("#iv-right").disabled = true;
  const stop = think("Prepd is reading your answer…", ["claude", "prepd"].includes(ctx.provider) ? "A few seconds." : ctx.provider === "mock" ? "" : "About 15 seconds.", "#iv-thinking", FEEDBACK_STEPS);
  const session = iv.sessionId, at = iv.i;
  let done = () => {};
  early = iv.tries[iv.i]?.length ? null : { // a second try needs its scores to compare, so it waits for them
    id: Date.now(),
    show: (fix) => {
      if (iv.sessionId !== session || iv.i !== at || $("#iv-question").hidden) return;
      iv.finishing = new Promise((r) => { done = r; });
      stop();
      mood("");
      renderEarly(fix);
      showFix();
      $("#main").scrollTop = 0;
    },
  };
  try {
    const fb = await call("getFeedback", { ...ctx, ...(early ? { early: early.id } : {}), answer, followUp: fu?.answer ? fu.question : "", followAnswer: fu?.answer || "" });
    if (iv.sessionId !== session) return;
    iv.feedback[at] = fb;
    if (iv.i !== at) return;
    recordTry(fb);
    saveSoon();
    stop();
    const already = iv.finishing;
    if (!already) sound.play("paper");
    $("#iv-fix").classList.toggle("settled", Boolean(already)); // it's already on the wall: don't drop it in again
    const focus = [...$("#iv-fix").querySelectorAll("button, h1")].indexOf(document.activeElement);
    renderFeedback(fb);
    if (focus >= 0) [...$("#iv-fix").querySelectorAll("button, h1")][focus]?.focus({ preventScroll: true });
    showFix();
    if (!already) $("#main").scrollTop = 0;
    iv.finishing = null;
    done(true);
  } catch (err) {
    iv.finishing = null;
    done(false);
    if (iv.sessionId !== session || iv.i !== at) return;
    $("#iv-feedback-view").hidden = true;
    $("#iv-answer-view").hidden = false;
    $("#iv-right").textContent = "Yes, that’s it";
    $("#iv-right").dataset.action = "submit";
    setStatus("#iv-status", `${err.message} Your words are safe. Try again.`, true);
    sayMode($("#iv-answer").value.trim() ? "check" : "ready");
  } finally {
    early = null;
    stop();
    mood("");
    state.busy = false;
    updateWords();
  }
}

// Several recordings for one question (answer, follow-up reply, re-records) combine into one picture.
function combinedDelivery(list) {
  if (!list?.length) return null;
  if (list.length === 1) return { ...list[0], notes: list[0].notes || [] }; // one recording: its own numbers, so chips and notes agree
  const add = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = (o[k] || 0) + v; return o; };
  const words = list.reduce((n, d) => n + d.words, 0);
  const speaking = list.reduce((n, d) => n + d.speakingSeconds, 0);
  const wpm = Math.round((words / Math.max(speaking, 0.5)) * 60);
  const fillers = list.reduce((o, d) => add(o, d.fillers), {});
  const hedges = list.reduce((o, d) => add(o, d.hedges), {});
  return {
    words, wpm, speakingSeconds: speaking,
    pace: words < 8 ? "unknown" : wpm < 110 ? "slow" : wpm > 175 ? "fast" : "good",
    pauses: list.flatMap((d) => d.pauses), fillers, hedges,
    fillerCount: Object.values(fillers).reduce((a, b) => a + b, 0), hedgeCount: Object.values(hedges).reduce((a, b) => a + b, 0),
    flat: list.some((d) => d.flat), trailingOff: list.some((d) => d.trailingOff),
    notes: [...new Set(list.flatMap((d) => d.notes || []))],
  };
}

function renderDelivery(d) {
  const box = el("div", "delivery");
  box.append(el("h3", "", "How you sounded"));
  const chip = (text, good) => el("span", `dchip${good ? " good" : ""}`, text);
  const chips = el("div", "dchips");
  chips.append(
    chip(d.pace === "unknown" ? "Too short to judge pace" : `${d.wpm} words/min · ${d.pace === "good" ? "good pace" : d.pace}`, d.pace === "good"),
    chip(d.pauses.length ? `${d.pauses.length} long ${d.pauses.length === 1 ? "pause" : "pauses"}` : "No long pauses", !d.pauses.length),
    chip(d.fillerCount ? `Fillers: ${Object.entries(d.fillers).map(([w, n]) => `${w} ×${n}`).join(", ")}` : "No filler words", !d.fillerCount),
    chip(d.hedgeCount ? `Hedging: ${Object.entries(d.hedges).map(([w, n]) => `“${w}” ×${n}`).join(", ")}` : "No hedging", !d.hedgeCount),
    chip(d.flat ? "Voice: quite flat" : "Voice: varied", !d.flat),
  );
  box.append(chips);
  if (d.notes.length) {
    const ul = el("ul");
    for (const n of d.notes) ul.append(el("li", "", n));
    box.append(ul);
  }
  box.append(el("p", "dim small", "Measured from your voice on this Mac. “Um” and “uh” can be under-counted."));
  return box;
}

// The improved answer, with every [placeholder] highlighted. Built from text nodes: no HTML from the AI.
function withPlaceholders(text) {
  return String(text).split(/(\[[^\]]+\])/).filter(Boolean).map((part) => (/^\[[^\]]+\]$/.test(part) ? el("mark", "ph", part.slice(1, -1)) : document.createTextNode(part)));
}

// Just the fix, before the scores are in.
function renderEarly(fix) {
  $("#iv-fix").classList.remove("settled");
  renderFix({ ...fix, gaps: [], scores: { specificity: 0 }, average: 0 });
  setBrief(true);
  setNext();
  sound.play("paper");
}
function setNext() {
  const last = iv.i === iv.questions.length - 1;
  $("#iv-right").textContent = iv.returnRoom ? "Leave the room again" : last && !iv.pending && !iv.pendingError ? (surpriseDue() ? "One surprise question" : iv.plan === "now" ? "Get your card" : "Leave the room") : "Next question";
  $("#iv-right").dataset.action = "next";
  $("#iv-right").disabled = false;
}

function renderFeedback(fb) {
  // Scores: the average counts up and each rubric bar grows.
  const avg = el("div", "avg");
  const big = el("b", "", fb.average.toFixed(1));
  Object.assign(big.dataset, { count: String(fb.average), decimals: "1" });
  avg.append(big, el("span", "", "average out of 5"));
  const bars = el("div", "bars");
  scored(fb).forEach(([key, name], n) => {
    const row = el("div", "rbar");
    const track = el("i");
    track.style.setProperty("--w", `${(fb.scores[key] / 5) * 100}%`);
    track.style.setProperty("--i", String(n));
    row.append(el("span", "", name), track, el("b", "", `${fb.scores[key]}/5`));
    row.setAttribute("aria-label", `${name}: ${fb.scores[key]} out of 5`);
    bars.append(row);
  });
  $("#iv-scores").replaceChildren(avg, bars);

  // What worked, what to add.
  const notes = $("#iv-notes");
  notes.replaceChildren(el("p", "verdict", fb.verdict));
  const fu = iv.followUps[iv.i];
  if (fu?.answer) {
    const p = el("p", "follow-note");
    p.append(el("span", "follow-tag hot", "Follow-up"), document.createTextNode(fu.question));
    notes.append(p);
  }
  const list = (title, items) => {
    if (!items.length) return;
    const ul = el("ul");
    for (const it of items) ul.append(el("li", "", it));
    notes.append(el("h3", "", title), ul);
  };
  list("What worked", fb.strengths);
  list("What to add", fb.gaps);
  if (fb.drill?.exercise) {
    const d = el("div", "drill");
    d.append(el("span", "drill-tag", `Try this · ${WORK_ON[fb.drill.focus] || "next attempt"}`), el("p", "", fb.drill.exercise));
    notes.append(d);
  }
  const took = iv.times[iv.i] || 0;
  if (took >= 180) notes.append(el("p", "time-note", `You took ${Math.floor(took / 60)}:${String(took % 60).padStart(2, "0")}. Real answers run about 2 minutes: cut the setup, keep the result.`));
  const spoken = combinedDelivery(iv.delivery[iv.i]);
  $("#iv-delivery").replaceChildren(...(spoken ? [renderDelivery(spoken)] : []));
  $("#iv-delivery").hidden = !spoken;

  $("#iv-improved").replaceChildren(...withPlaceholders(fb.improved_answer));
  const warn = $("#iv-warn");
  warn.hidden = !fb.unverified_numbers.length;
  warn.textContent = fb.unverified_numbers.length
    ? `Check ${fb.unverified_numbers.length === 1 ? "this number" : "these numbers"}: ${fb.unverified_numbers.join(", ")}. ${fb.unverified_numbers.length === 1 ? "It isn't" : "They aren't"} in your resume or your answer, so only say ${fb.unverified_numbers.length === 1 ? "it" : "them"} if ${fb.unverified_numbers.length === 1 ? "it's" : "they're"} true.`
    : "";

  renderFix(fb);
  setBrief(true);
  setNext();
  requestAnimationFrame(() => $$("#iv-scores [data-count]").forEach(countUp));
}

async function nextQuestion() {
  cancelRecording();
  stopSpeaking();
  stopTimer();
  iv.retry = false;
  if (iv.returnRoom) return openRoom(iv.i + 1);
  if (iv.i === iv.questions.length - 1 && !(await moreQuestions())) return;
  if (iv.i < iv.questions.length - 1) {
    ivShow("question", "forward", () => { iv.i++; renderQuestion(); });
  } else if (iv.plan !== "now" && iv.feedback.some(Boolean)) {
    openRoom(); // you leave, and hear what they say
  } else {
    ivShow("summary", "forward", renderSummary);
  }
}

async function ivLeft() {
  const action = $("#iv-left").dataset.action;
  if (action === "skip-follow") {
    iv.followUps[iv.i] = null; // feedback on the first answer alone
    giveFeedback({ resume: $("#resume").value, jd: $("#jd").value, question: iv.questions[iv.i].question, level: iv.level, type: iv.type, provider: $("#provider").value }, $("#provider").selectedOptions[0]?.textContent || "the AI");
    return;
  }
  if (action === "details") return (await settled()) && setBrief(!$("#iv-feedback-view").classList.contains("brief"));
  iv.feedback[iv.i] = null; // skipped
  iv.answers[iv.i] = iv.answers[iv.i] || "";
  nextQuestion();
}

async function ivRight() {
  if ($("#iv-right").dataset.action === "submit") submitAnswer();
  else if (await settled()) nextQuestion();
}

// ---------- hints: show or hide ----------
function applyHints() {
  const surprise = iv.questions[iv.i]?.surprise;
  const hide = surprise ? !iv.peek : iv.hideHints; // a surprise starts without help
  $("#iv-hints-body").hidden = hide;
  $("#iv-hints-off").hidden = !hide;
  $("#iv-hints-off").textContent = surprise ? "Take a breath. Which of your stories could fit?" : "Hints are hidden. Just like the real thing.";
  $("#iv-hints-toggle").textContent = hide ? (surprise ? "I'm stuck" : "Show hints") : "Hide hints";
  $("#iv-hints-toggle").setAttribute("aria-expanded", String(!hide));
}

// ---------- voice answers (shared by the interview and the chat) ----------
// Record from the microphone at 16 kHz (what Whisper wants), draw a live waveform, then
// send the samples to the main process, which turns them into text on this computer.
const rec = { stream: null, ctx: null, proc: null, analyser: null, chunks: [], started: 0, timer: 0, raf: 0, levels: [], voice: "", ui: null };
const MAX_REC_SECONDS = 5 * 60;

// ---------- live words: what you've said so far, while you're still talking ----------
// The speech model on this computer reads the recording again every second or so. It's only a preview:
// when you press Stop, the whole recording is read once more, and that is the text that's kept.
const RATE = 16000;
const live = { run: 0, from: 0, kept: "", busy: null };

function joinChunks(chunks) {
  const audio = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { audio.set(c, at); at += c.length; }
  return audio;
}
const loudEnough = (audio) => { let e = 0; for (const v of audio) e += v * v; return Math.sqrt(e / Math.max(1, audio.length)) > 0.004; };

async function liveWords(box, before) {
  const run = ++live.run;
  live.from = 0;
  live.kept = before.trim();
  showLive(box, live.kept);
  while (run === live.run && rec.stream) {
    await new Promise((r) => setTimeout(r, 700));
    if (run !== live.run || !rec.stream || rec.voice === "downloading") continue;
    const upto = rec.chunks.length;
    const audio = joinChunks(rec.chunks.slice(live.from, upto));
    if (audio.length < RATE || !loudEnough(audio)) continue;
    const began = performance.now();
    live.busy = call("transcribe", { audio, preview: true }).catch(() => null); // no preview this time: the final reading still happens
    const out = await live.busy;
    live.busy = null;
    if (run !== live.run) return;
    if (!out) continue;
    const text = [live.kept, out.text].filter(Boolean).join(" ");
    showLive(box, text);
    if (box.id === "iv-live") lightKeywords(text);
    if (audio.length > RATE * 18) { live.kept = text; live.from = upto; } // settle this stretch, so each reading stays quick
    const took = performance.now() - began;
    if (took > 700) await new Promise((r) => setTimeout(r, took)); // a slower computer gets a rest between readings
  }
}

// Keep the words that didn't change, so only new ones light up.
function showLive(box, text) {
  const words = text.split(/\s+/).filter(Boolean);
  const old = [...box.children];
  let same = 0;
  while (same < old.length && same < words.length && old[same].textContent === `${words[same]} `) same++;
  old.slice(same).forEach((n) => n.remove());
  box.append(...words.slice(same).map((w, i) => { const s = el("span", "", `${w} `); s.style.setProperty("--i", String(Math.min(i, 12))); return s; }));
  if (!words.length) box.append(el("span", "waiting", "Go on, I’m listening."));
  sizeWords(box, words.length);
  if (box.id === "iv-live") guide(text);
  box.scrollTop = box.scrollHeight;
}
// Each place you can speak: its buttons, recorder strip, text box and status line.
const VOICE_UI = {
  iv: { speak: "#iv-speak", box: "#iv-recorder", time: "#iv-rec-time", wave: "#iv-wave", note: "#iv-rec-note", stop: "#iv-stop", area: "#iv-answer", live: "#iv-live", status: "#iv-status",
    start: () => sayMode("live"), end: () => sayMode($("#iv-answer").value.trim() ? "check" : "ready"),
    done: () => "Did I hear you right? Click a word to fix it.",
    record: (d) => { if (d) (iv.delivery[iv.i] ||= []).push(d); }, audio: (a) => (iv.clips[iv.i] ||= []).push(a), after: () => updateWords() },
  story: { speak: "#story-speak", box: "#story-recorder", time: "#story-rec-time", wave: "#story-wave", note: "#story-rec-note", stop: "#story-stop", area: "#story-text", live: "#story-live", status: "#story-status",
    start: () => tell.say("live"), end: () => tell.say("ready"),
    done: () => "", record: () => {}, audio: (x) => { tell.audio = x; }, after: () => tell.heard() },
  learn: { speak: "#learn-speak", box: "#learn-recorder", time: "#learn-rec-time", wave: "#learn-wave", note: "#learn-rec-note", stop: "#learn-stop", area: "#learn-text", live: "#learn-live", status: "#learn-status",
    start: () => bridge.say("live"), end: () => bridge.say($("#learn-text").value.trim() ? "check" : "ready"), done: () => "", record: () => {}, after: () => bridge.heard() },
  chat: { speak: "#chat-speak", box: "#chat-recorder", time: "#chat-rec-time", wave: "#chat-wave", note: "#chat-rec-note", stop: "#chat-stop", area: "#chat-input", status: "#chat-status",
    done: () => "Check the text, then press Send.", record: () => {}, after: () => chatInputChanged() },
};

async function startRecording(where) {
  sound.hush(); // nothing may play into the microphone
  if (rec.stream || state.busy) return;
  stopSpeaking(); // the microphone must not hear the interviewer's voice
  const ui = VOICE_UI[where];
  setStatus(ui.status, "");
  const access = await call("micAccess").catch(() => ({ granted: false }));
  if (!access.granted) {
    return setStatus(ui.status, access.settings
      ? "Prepd isn't allowed to use the microphone. Turn it on in System Settings → Privacy & Security → Microphone."
      : "Microphone access wasn't allowed.", true);
  }
  call("prepareVoice").catch(() => {}); // start loading the speech model while you talk
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    rec.stream = null;
    return setStatus(ui.status, "Couldn't start the microphone. Check that one is connected.", true);
  }
  rec.ui = ui;
  ui.start?.();
  rec.ctx = new AudioContext({ sampleRate: 16000 });
  const source = rec.ctx.createMediaStreamSource(rec.stream);
  rec.analyser = rec.ctx.createAnalyser();
  rec.analyser.fftSize = 1024;
  rec.proc = rec.ctx.createScriptProcessor(4096, 1, 1);
  rec.chunks = [];
  rec.proc.onaudioprocess = (e) => rec.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  source.connect(rec.analyser);
  source.connect(rec.proc);
  rec.proc.connect(rec.ctx.destination); // needed for it to run; it outputs silence
  rec.started = performance.now();
  rec.levels = [];

  const box = $(ui.box);
  box.classList.remove("busy");
  box.hidden = false;
  $(ui.time).textContent = "0:00";
  $(ui.note).textContent = "Listening…";
  $(ui.speak).disabled = true;
  $(ui.stop).disabled = false;
  $(ui.stop).focus();
  rec.timer = setInterval(() => {
    const secs = Math.floor((performance.now() - rec.started) / 1000);
    $(ui.time).textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    if (secs >= MAX_REC_SECONDS) stopRecording();
  }, 250);
  drawWave($(ui.wave));
  if (ui.live) { $(ui.live).hidden = false; $(ui.area).hidden = true; liveWords($(ui.live), $(ui.area).value); }
}

function hideLive(ui) {
  live.run++;
  if (ui.live) { $(ui.live).hidden = true; $(ui.area).hidden = false; }
}

// A rolling bar waveform, like Voice Memos: one bar per ~50 ms of sound.
function drawWave(canvas) {
  const g = canvas.getContext("2d");
  const data = new Uint8Array(rec.analyser.fftSize);
  const color = getComputedStyle(canvas).color;
  let last = 0;
  const frame = (now) => {
    if (!rec.analyser) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth * dpr;
    const h = canvas.clientHeight * dpr;
    if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
    if (now - last > 50) {
      rec.analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      rec.levels.push(Math.min(1, Math.sqrt(sum / data.length) * 4));
      last = now;
    }
    const bar = 3 * dpr;
    const gap = 2 * dpr;
    const count = Math.floor(w / (bar + gap));
    const shown = rec.levels.slice(-count);
    g.clearRect(0, 0, w, h);
    g.fillStyle = color;
    shown.forEach((lv, i) => {
      const bh = Math.max(2 * dpr, lv * h);
      g.beginPath();
      g.roundRect(w - (shown.length - i) * (bar + gap), (h - bh) / 2, bar, bh, bar / 2);
      g.fill();
    });
    rec.raf = requestAnimationFrame(frame);
  };
  rec.raf = requestAnimationFrame(frame);
}

function releaseMic() {
  clearInterval(rec.timer);
  cancelAnimationFrame(rec.raf);
  if (rec.stream) for (const t of rec.stream.getTracks()) t.stop();
  if (rec.ctx) rec.ctx.close().catch(() => {});
  rec.stream = rec.ctx = rec.proc = rec.analyser = null;
}

function cancelRecording() {
  if (!rec.stream) return;
  const ui = rec.ui;
  releaseMic();
  $(ui.box).hidden = true;
  $(ui.speak).disabled = false;
  hideLive(ui);
  ui.end?.();
  if (ui === VOICE_UI.iv) updateWords();
}

async function stopRecording() {
  if (!rec.stream) return;
  const ui = rec.ui;
  const chunks = rec.chunks;
  releaseMic();
  live.run++; // no more previews; the words so far stay up until the real text is ready
  const audio = joinChunks(chunks);

  // Too quiet to contain speech? Say so, instead of sending silence to the speech model.
  let peak = 0;
  let energy = 0;
  for (const v of audio) { const a = Math.abs(v); if (a > peak) peak = a; energy += v * v; }
  const rms = Math.sqrt(energy / Math.max(1, audio.length));
  if (peak < 0.02 || rms < 0.002) {
    $(ui.box).hidden = true;
    $(ui.speak).disabled = false;
    hideLive(ui);
    ui.end?.();
    return setStatus(ui.status, "Prepd couldn't hear you. Check that your microphone is on and not muted, then try again.", true);
  }

  const box = $(ui.box);
  box.classList.add("busy");
  $(ui.stop).disabled = true;
  $(ui.note).textContent = rec.voice === "downloading" ? "Getting voice ready (one-time download)…" : "Turning your words into text…";
  try {
    await live.busy; // one reading at a time
    const { text, delivery } = await call("transcribe", { audio });
    ui.record(delivery);
    ui.audio?.(audio);
    const area = $(ui.area);
    hideLive(ui);
    area.value = area.value.trim() ? `${area.value.trim()} ${text}` : text;
    setStatus(ui.status, ui.done(text.split(/\s+/).filter(Boolean).length, delivery));
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  } catch (err) {
    setStatus(ui.status, err.message, true);
  } finally {
    box.hidden = true;
    $(ui.speak).disabled = false;
    hideLive(ui);
    ui.end?.();
    ui.after();
  }
}

// Progress of the one-time speech model download, shown in the recorder.
function onVoice(info) {
  rec.voice = info.state;
  if (!rec.ui) return;
  const box = $(rec.ui.box);
  if (box.hidden) return;
  if (info.state === "downloading") {
    $(rec.ui.note).textContent = box.classList.contains("busy")
      ? `Getting voice ready: ${info.progress}% (one-time download)`
      : `Listening… (getting voice ready: ${info.progress}%)`;
  }
}

// Everything on the summary is computed here from the scores, not by the AI.
function summarize() {
  const done = iv.questions.map((q, n) => ({ q, n, fb: iv.feedback[n] })).filter((x) => x.fb);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const overall = Math.round(mean(done.map((x) => x.fb.average)) * 10) / 10;
  const rubric = RUBRIC.map(([key, name]) => ({ key, name, avg: Math.round(mean(done.map((x) => x.fb.scores[key]).filter(Number.isFinite)) * 10) / 10, has: done.some((x) => Number.isFinite(x.fb.scores[key])) })).filter((r) => r.has);
  const weakest = [...rubric].sort((a, b) => a.avg - b.avg)[0];
  // Gaps from the weakest answers first, without repeats.
  const seen = new Set();
  const next = [...done].sort((a, b) => a.fb.average - b.fb.average).flatMap((x) => x.fb.gaps).filter((g) => !seen.has(g.toLowerCase()) && seen.add(g.toLowerCase())).slice(0, 4);
  const placeholders = done.reduce((n, x) => n + x.fb.placeholders.length, 0);
  return { done, overall, rubric, weakest, next, placeholders };
}

function renderSummary() {
  if (iv.sessionId && !iv.finished) { iv.finished = true; saveSoon(); }
  const sum = summarize();
  const title = $("#iv-sum-title");
  const n = sum.done.length, better = bestMove();
  title.textContent = !n ? "Nothing to show yet." : better ? "Your answer got stronger." : "You’ve said it out loud.";
  $("#iv-sum-sub").textContent = !n ? "Answer one question and you’ll get a card to take in with you." : better ? "You said it once, fixed one thing, and said it better. Do that tomorrow." : "That makes the next time easier. Read your card once, right before you go in.";
  // Band: the ring for the overall score, bars for each rubric.
  const bars = el("div", "bars");
  sum.rubric.forEach((r, n) => {
    const row = el("div", "rbar");
    const track = el("i");
    track.style.setProperty("--w", `${(r.avg / 5) * 100}%`);
    track.style.setProperty("--i", String(n));
    row.append(el("span", "", r.name), track, el("b", "", r.avg.toFixed(1)));
    row.setAttribute("aria-label", `${r.name}: ${r.avg.toFixed(1)} out of 5`);
    bars.append(row);
  });
  $("#iv-sum-band").replaceChildren(ring(Math.round((sum.overall / 5) * 100), `average ${sum.overall.toFixed(1)} out of 5`, sum.overall.toFixed(1), "out of 5"), bars);
  $$("#iv-sum-band [data-count]").forEach(countUp);

  const next = sum.next.map((g) => el("li", "", g));
  if (sum.placeholders) next.push(el("li", "", `Fill in the ${sum.placeholders} highlighted ${sum.placeholders === 1 ? "detail" : "details"} in your stronger answers with real numbers and results.`));
  $("#iv-sum-next").replaceChildren(...(next.length ? next : [el("li", "", "Answer a few questions to see what to work on.")]));

  $("#iv-sum-list").replaceChildren(...iv.questions.map((q, n) => {
    const fb = iv.feedback[n];
    const li = el("li", "sum-row cascade");
    li.style.setProperty("--i", String(n));
    li.append(el("span", "n", String(n + 1)), el("span", "q", q.question), el("span", `score-chip${fb ? "" : " skipped"}`, fb ? fb.average.toFixed(1) : "Skipped"));
    if (fb) li.append(el("small", "", fb.verdict));
    return li;
  }));
  play($("#iv-sum-list").parentElement);
  compareWithLast();
  renderTake(sum);
}

// The report, in Markdown: pastes cleanly anywhere and saves as .md or PDF.
function reportText() {
  const sum = summarize();
  const lines = [`# Prepd mock interview: ${iv.role || firstLine($("#jd").value)}`, `${new Date(iv.date || Date.now()).toLocaleDateString()} · ${iv.type} · ${iv.level} level`, ""];
  if (sum.done.length) {
    lines.push(`**Overall: ${sum.overall.toFixed(1)} / 5**`, ...sum.rubric.map((r) => `- ${r.name}: ${r.avg.toFixed(1)}`), "", "## Work on these next", ...sum.next.map((g) => `- ${g}`), "");
  }
  iv.questions.forEach((q, n) => {
    const fb = iv.feedback[n];
    lines.push(`## Q${n + 1}. ${q.question}`);
    if (!fb) { lines.push("Skipped.", ""); return; }
    if (iv.answers[n]) lines.push(`**Your answer:** ${iv.answers[n]}`);
    const fu = iv.followUps[n];
    if (fu?.answer) lines.push(`**Follow-up:** ${fu.question}`, `**Your reply:** ${fu.answer}`);
    lines.push(`**Score: ${fb.average.toFixed(1)} / 5** (${scored(fb).map(([k, name]) => `${name} ${fb.scores[k]}`).join(", ")})`, `**Verdict:** ${fb.verdict}`);
    if (fb.gaps.length) lines.push(`**To add:** ${fb.gaps.join("; ")}`);
    if (fb.drill?.exercise) lines.push(`**Try this:** ${fb.drill.exercise}`);
    const spoken = combinedDelivery(iv.delivery[n]);
    if (spoken) lines.push(`**Delivery:** ${spoken.wpm} words/min, ${spoken.pauses.length} long pauses, ${spoken.fillerCount} fillers, ${spoken.hedgeCount} hedges${spoken.flat ? ", voice quite flat" : ""}`);
    lines.push("", "**A stronger answer:**", fb.improved_answer, "");
  });
  return lines.join("\n");
}

async function exportReport() {
  try {
    const name = `Prepd ${companyOf($("#jd").value) || "interview"} ${new Date(iv.date || Date.now()).toISOString().slice(0, 10)}`;
    const out = await call("exportReport", { text: reportText(), name });
    if (out.saved) setStatus("#iv-copy-status", `Saved ${out.file}.`);
  } catch (err) {
    setStatus("#iv-copy-status", `Couldn't save: ${err.message}`, true);
  }
}

async function copyReport() {
  try {
    await call("copyText", { text: reportText() });
    setStatus("#iv-copy-status", "Copied. Paste it into your notes.");
  } catch {
    setStatus("#iv-copy-status", "Couldn't copy. Try again.", true);
  }
}

// The orange door: carry on where you stopped, or start fresh.
const paused = () => iv.questions.length > 0 && iv.live && !iv.finished && ["question", "room"].includes(iv.view);
function openInterview() {
  if (rooms.here() === "interview" && state.page === "interview") return;
  if (paused()) return go("interview", () => { for (const v of IV_VIEWS) $(`#iv-${v}`).hidden = v !== iv.view; if (iv.view === "room") openRoom(); });
  quickStart();
}
// Choose it all yourself: type, level, how many.
function openSetup() {
  go("interview", () => ivShow("setup", "forward", () => { renderSetupNotes(); renderHistory(); }));
}

// ---------- page 5: coach chat ----------
// The conversation lives only in memory: it's gone when Prepd closes.
const chat = { messages: [], busy: false, sessionId: "", date: 0 };
const shorten = (s, n = 64) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);

// Three quick ways in. Anything else, just ask.
function chatStarters() {
  return QUICK.map(([tag, note, ask]) => [tag, note, ask()]);
}

function renderStarters() {
  $("#chat-starters").replaceChildren(...chatStarters().map(([tag, , text]) => {
    const b = el("button", "", tag);
    b.type = "button";
    b.addEventListener("click", () => sendChat(text));
    return b;
  }));
}
// The first thing in an empty chat: what the coach can see. Said by Prepd, not by the AI.
function greet() {
  if (chat.messages.length) return;
  const has = $("#resume").value.trim(), company = companyOf($("#jd").value), job = $("#jd").value.trim();
  const what = has && job ? `your resume and the ${company ? `${company} ` : ""}job` : has ? "your resume" : job ? "the job" : "";
  $("#chat-log").replaceChildren(el("div", "msg coach hello-msg", `Hi. ${what ? `I can see ${what}. ` : ""}What’s on your mind?`));
}
// Your other chats about this job.
function renderChatList() {
  const chats = (activeJob()?.chats || []).slice().reverse();
  $("#chat-list").replaceChildren(...chats.map((c) => {
    const b = el("button", "", shorten(c.messages.find((m) => m.role === "user")?.content || "Chat", 44));
    b.type = "button";
    if (c.id === chat.sessionId) b.setAttribute("aria-current", "true");
    b.addEventListener("click", async () => { if (chat.busy || c.id === chat.sessionId) return; await saveNow(); restoreChat(activeJob()?.chats.find((x) => x.id === c.id)); renderChatList(); scrollChat(); });
    return b;
  }));
  $("#chat-old b").hidden = !chats.length;
  $("#chat-old b").textContent = "Older chats";
}

function openChat(draft = "") {
  go("chat", () => {
    greet();
    renderStarters();
    renderChatList();
    if (draft) { $("#chat-input").value = draft; chatInputChanged(); }
    scrollChat();
    $("#chat-input").focus({ preventScroll: true });
  });
}

function scrollChat() {
  const log = $("#chat-log");
  log.scrollTo({ top: log.scrollHeight, behavior: calm() ? "auto" : "smooth" });
}

// The coach's words fade in one after another. Built from text nodes: no HTML from the AI.
function coachText(text) {
  const box = el("p", "text");
  let i = 0;
  for (const part of withPlaceholders(text)) {
    if (part.nodeType !== Node.TEXT_NODE) {
      part.classList.add("w");
      part.style.setProperty("--i", String(Math.min(i++, 160)));
      box.append(part);
      continue;
    }
    for (const bit of part.textContent.split(/(\s+)/)) {
      if (!bit) continue;
      if (/^\s+$/.test(bit)) { box.append(document.createTextNode(bit)); continue; }
      const w = el("span", "w", bit);
      w.style.setProperty("--i", String(Math.min(i++, 160)));
      box.append(w);
    }
  }
  return box;
}

const lessonFor = (text) => (bridge.data?.map?.skills || []).findIndex((k, i) => !bridge.data.lit.includes(i) && k.name.length > 2 && text.toLowerCase().includes(k.name.toLowerCase()));

function renderUserMessage(text) {
  $("#chat-log").append(el("div", "msg user", text));
}

function renderCoachMessage(m) {
  const bubble = el("div", "msg coach");
  bubble.append(coachText(m.content));
  if (m.unverified.length) {
    const n = m.unverified.length;
    bubble.append(el("p", "warn", `Check ${n === 1 ? "this number" : "these numbers"}: ${m.unverified.join(", ")}. ${n === 1 ? "It isn't" : "They aren't"} in your resume, the job or what you typed, so only use ${n === 1 ? "it" : "them"} if ${n === 1 ? "it's" : "they're"} true.`));
  }
  const tools = el("div", "msg-tools");
  const copy = el("button", "link small-link", "Copy");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try { await call("copyText", { text: m.content }); copy.textContent = "Copied"; } catch { copy.textContent = "Couldn't copy"; }
    setTimeout(() => { copy.textContent = "Copy"; }, 1600);
  });
  tools.append(copy);
  // Talking about something there's a lamp for? One click to learn it.
  const at = lessonFor(m.content);
  if (at >= 0) {
    const b = el("button", "link small-link", `Open the ${bridge.data.map.skills[at].name} lesson`);
    b.type = "button";
    b.addEventListener("click", () => bridge.open(at));
    tools.append(b);
  }
  bubble.append(tools);
  $("#chat-log").append(bubble);
  if (m.follow_ups.length) {
    const row = el("div", "follow");
    m.follow_ups.forEach((f, n) => {
      const b = el("button", "cascade", f);
      b.type = "button";
      b.style.setProperty("--i", String(n));
      b.addEventListener("click", () => sendChat(f));
      row.append(b);
    });
    $("#chat-log").append(row);
  }
}

async function sendChat(text) {
  text = String(text || "").trim();
  if (!text || chat.busy) return;
  if (rec.stream) { await stopRecording(); text = $("#chat-input").value.trim() || text; }
  chat.busy = true;
  setStatus("#chat-status", "");
  $("#chat-log .hello-msg")?.remove();
  for (const f of $$("#chat-log .follow")) f.remove(); // old suggestions no longer apply
  chat.messages.push({ role: "user", content: text });
  renderUserMessage(text);
  const userBubble = $("#chat-log").lastElementChild;
  $("#chat-input").value = "";
  chatInputChanged();

  const provider = $("#provider").value;
  const label = $("#provider").selectedOptions[0]?.textContent || "The AI";
  const typing = el("div", "typing");
  const dots = el("span", "dots");
  dots.append(el("i"), el("i"), el("i"));
  typing.append(dots, el("span", "", provider === "mock" ? "Writing a reply…" : `${label} is thinking…`));
  typing.setAttribute("aria-label", "Coach is typing");
  $("#chat-log").append(typing);
  scrollChat();
  try {
    const out = await call("chat", {
      resume: $("#resume").value, jd: $("#jd").value, provider,
      messages: chat.messages.map(({ role, content }) => ({ role, content })),
    });
    const m = { role: "assistant", content: out.reply, follow_ups: out.follow_ups, unverified: out.unverified_numbers };
    chat.messages.push(m);
    if (!chat.sessionId) { chat.sessionId = newId(); chat.date = Date.now(); }
    saveNow().then(renderChatList);
    typing.remove();
    renderCoachMessage(m);
    sound.play("message");
  } catch (err) {
    // Nothing was answered: take the message back out and put it in the box to try again.
    typing.remove();
    userBubble.remove();
    chat.messages.pop();
    $("#chat-input").value = text;
    greet();
    setStatus("#chat-status", `${err.message} Your message is back in the box.`, true);
  } finally {
    chat.busy = false;
    chatInputChanged();
    scrollChat();
    $("#chat-input").focus({ preventScroll: true });
  }
}

// Grow the box with the text (up to about six lines) and enable Send when there's something to send.
function chatInputChanged() {
  const area = $("#chat-input");
  area.style.height = "auto";
  area.style.height = `${Math.min(area.scrollHeight, 168)}px`;
  $("#chat-send").disabled = chat.busy || !area.value.trim() || !$("#provider").value;
}

function newChat() {
  cancelRecording();
  saveNow();
  chat.messages = [];
  chat.sessionId = "";
  chat.date = 0;
  $("#chat-log").replaceChildren();
  setStatus("#chat-status", "");
  greet();
  renderChatList();
  $("#chat-input").focus();
}

// ---------- saved work: resume, jobs, interviews and chats, kept on this Mac ----------
// `store` mirrors the saved file. The page is the working copy: capture() copies the page into the
// store, restore functions copy a job back onto the page. Nothing is saved until the saved file has
// been loaded, so the empty page at startup can never overwrite real data.
let store = null;
let saveTimer = 0;
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
const activeJob = () => store?.jobs.find((j) => j.id === store.activeJobId) || null;
const jobLabel = (j) => j.company || (j.title || "").slice(0, 40) || "Untitled job";

// Wait for a pause in changes (0.6 s), then write once.
function saveSoon() {
  if (!store) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}

async function saveNow() {
  clearTimeout(saveTimer);
  if (!store) return;
  capture();
  try {
    await call("saveData", { json: JSON.stringify(store) });
  } catch (err) {
    setStatus("#resume-status", `Couldn't save your work: ${err.message}`, true);
  }
  renderJobs();
}

// Copy the page into the store.
function capture() {
  const resume = $("#resume").value;
  const fileShown = !$("#file-card").hidden;
  store.resume = { text: resume, fileName: fileShown ? $("#file-name").textContent : "", detail: fileShown ? $("#file-detail").textContent : "" };
  store.provider = $("#provider").value || store.provider;
  const jd = $("#jd").value;
  let job = activeJob();
  if (!job && jd.trim()) { // a job is created the moment its description appears
    job = { id: newId(), createdAt: Date.now(), interviews: [], chats: [] };
    store.jobs.push(job);
    store.activeJobId = job.id;
  }
  if (!job) return;
  Object.assign(job, { jd, title: firstLine(jd), company: companyOf(jd), source: state.jobSource || null, updatedAt: Date.now(), fit: state.fit, fitKey: state.fitKey, bridge: bridge.data });
  if (iv.questions.length && iv.sessionId) {
    const record = { id: iv.sessionId, date: iv.date, type: iv.type, count: iv.questions.length, role: iv.role, questions: iv.questions, answers: iv.answers, feedback: iv.feedback, followUps: iv.followUps, delivery: iv.delivery, times: iv.times, tries: iv.tries.map((t) => (t || []).map(({ url, ...x }) => x)), panel: iv.panel, asks: iv.asks, finished: Boolean(iv.finished) };
    const at = job.interviews.findIndex((x) => x.id === iv.sessionId);
    if (at >= 0) job.interviews[at] = record; else job.interviews.push(record);
  }
  if (chat.messages.length) {
    if (!chat.sessionId) chat.sessionId = newId();
    const record = { id: chat.sessionId, date: chat.date || Date.now(), messages: chat.messages };
    const at = job.chats.findIndex((x) => x.id === chat.sessionId);
    if (at >= 0) job.chats[at] = record; else job.chats.push(record);
  }
}

async function loadSaved() {
  let saved;
  try {
    saved = await call("loadData");
  } catch (err) {
    setStatus("#resume-status", `Couldn't open your saved work: ${err.message}`, true);
    saved = null;
  }
  store = saved || { version: 1, resume: { text: "", fileName: "", detail: "" }, jobs: [], activeJobId: "", provider: "" };
  if (store.resume.text) {
    $("#resume").value = store.resume.text;
    if (store.resume.fileName) {
      $("#file-name").textContent = store.resume.fileName;
      $("#file-detail").textContent = store.resume.detail;
      $("#drop").hidden = true;
      $("#file-card").hidden = false;
    } else {
      choose("data-resume", "paste", resumeViews);
    }
  }
  if (store.provider) pickProvider(store.provider);
  if (store.when) setWhen(store.when);
  showJob(activeJob());
  renderJobs();
  renderFound();
}

// Put one job (or a blank new one) on the page: its description, fit, interviews and chat.
function showJob(job) {
  cancelRecording();
  $("#jd").value = job?.jd || "";
  state.jobSource = job?.source || null;
  const src = $("#job-source");
  src.hidden = !state.jobSource?.url;
  if (state.jobSource?.url) src.replaceChildren(document.createTextNode(`Read from ${state.jobSource.host}. Check it, then `), webLink(state.jobSource.url, "open the original ›"));
  choose("data-job", "paste", jobViews);
  setStatus("#job-status", "");
  // Fit
  state.fit = job?.fit || null;
  state.fitKey = job?.fitKey || "";
  if (state.fit) { renderFit(); fitView("result"); } else fitView("empty");
  // Bridge
  bridge.load(job?.bridge);
  // Interview: back to its setup, with this job's history
  freshSession({ questions: [], sessionId: "", date: 0 });
  for (const v of IV_VIEWS) $(`#iv-${v}`).hidden = v !== "setup";
  iv.view = "setup";
  renderHistory();
  resumeSession(job);
  // Chat: the most recent conversation for this job
  const last = job?.chats.at(-1);
  restoreChat(last);
  update();
}

function restoreChat(saved) {
  chat.messages = [];
  chat.sessionId = saved?.id || "";
  chat.date = saved?.date || 0;
  $("#chat-log").replaceChildren();
  const msgs = saved?.messages || [];
  msgs.forEach((m, n) => {
    const msg = { role: m.role, content: m.content, follow_ups: n === msgs.length - 1 ? m.follow_ups || [] : [], unverified: m.unverified || [] };
    chat.messages.push(msg);
    if (m.role === "user") renderUserMessage(m.content); else renderCoachMessage(msg);
  });
  greet();
  renderStarters();
}

// Left halfway last time? Its unanswered questions are still there: pick up at the first one.
function resumeSession(job) {
  const x = job?.interviews.at(-1);
  if (!x || x.finished || x.questions.length < 2 || !x.feedback.some(Boolean) || Date.now() - (x.date || 0) > 7 * 864e5) return;
  const at = x.questions.findIndex((_, n) => !x.feedback[n]);
  if (at < 1) return;
  freshSession({ questions: x.questions, answers: x.answers, feedback: x.feedback, followUps: x.followUps || [], delivery: x.delivery || [], times: x.times || [], tries: x.tries || [], role: x.role, type: x.type, sessionId: x.id, date: x.date, plan: "resumed", i: at });
  iv.view = "question";
  renderQuestion();
  stopTimer();
}

async function switchJob(id) {
  if (store.activeJobId === id) return desk("when");
  await saveNow();
  store.activeJobId = id;
  showJob(activeJob());
  renderJobs();
  saveSoon();
  desk("when");
}

async function newJob() {
  await saveNow();
  store.activeJobId = "";
  showJob(null);
  renderJobs();
  choose("data-job", "paste", jobViews);
  $("#jd").focus();
}

async function deleteJob(id) {
  const job = store.jobs.find((j) => j.id === id);
  if (!job) return;
  const n = job.interviews.length;
  if (!confirm(`Delete “${jobLabel(job)}”${n ? ` and its ${n} ${n === 1 ? "interview" : "interviews"}` : ""}? This can't be undone.`)) return;
  store.jobs = store.jobs.filter((j) => j.id !== id);
  if (store.activeJobId === id) { store.activeJobId = store.jobs.at(-1)?.id || ""; showJob(activeJob()); }
  renderJobs();
  await call("saveData", { json: JSON.stringify(store) }).catch(() => {});
}

async function forgetEverything() {
  if (!confirm("Delete everything Prepd has saved on this Mac: your resume, every job, interview and chat, and any job site you signed in to? This can't be undone.")) return;
  clearTimeout(saveTimer);
  store = null; // nothing may be saved after this
  await call("forgetData").catch(() => {});
  location.reload();
}

// The job chips on Setup: one per saved job, plus "New job".
function renderJobs() {
  const box = $("#jobs");
  if (!store) return;
  box.hidden = store.jobs.length === 0;
  const chips = store.jobs.map((j) => {
    const wrap = el("span", `job-chip${j.id === store.activeJobId ? " on" : ""}`);
    const b = el("button", "job-pick", jobLabel(j));
    b.type = "button";
    b.title = j.title || "";
    b.setAttribute("aria-pressed", String(j.id === store.activeJobId));
    b.addEventListener("click", () => switchJob(j.id));
    const x = el("button", "job-del", "×");
    x.type = "button";
    x.setAttribute("aria-label", `Delete ${jobLabel(j)}`);
    x.addEventListener("click", () => deleteJob(j.id));
    wrap.append(b, x);
    return wrap;
  });
  const add = el("button", `job-chip add${store.activeJobId ? "" : " on"}`, "A new one");
  add.type = "button";
  add.addEventListener("click", newJob);
  box.replaceChildren(...chips, add);
}

// One number per finished session: the mean of its answered questions (and each rubric).
function sessionScores(x) {
  const done = (x.feedback || []).filter(Boolean);
  if (!done.length) return null;
  const mean = (f) => Math.round((done.reduce((a, d) => a + f(d), 0) / done.length) * 10) / 10;
  const rubric = {};
  for (const [k] of RUBRIC) {
    const have = done.filter((d) => Number.isFinite(d.scores?.[k]));
    if (have.length) rubric[k] = Math.round((have.reduce((a, d) => a + d.scores[k], 0) / have.length) * 10) / 10;
  }
  return { id: x.id, date: x.date, type: x.type, overall: mean((d) => d.average), rubric };
}

// The trend: one line of overall scores, oldest to newest, on a fixed 1-5 scale.
// Single series, so no legend; the last point carries its value; every point has a hover tooltip.
function renderTrend(points) {
  const box = $("#iv-trend");
  box.hidden = points.length < 2;
  if (points.length < 2) return;
  const ns = "http://www.w3.org/2000/svg";
  const W = 1000, H = 110, L = 28, R = 44, T = 10, B = 12;
  const x = (i) => L + (i * (W - L - R)) / (points.length - 1);
  const y = (v) => T + ((5 - v) * (H - T - B)) / 4;
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "trend-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Your overall score across ${points.length} sessions: ${points.map((p) => p.overall.toFixed(1)).join(", ")}, out of 5.`);
  const add = (tag, attrs, parent = svg) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); parent.append(n); return n; };
  for (const v of [1, 3, 5]) { // a recessive scale: three gridlines with their values
    add("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" });
    add("text", { x: L - 8, y: y(v) + 4, class: "axis", "text-anchor": "end" }).textContent = String(v);
  }
  add("polyline", { points: points.map((p, i) => `${x(i)},${y(p.overall)}`).join(" "), class: "line" });
  const tip = $("#trend-tip") || (() => { const t = el("div", "trend-tip"); t.id = "trend-tip"; t.hidden = true; box.append(t); return t; })();
  points.forEach((p, i) => {
    const g = add("g", { class: "pt", tabindex: 0 });
    add("circle", { cx: x(i), cy: y(p.overall), r: 14, class: "hit" }, g); // bigger than the dot, easy to hover
    add("circle", { cx: x(i), cy: y(p.overall), r: 4.5, class: "dot" }, g);
    const when = new Date(p.date || Date.now()).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const show = () => {
      tip.textContent = `${when} · ${(p.type[0] || "").toUpperCase()}${p.type.slice(1)}: ${p.overall.toFixed(1)} out of 5`;
      tip.hidden = false;
      tip.style.left = `${(x(i) / W) * 100}%`;
      tip.style.top = `${(y(p.overall) / H) * 100}%`;
    };
    g.addEventListener("pointerenter", show);
    g.addEventListener("focus", show);
    g.addEventListener("pointerleave", () => { tip.hidden = true; });
    g.addEventListener("blur", () => { tip.hidden = true; });
  });
  const last = points.at(-1);
  add("text", { x: x(points.length - 1) + 10, y: y(last.overall) + 4, class: "end-label" }).textContent = last.overall.toFixed(1);
  box.replaceChildren(svg, tip);
}

// "Up 0.6 since last time": this session against the one before it, for the same job.
function compareWithLast() {
  const now = sessionScores(iv);
  const past = (activeJob()?.interviews || []).filter((x) => x.id !== iv.sessionId && (x.date || 0) < (iv.date || Date.now())).map(sessionScores).filter(Boolean);
  const prev = past.at(-1);
  const box = $("#iv-compare");
  box.hidden = !(now && prev);
  if (!now || !prev) return;
  const d = Math.round((now.overall - prev.overall) * 10) / 10;
  const moves = RUBRIC.filter(([k]) => k in now.rubric && k in prev.rubric).map(([k, name]) => ({ name, d: Math.round((now.rubric[k] - prev.rubric[k]) * 10) / 10 })).sort((a, b) => b.d - a.d);
  const best = moves[0] || { d: 0 };
  const head = d > 0 ? `Up ${d.toFixed(1)} since last time` : d < 0 ? `Down ${Math.abs(d).toFixed(1)} since last time` : "Level with last time";
  box.textContent = `${head} (${prev.overall.toFixed(1)} → ${now.overall.toFixed(1)}).${best.d > 0 ? ` ${best.name} improved most.` : ""}`;
  box.classList.toggle("up", d > 0);
}

// Past interviews for the current job, on the interview setup screen.
function renderHistory() {
  const job = activeJob();
  const past = (job?.interviews || []).filter((x) => x.feedback.some(Boolean)).slice().reverse();
  $("#iv-history").hidden = past.length === 0;
  const points = past.slice().reverse().map(sessionScores).filter(Boolean).slice(-12);
  renderTrend(points);
  const first = points[0], latest = points.at(-1);
  $("#iv-trend-note").textContent = points.length >= 2 ? `${first.overall.toFixed(1)} → ${latest.overall.toFixed(1)} over ${points.length} sessions` : "";
  $("#iv-history-list").replaceChildren(...past.slice(0, 6).map((x) => {
    const scores = x.feedback.filter(Boolean);
    const avg = sessionScores(x)?.overall || 0; // the same rounding as the summary, so the numbers always match
    const b = el("button", "hist-row");
    b.type = "button";
    const when = new Date(x.date || Date.now()).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    b.append(el("span", "hist-date", when), el("span", "hist-what", `${x.type[0]?.toUpperCase() || ""}${x.type.slice(1)} · ${scores.length} of ${x.questions.length} answered`), el("span", "score-chip", avg.toFixed(1)));
    b.addEventListener("click", () => {
      Object.assign(iv, { questions: x.questions, answers: x.answers, feedback: x.feedback, followUps: x.followUps || [], delivery: x.delivery || [], times: x.times || [], tries: x.tries || [], clips: [], panel: x.panel || null, asks: x.asks || [], live: false, kept: [], pending: null, plan: "", retry: false, returnRoom: false, role: x.role, type: x.type, i: x.questions.length - 1, sessionId: x.id, date: x.date, finished: true });
      ivShow("summary", "forward", renderSummary);
    });
    return b;
  }));
}

// ---------- story bank ----------
const storyList = () => store?.stories || [];

// ---------- debrief after a real interview ----------
const debrief = { outcome: "mixed" };
const OUTCOME = { well: "Went well", mixed: "Mixed", tough: "Tough" };

function openDebrief() {
  ivShow("debrief", "forward", () => { $("#debrief-qs").value = ""; $("#debrief-notes").value = ""; setStatus("#debrief-status", ""); renderDebriefs(); });
}

async function saveDebrief(event) {
  event.preventDefault();
  const questions = $("#debrief-qs").value.split("\n").map((l) => l.replace(/^\s*[-•*\d.)]+\s*/, "").trim()).filter((l) => l.length > 5).slice(0, 20);
  if (!questions.length) return setStatus("#debrief-status", "Write at least one question they asked.", true);
  let job = activeJob();
  if (!job) { await saveNow(); job = activeJob(); }
  if (!job) return setStatus("#debrief-status", "Add the job at the front desk first, so the debrief has a home.", true);
  (job.debriefs ||= []).push({ id: newId(), date: Date.now(), questions, outcome: debrief.outcome, notes: $("#debrief-notes").value.trim() });
  await saveNow();
  $("#debrief-qs").value = "";
  $("#debrief-notes").value = "";
  setStatus("#debrief-status", "Saved. Practise those exact questions any time from the list.");
  renderDebriefs();
}

function renderDebriefs() {
  const list = (activeJob()?.debriefs || []).slice().reverse();
  $("#debrief-list").replaceChildren(...(list.length ? list.map((d) => {
    const row = el("div", "debrief-row");
    const when = new Date(d.date || Date.now()).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const head = el("p", "");
    head.append(el("b", "", when), document.createTextNode(` · ${d.questions.length} ${d.questions.length === 1 ? "question" : "questions"} · ${OUTCOME[d.outcome] || ""}`));
    const qs = el("ol");
    for (const q of d.questions.slice(0, 4)) qs.append(el("li", "", q));
    const go = el("button", "btn sm", "Practise these questions");
    go.type = "button";
    go.addEventListener("click", () => practiseDebrief(d));
    row.append(head, qs);
    if (d.notes) row.append(el("p", "dim small", d.notes));
    row.append(go);
    return row;
  }) : [el("p", "story-hint", "No debriefs yet. After each real interview, write down what they asked: those questions often come back, and practising them is the best use of your time.")]));
}

// The questions they really asked become a practice session (no AI needed to write them).
function practiseDebrief(d) {
  const questions = d.questions.map((q) => ({ question: q, kind: /design|implement|code|algorithm|system|architecture|sql|api/i.test(q) ? "technical" : "behavioral", testing: "A question from your real interview.", jd_link: "", evidence: [], outline: [], keywords: [] }));
  freshSession({ questions, role: activeJob()?.title || "", type: "mixed" });
  saveSoon();
  ivShow("question", "forward", renderQuestion);
}


// ---------- shared ----------
function update() {
  const ready = Boolean($("#resume").value.trim()) && Boolean($("#jd").value.trim());
  // Once both are in, every door is open, in any order.
  for (const go of ["fit", "interview", "bridge", "stories"]) for (const b of $$(`[data-go="${go}"]`)) { b.disabled = !ready; b.title = ready ? "" : "Add your resume and the job first"; }
  $("#go-interview").disabled = !ready;
  renderFound();
  updateHeadline();
  if (state.page === "hall") renderHall();
  if (state.page === "fit") $("#fit-stale").hidden = !state.fit || state.fitKey === fitKey();
  saveSoon();
}

async function loadSample() {
  const { resume, jd } = await call("sample");
  $("#resume").value = resume;
  $("#jd").value = jd;
  $("#job-source").hidden = true;
  state.jobSource = null;
  choose("data-job", "paste", jobViews);
  choose("data-resume", "upload", resumeViews);
  $("#file-name").textContent = "Sample resume";
  $("#file-detail").textContent = "A made-up junior engineer, with a made-up job";
  $("#drop").hidden = true;
  $("#file-card").hidden = false;
  setStatus("#resume-status", "");
  update();
}

// What the fit was checked against, so Prepd can tell when the resume or job changed since.
const fitKey = () => `${$("#resume").value.trim()}\u0000${$("#jd").value.trim()}`;

// Show the Fit page's "not checked yet" view or its results.
function fitView(which) {
  $("#fit-empty").hidden = which !== "empty";
  $("#fit-result").hidden = which !== "result";
  $("#fit-stale").hidden = !state.fit || state.fitKey === fitKey();
}

// Open Fit from anywhere. With no results yet (or `recheck` and the inputs changed) it runs the check right there.
function openFit({ recheck = false } = {}) {
  const run = !state.fit || (recheck && state.fitKey !== fitKey());
  go("fit", () => {
    fitView(run ? "empty" : "result");
    if (run) runFit();
    else { showTab("overview"); $$("#fit-stats [data-count], #fit-title [data-count]").forEach(countUp); }
    placeThumbs();
    focusHeading("#page-fit");
  });
}

async function runFit() {
  if (state.fitRunning) return;
  const resume = $("#resume").value;
  const jd = $("#jd").value;
  if (!resume.trim() || !jd.trim()) return setStatus("#fit-status", "Add your resume and the job first.", true);
  const provider = $("#provider").value;
  if (!provider) { $("#ai").open = true; return setStatus("#fit-status", "Pick an AI first.", true); }
  const label = $("#provider").selectedOptions[0]?.textContent || "the AI";
  state.fitRunning = true;
  $("#fit-run").disabled = true;
  setStatus("#fit-status", "");
  const stopThinking = think(provider === "mock" ? "Analyzing your fit" : `Asking ${label}`, provider === "mock" ? "" : "This usually takes about 15 seconds.");
  try {
    const fit = await call("analyzeFit", { resume, jd, provider });
    if (!fit.input_ok) return setStatus("#fit-status", fit.input_problem, true);
    state.fit = { ...fit, role: firstLine(jd) };
    state.fitKey = `${resume.trim()}\u0000${jd.trim()}`;
    saveSoon();
    renderFit();
    stopThinking();
    // Only reveal it if you're still on the Fit page: finishing never pulls you away from another page.
    if (state.page !== "fit") return;
    const reveal = () => { fitView("result"); showTab("overview"); placeThumbs(); focusHeading("#page-fit"); };
    transition(reveal).then(() => $$("#page-fit [data-count]").forEach(countUp));
  } catch (err) {
    setStatus("#fit-status", err.message, true);
  } finally {
    stopThinking();
    state.fitRunning = false;
    $("#fit-run").disabled = false;
    $("#fit-run").textContent = state.fit ? "Check again" : "Check my fit";
  }
}

// The "thinking" overlay: a spinning orb and the steps Prepd goes through. Returns a stop function.
const STEPS = ["Reading your resume", "Breaking the job into requirements", "Matching each one to your experience", "Checking every quote against your resume"];
function think(title, note, boxSel = "#thinking", steps = STEPS) {
  const box = $(boxSel);
  const step = box.querySelector(".thinking-step");
  box.querySelector(".thinking-title").textContent = title;
  box.hidden = false;
  let i = 0;
  const show = () => {
    step.textContent = `${steps[i % steps.length]}…${i === 0 && note ? ` ${note}` : ""}`;
    play(step);
    i++;
  };
  show();
  const timer = setInterval(show, 2800);
  let stopped = false;
  return () => { if (stopped) return; stopped = true; clearInterval(timer); box.hidden = true; };
}

const firstLine = (text) => (text.split("\n").map((l) => l.trim()).find(Boolean) || "").slice(0, 90);

// ---------- page 3: fit ----------
const STATUS_LABEL = { met: "Met", partial: "Partial", missing: "Missing" };
const TABS = ["overview", "reqs", "say", "resume"];

function showTab(name) {
  for (const t of TABS) {
    const tab = $(`[data-tab=${t}]`);
    const on = t === name;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    const panel = $(`#${tab.getAttribute("aria-controls")}`);
    panel.hidden = !on;
    if (on) { panel.scrollTop = 0; play(panel); }
  }
  placeThumbs();
}

// Arrow keys move between tabs, as screen-reader users expect.
function tabKeys(event) {
  const i = TABS.indexOf(event.target.dataset.tab);
  if (i < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (i + (event.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
  showTab(TABS[next]);
  $(`[data-tab=${TABS[next]}]`).focus();
  event.preventDefault();
}

function renderFit() {
  const f = state.fit;
  renderAts();
  renderRewrites();
  const toWork = f.counts.partial + f.counts.missing;
  $("#fit-kicker").textContent = f.role || "Fit analysis";
  const big = el("span", "", `${f.match_score ?? 0}%`);
  big.dataset.count = String(f.match_score ?? 0);
  big.dataset.suffix = "%";
  $("#fit-title").replaceChildren(
    big,
    document.createTextNode(" match."),
    el("br"),
    el("span", "soft", toWork === 0 ? "Nothing left to fix." : `${toWork} ${toWork === 1 ? "thing" : "things"} to work on.`),
  );
  $("#fit-summary").textContent = f.summary;

  // Overview: ring + counts.
  const stat = (value, text, color) => {
    const d = el("div", "stat");
    const s = el("span");
    const i = el("i");
    i.style.background = color;
    s.append(i, document.createTextNode(text));
    const b = el("b", "", String(value));
    b.dataset.count = String(value);
    d.append(b, s);
    return d;
  };
  const counts = el("div", "counts");
  counts.append(
    stat(f.counts.met, "met, with proof", "#8fe0a8"),
    stat(f.counts.partial, "partly shown", "#ffcf7a"),
    stat(f.counts.missing, "missing", "#ff8a80"),
  );
  $("#fit-stats").replaceChildren(ring(f.match_score ?? 0, `of ${f.requirements.length} requirements`), counts);

  // Requirements: native <details> rows, keyboard and screen-reader friendly for free.
  const groups = [
    ["Must have", f.requirements.filter((r) => r.importance === "must_have")],
    ["Nice to have", f.requirements.filter((r) => r.importance === "nice_to_have")],
  ].filter(([, items]) => items.length);
  let cascade = 0;
  $("#fit-reqs").replaceChildren(...groups.map(([name, items]) => {
    const g = el("div", "group");
    const list = el("div", "list");
    for (const r of items) {
      const d = el("details", "req cascade");
      d.style.setProperty("--i", String(cascade++));
      d.dataset.req = r.requirement;
      const s = el("summary");
      const what = el("span", "what");
      what.append(el("b", "", r.requirement), el("small", "", r.evidence[0] ? `“${r.evidence[0]}”` : "Nothing in your resume shows this yet."));
      s.append(what, el("span", `chip ${r.status}`, STATUS_LABEL[r.status]), chevron());
      const advice = el("p", "advice");
      advice.append(el("b", "", "In the interview: "), document.createTextNode(r.advice));
      d.append(s, advice);
      list.append(d);
    }
    g.append(el("h3", "", name), list);
    return g;
  }));

  renderLead(f);

  // What to say.
  $("#fit-points").replaceChildren(...f.talking_points.map((t, n) => {
    const li = el("li", "cascade");
    li.style.setProperty("--i", String(n));
    li.append(el("b", "", t.point), el("span", "", `For: ${t.why}`));
    if (t.evidence[0]) li.append(el("q", "", t.evidence[0]));
    return li;
  }));
  if (!f.talking_points.length) $("#fit-points").append(el("li", "", "No talking points could be backed by a line from your resume."));

  // Overview: the biggest gaps first (must-haves before nice-to-haves, missing before partial).
  const weight = (r) => (r.importance === "must_have" ? 0 : 2) + (r.status === "missing" ? 0 : 1);
  const gaps = f.requirements.filter((r) => r.status !== "met").sort((a, b) => weight(a) - weight(b)).slice(0, 3);
  $("#fit-gaps").replaceChildren(...(gaps.length ? gaps : [null]).map((r) => {
    const li = el("li");
    if (!r) return li.appendChild(el("span", "dim", "No gaps: every requirement is backed by your resume.")) && li;
    const b = el("button", "gap");
    b.type = "button";
    b.append(el("span", `chip ${r.status}`, STATUS_LABEL[r.status]), el("span", "", r.requirement), el("span", "go", "›"));
    b.setAttribute("aria-label", `${r.requirement}: ${STATUS_LABEL[r.status]}. Show in Requirements.`);
    b.addEventListener("click", () => {
      showTab("reqs");
      const row = $$("#fit-reqs .req").find((d) => d.dataset.req === r.requirement);
      if (row) { row.open = true; row.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" }); row.querySelector("summary").focus({ preventScroll: true }); }
    });
    li.append(b);
    return li;
  }));
}

// ---------- Fit: resume tab (ATS check + bullet rewrites) ----------
async function renderAts() {
  if (!state.fit) return;
  let out;
  try { out = await call("atsCheck", { resume: $("#resume").value, requirements: state.fit.requirements.map((r) => ({ requirement: r.requirement, importance: r.importance })) }); } catch { return; }
  $("#ats-score").textContent = out.total ? `${out.found} of ${out.total} key terms found (${out.percent}%)` : "No key terms to check";
  $("#ats-terms").replaceChildren(...out.terms.map((t) => el("span", `ats-term${t.found ? " found" : ""}`, `${t.found ? "✓ " : ""}${t.term}${!t.found && t.must ? " · must-have" : ""}`)));
}

function renderRewrites() {
  const list = state.fit?.rewrites || [];
  $("#rewrite-list").replaceChildren(...list.map((r, n) => {
    const li = el("li", "rewrite cascade");
    li.style.setProperty("--i", String(n));
    const now = el("p", "rw-new");
    now.append(...withPlaceholders(r.rewrite));
    const copy = el("button", "link small-link", "Copy");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try { await call("copyText", { text: r.rewrite }); copy.textContent = "Copied"; } catch { copy.textContent = "Couldn't copy"; }
      setTimeout(() => { copy.textContent = "Copy"; }, 1600);
    });
    const foot = el("div", "rw-foot");
    foot.append(el("span", "dim small", `Shows: ${r.why}`), copy);
    li.append(el("p", "rw-old", r.original), now, foot);
    return li;
  }));
  $("#rewrite-run").textContent = list.length ? "Suggest again" : "Suggest stronger bullets";
  play($("#rewrite-list"));
}

async function runRewrites() {
  const provider = $("#provider").value;
  const button = $("#rewrite-run");
  button.disabled = true;
  button.replaceChildren(el("span", "spin"), document.createTextNode("Rewriting…"));
  setStatus("#rewrite-status", "");
  try {
    const out = await call("rewriteBullets", { resume: $("#resume").value, jd: $("#jd").value, provider });
    state.fit.rewrites = out.rewrites;
    if (!out.rewrites.length) setStatus("#rewrite-status", "No rewrites passed the checks this time (each must quote a real line and add no new numbers). Try again.");
    else if (out.removed) setStatus("#rewrite-status", `${out.removed} ${out.removed === 1 ? "suggestion was" : "suggestions were"} dropped for adding facts that aren't in your resume.`);
    renderRewrites();
    saveSoon();
  } catch (err) {
    setStatus("#rewrite-status", err.message, true);
  } finally {
    button.disabled = false;
    if (button.querySelector(".spin")) button.textContent = state.fit?.rewrites?.length ? "Suggest again" : "Suggest stronger bullets";
  }
}

let ringCount = 0;
// The score ring, like an Apple Watch Activity ring. The number is also in the label for screen readers.
function ring(score, caption, centre = `${score}%`, under = "match") {
  const ns = "http://www.w3.org/2000/svg";
  const r = 72;
  const full = 2 * Math.PI * r;
  const wrap = el("div", "ring");
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `${score}% match, ${caption}`);
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 168 168");
  svg.setAttribute("aria-hidden", "true");
  const defs = document.createElementNS(ns, "defs");
  const grad = document.createElementNS(ns, "linearGradient");
  grad.id = `ring-grad-${++ringCount}`; // unique: a gradient inside a hidden page isn't drawn
  for (const [offset, color] of [["0%", "#ff5a1f"], ["100%", "#ffb27a"]]) {
    const stop = document.createElementNS(ns, "stop");
    stop.setAttribute("offset", offset);
    stop.setAttribute("stop-color", color);
    grad.append(stop);
  }
  defs.append(grad);
  const circle = (cls, stroke) => {
    const c = document.createElementNS(ns, "circle");
    for (const [k, v] of Object.entries({ cx: 84, cy: 84, r, fill: "none", stroke, "stroke-width": 16, "stroke-linecap": "round" })) c.setAttribute(k, String(v));
    if (cls) c.setAttribute("class", cls);
    return c;
  };
  const val = circle("val", `url(#${grad.id})`);
  val.setAttribute("stroke-dasharray", `${full} ${full}`);
  val.style.setProperty("--full", String(full));
  val.style.setProperty("--off", String(full * (1 - Math.max(0, Math.min(100, score)) / 100)));
  svg.append(defs, circle("", "rgba(255, 140, 60, 0.16)"), val);
  const label = el("div");
  label.append(el("b", "", centre), el("span", "", under));
  wrap.append(svg, label);
  return wrap;
}

function chevron() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "chev");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  for (const [k, v] of Object.entries({ d: "M9 6l6 6-6 6", fill: "none", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, v);
  svg.append(path);
  return svg;
}

// ---------- the front desk: one question at a time ----------
const DESK = ["resume", "job", "when"];
function desk(step) {
  state.desk = step;
  for (const q of $$("#page-setup .q")) { q.classList.toggle("on", q.dataset.q === step); q.classList.toggle("was", DESK.indexOf(q.dataset.q) < DESK.indexOf(step)); }
  $("#main").scrollTop = 0;
  if (step === "job") setTimeout(() => { if (state.desk === "job" && !$("#jd").value.trim() && !$("#job-paste").hidden) $("#jd").focus({ preventScroll: true }); }, 500);
  else setTimeout(() => { if (state.desk === step && state.page === "setup") $(`.q[data-q="${step}"] h1`).focus({ preventScroll: true }); }, 200);
}
// "Paste the job, or its link": one box for both. A lone link is fetched.
function jobNext() {
  const v = $("#jd").value.trim();
  if (!$("#job-link").hidden && ($("#job-url").value.trim() || !v)) return $("#link-form").requestSubmit();
  if (/^https?:\/\/\S+$/i.test(v)) {
    $("#jd").value = "";
    $("#job-url").value = v;
    choose("data-job", "link", jobViews);
    update();
    return $("#link-form").requestSubmit();
  }
  if (!v) return setStatus("#job-status", "Paste the job first. The whole post is best: more to practise with.", true);
  setStatus("#job-status", "");
  desk("when");
}

// ---------- the hallway: what's next ----------
const learned = () => Boolean(bridge.data?.lit?.length);
const hasCard = () => iv.finished && iv.feedback.some(Boolean);
function nextStop() {
  if (paused()) return ["Carry on with your interview", openInterview];
  if (when === "week" && !learned() && !hasCard()) return ["Next: learn the job", () => bridge.open()];
  return [hasCard() ? "Practise your interview again" : "Next: your interview", openInterview];
}
function renderHall() {
  const company = companyOf($("#jd").value), [label] = nextStop();
  $("#hall-title").textContent = state.back ? `Welcome back.${company ? ` ${company} is still down the hall.` : ""}` : "";
  $("#go-interview").textContent = label;
  $("#see-card").hidden = !hasCard();
  $("#after-open").hidden = !(activeJob()?.interviews || []).some((x) => x.finished);
  $("#get-voices").hidden = voice.have || state.gettingVoices === "off";
  const done = { interview: hasCard() || (activeJob()?.interviews || []).some((x) => x.finished), bridge: learned(), stories: myStories().length > 0 };
  const up = paused() || !(when === "week" && !learned() && !hasCard()) ? "interview" : "bridge";
  for (const b of $$("#plan [data-go]")) { b.classList.toggle("done", Boolean(done[b.dataset.go])); b.classList.toggle("next-up", b.dataset.go === up && !b.disabled); }
}
// The voices are a one-time download, and only if you ask for it.
async function getVoices() {
  const b = $("#get-voices");
  b.disabled = true;
  setStatus("#hall-status", "Getting their voices. About 320 MB, only this once. You can keep going meanwhile.");
  try { await voice.download(); setStatus("#hall-status", "They can talk now."); } catch (err) { setStatus("#hall-status", err.message, true); } finally { b.disabled = false; renderHall(); }
}
function renderMute() {
  $("#mute").textContent = !voice.have ? "Give them voices" : voice.muted ? "Turn voices on" : "Mute voices";
  $("#mute").setAttribute("aria-pressed", String(voice.muted));
}
// Ask in chat about whatever is in front of you.
function askHere() {
  const look = document.body.dataset.look, q = iv.questions[iv.i], fb = iv.feedback[iv.i];
  openChat(look === "fix" && q && fb ? `They asked “${q.question}” and my fix is “${fb.fix}”. How would I say that?` : look === "learn" && bridge.at >= 0 && bridge.data ? `Explain ${bridge.data.map.skills[bridge.at].name} to me like I'm new.` : "");
}

// ---------- wire up ----------
document.documentElement.dataset.platform = window.prepd.platform;
const OPEN = { fit: () => openFit(), interview: () => openInterview(), chat: () => openChat(), bridge: () => bridge.open(), stories: () => tell.visit(), setup: () => { desk($("#jd").value.trim() ? "job" : "resume"); go("setup"); } };
for (const b of $$("[data-go]")) b.addEventListener("click", () => (OPEN[b.dataset.go] || (() => go(b.dataset.go)))());
for (const b of $$("[data-resume]")) b.addEventListener("click", () => { choose("data-resume", b.dataset.resume, resumeViews); renderFound(); });
for (const b of $$("[data-job]")) b.addEventListener("click", () => choose("data-job", b.dataset.job, jobViews));
for (const b of $$("[data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab));
$("[role=tablist]").addEventListener("keydown", tabKeys);

// Upload: button, file picker, and drag and drop.
$("#choose").addEventListener("click", () => $("#file").click());
$("#replace").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", () => readFile($("#file").files[0]));
const drop = $("#drop");
for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add("over"); });
for (const type of ["dragleave", "drop"]) drop.addEventListener(type, () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); readFile(e.dataTransfer.files[0]); });
// A file dropped anywhere else must not make the window navigate to it.
for (const type of ["dragover", "drop"]) window.addEventListener(type, (e) => e.preventDefault());
$("#review").addEventListener("click", () => { choose("data-resume", "paste", resumeViews); renderFound(); $("#resume").focus(); });
$("#resume-next").addEventListener("click", () => desk("job"));
$("#job-next").addEventListener("click", jobNext);
for (const b of $$("[data-desk]")) b.addEventListener("click", () => desk(b.dataset.desk));

$("#resume").addEventListener("input", update);
$("#jd").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && $("#jd").dataset.size === "short") { e.preventDefault(); jobNext(); } });
$("#jd").addEventListener("input", () => { $("#job-source").hidden = true; state.jobSource = null; update(); });
$("#provider").addEventListener("change", providerChanged);
$("#link-form").addEventListener("submit", (e) => { $("#browser-card").classList.remove("done"); fetchJob(e); });
$("#browser-open").addEventListener("click", () => openBrowser());
$("#browser-use").addEventListener("click", useJob);
window.prepd.onJobPage(onJobPage);
$("#sample").addEventListener("click", () => loadSample().catch((e) => setStatus("#resume-status", e.message, true)));
$("#go-interview").addEventListener("click", () => nextStop()[1]());
$("#out").addEventListener("click", () => go("hall"));
$("#change-interview").addEventListener("click", openSetup);
$("#see-card").addEventListener("click", () => go("interview", () => ivShow("summary", "forward", renderSummary)));
$("#get-voices").addEventListener("click", getVoices);
$("#mute").addEventListener("click", () => { if (!voice.have) { go("hall", getVoices); return; } voice.mute(!voice.muted); });
voice.watch(renderMute);
const renderSounds = () => { $("#sounds").textContent = sound.off ? "Turn sounds on" : "Turn sounds off"; $("#sounds").setAttribute("aria-pressed", String(sound.off)); };
$("#sounds").addEventListener("click", () => sound.turn(sound.off));
sound.watch(renderSounds);
renderSounds();
voice.watch(() => { if (state.page === "hall") renderHall(); });
window.prepd.onSpeak((info) => { if (info.state === "downloading" && state.page === "hall") setStatus("#hall-status", `Getting their voices: ${info.progress}%. You can keep going meanwhile.`); });
$("#ask-here").addEventListener("click", askHere);
$("#local-go").addEventListener("click", localGo);
$("#invite").addEventListener("submit", (e) => { e.preventDefault(); useInvite(); });
$("#invite-drop").addEventListener("click", dropInvite);
$("#ai-close").addEventListener("click", () => { $("#ai").open = false; });
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if ($("#ai").open) $("#ai").open = false;
  else if (document.body.classList.contains("map")) $("#plan-open").click();
  else if (!rec.stream && !["desk", "hall"].includes(rooms.here())) go("hall");
});
$("#fit-run").addEventListener("click", runFit);
$("#fit-recheck").addEventListener("click", () => { fitView("empty"); runFit(); });
$("#fit-chat").addEventListener("click", () => openChat());
$("#rewrite-run").addEventListener("click", runRewrites);
$("#edit").addEventListener("click", OPEN.setup);
$("#model-pill").addEventListener("click", () => { $("#ai").open = true; placeRing(); freshLeft(); ($(".ai-opt[aria-checked=true]") || $(".ai-opt"))?.focus(); });
addEventListener("resize", placeRing);
// Mock interview
for (const b of $$("[data-ivtype]")) b.addEventListener("click", () => { iv.type = b.dataset.ivtype; ivSetOption("data-ivtype", iv.type); renderSetupNotes(); });
for (const b of $$("[data-outcome]")) b.addEventListener("click", () => { debrief.outcome = b.dataset.outcome; ivSetOption("data-outcome", debrief.outcome); });
$("#iv-debrief-open").addEventListener("click", openDebrief);
$("#debrief-back").addEventListener("click", () => go("hall"));
$("#debrief-form").addEventListener("submit", saveDebrief);
for (const b of $$("[data-ivcount]")) b.addEventListener("click", () => { iv.count = Number(b.dataset.ivcount); ivSetOption("data-ivcount", iv.count); renderSetupNotes(); });
$("#iv-start").addEventListener("click", startInterview);
for (const b of $$("[data-ivlevel]")) b.addEventListener("click", () => { iv.level = b.dataset.ivlevel; ivSetOption("data-ivlevel", iv.level); renderSetupNotes(); });
$("#iv-probe").addEventListener("change", () => { iv.probe = $("#iv-probe").checked; });
$("#iv-answer").addEventListener("input", updateWords);
$("#iv-answer").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !$("#iv-right").disabled) { e.preventDefault(); ivRight(); } });
$("#iv-left").addEventListener("click", () => { cancelRecording(); ivLeft(); });
$("#iv-speak").addEventListener("click", () => startRecording("iv"));
$("#iv-stop").addEventListener("click", stopRecording);
$("#iv-recorder").addEventListener("keydown", (e) => { if (e.key === "Escape") { cancelRecording(); setStatus("#iv-status", "Recording discarded."); } });
$("#iv-hints-toggle").addEventListener("click", () => { if (iv.questions[iv.i]?.surprise) iv.peek = !iv.peek; else iv.hideHints = !iv.hideHints; applyHints(); play($("#iv-hints-body")); });
window.prepd.onVoice(onVoice);
$("#iv-right").addEventListener("click", ivRight);
$("#iv-again").addEventListener("click", () => quickStart());
$("#iv-look").addEventListener("click", () => go("hall"));
$("#iv-save-card").addEventListener("click", () => saveCard());
$("#iv-type").addEventListener("click", () => { stopSpeaking(); setStatus("#iv-status", ""); sayMode("type"); $("#iv-answer").focus(); });
$("#iv-redo").addEventListener("click", () => { $("#iv-answer").value = ""; iv.delivery[iv.i] = []; iv.clips[iv.i] = []; startRecording("iv"); });
$("#iv-copy").addEventListener("click", copyReport);
$("#iv-export").addEventListener("click", exportReport);
$("#iv-hear").addEventListener("click", () => { if (voice.muted) voice.mute(false); speakQuestion($("#iv-q").textContent); });
$("#hello").append(...Array.from({ length: 14 }, () => el("i")));
$("#person").append(people.figure("maya", true));
$("#iv-mic-open").addEventListener("click", () => micCheck(openSetup));
$("#iv-mic-test").addEventListener("click", testMic);
$("#to-interview").addEventListener("click", openInterview);
// Coach chat
$("#chat-form").addEventListener("submit", (e) => { e.preventDefault(); sendChat($("#chat-input").value); });
$("#chat-input").addEventListener("input", chatInputChanged);
$("#chat-input").addEventListener("keydown", (e) => {
  // Enter sends, Shift+Enter makes a new line. Not while an input method is still composing a word.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!$("#chat-send").disabled) sendChat($("#chat-input").value); }
});
$("#chat-speak").addEventListener("click", () => startRecording("chat"));
$("#chat-stop").addEventListener("click", stopRecording);
$("#chat-recorder").addEventListener("keydown", (e) => { if (e.key === "Escape") { cancelRecording(); setStatus("#chat-status", "Recording discarded."); } });
$("#chat-new").addEventListener("click", newChat);
renderSetupNotes();

window.addEventListener("resize", placeThumbs);
document.fonts.ready.then(placeThumbs); // widths change once the system font is ready
placeThumbs();
$("#forget").addEventListener("click", forgetEverything);
$("#privacy").addEventListener("click", () => window.open("https://karthiksaraf.dev/prepd/privacy"));

// A newer Prepd: a quiet link at the top, only when there is one.
$("#newer").addEventListener("click", () => window.open("https://karthiksaraf.dev/prepd#get"));
const checkNewer = async () => { const { version } = await call("newerPrepd").catch(() => ({})); $("#newer").hidden = !version; if (version) $("#newer").title = `Prepd ${version} is ready`; };
checkNewer();
setInterval(checkNewer, 12 * 3600 * 1000); // for anyone who never quits it

// A note to us. It says exactly what goes with it, and what doesn't.
async function openNote() {
  setStatus("#note-status", "");
  $("#note-close").textContent = "Not now";
  $("#note-send").hidden = false;
  $("#note").showModal();
  $("#note-text").focus();
  const a = await call("aboutNote").catch(() => null);
  if (a) $("#note-about").textContent = `Sends what you write here, your Prepd and macOS versions (${a.app}, ${a.mac})${a.problem ? `, and the last error (${a.problem})` : ""}. Never your resume, job or answers.`;
}
for (const b of $$("[data-note]")) b.addEventListener("click", openNote);
$("#note-close").addEventListener("click", () => $("#note").close());
$("#note-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const send = $("#note-send");
  if (send.disabled) return;
  if ($("#note-text").value.trim().length < 3) { setStatus("#note-status", "Write a few words first.", true); return $("#note-text").focus(); }
  send.disabled = true;
  setStatus("#note-status", "Sending…");
  try {
    await call("sendNote", { text: $("#note-text").value, email: $("#note-email").value.trim() });
    $("#note-text").value = "";
    send.hidden = true;
    $("#note-close").textContent = "Close";
    setStatus("#note-status", "Sent. Thank you, a person will read it.");
    $("#note-close").focus();
  } catch (err) { setStatus("#note-status", err.message, true); }
  finally { send.disabled = false; }
});
addEventListener("beforeunload", () => { if (store && saveTimer) { capture(); call("saveData", { json: JSON.stringify(store) }); } });
// flow.js (loaded next) starts the app, once everything both files need exists.
