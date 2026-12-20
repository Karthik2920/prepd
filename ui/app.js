// The window's code. It reaches the engine only through window.prepd (see preload.cjs).
// All AI and web text is shown with textContent, never as HTML, so it can't inject markup or scripts.
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const state = { page: "resume", fit: null, busy: false };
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
  if (calm() || !to) return void (node.textContent = `${to}${suffix}`);
  const start = performance.now();
  const ms = 1200;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / ms);
    node.textContent = `${Math.round(to * (1 - Math.pow(1 - t, 3)))}${suffix}`;
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- pages ----------
const ORDER = ["resume", "job", "fit"];

function go(page, after) {
  const from = state.page;
  const swap = () => {
    state.page = page;
    for (const p of $$(".page")) p.hidden = p.id !== `page-${page}`;
    for (const b of $$("[data-go]")) {
      if (b.dataset.go === page) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    $("#main").scrollTop = 0;
    placeThumbs();
    $(`#page-${page} h1`).focus({ preventScroll: true }); // screen readers announce the new page
    if (after) after();
  };
  // Slide forward or back, like turning pages. The browser animates between the two snapshots.
  document.documentElement.dataset.dir = ORDER.indexOf(page) < ORDER.indexOf(from) ? "back" : "forward";
  if (page !== from && document.startViewTransition && !calm()) document.startViewTransition(swap);
  else swap();
}

// ---------- AI model picker ----------
async function loadProviders() {
  let providers = [];
  try {
    providers = await call("detectProviders");
  } catch {
    // leave empty
  }
  const ready = providers.filter((p) => p.installed && p.signedIn);
  $("#provider").replaceChildren(...ready.map((p) => {
    const opt = el("option", "", p.id === "mock" ? "Mock (no AI)" : p.label);
    opt.value = p.id;
    return opt;
  }));
  const real = ready.find((p) => p.id !== "mock"); // prefer a real AI when one is signed in
  if (real) $("#provider").value = real.id;
  $("#model-dot").classList.toggle("ready", ready.length > 0);
  update();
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
    setStatus("#resume-status", "Check the text if your resume has columns or tables: PDFs sometimes mix up the order.");
  } catch (err) {
    setStatus("#resume-status", err.message, true);
  } finally {
    $("#file").value = ""; // allow picking the same file again
    update();
  }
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

// ---------- shared ----------
function update() {
  $("#resume-count").textContent = $("#resume").value.length.toLocaleString("en-US");
  $("#jd-count").textContent = $("#jd").value.length.toLocaleString("en-US");
  const hasResume = Boolean($("#resume").value.trim());
  const hasJob = Boolean($("#jd").value.trim());
  $("#to-job").disabled = !hasResume;
  $("#analyze").disabled = state.busy || !hasResume || !hasJob || !$("#provider").value;
}

async function loadSample() {
  const { resume, jd } = await call("sample");
  $("#resume").value = resume;
  $("#jd").value = jd;
  $("#job-source").hidden = true;
  resetUpload();
  choose("data-resume", "paste", resumeViews);
  choose("data-job", "paste", jobViews);
  setStatus("#resume-status", "Sample loaded: a made-up junior engineer and a platform role. The job is filled in too.");
  update();
}

async function analyze() {
  if (!$("#resume").value.trim()) return go("resume");
  const provider = $("#provider").value;
  const label = $("#provider").selectedOptions[0]?.textContent || "the AI";
  const button = $("#analyze");
  state.busy = true;
  button.setAttribute("aria-busy", "true");
  button.replaceChildren(el("span", "spin"), document.createTextNode("Analyzing…"));
  button.disabled = true;
  setStatus("#job-status", "");
  const stopThinking = think(provider === "mock" ? "Analyzing your fit" : `Asking ${label}`, provider === "mock" ? "" : "This usually takes about 15 seconds.");
  try {
    const fit = await call("analyzeFit", { resume: $("#resume").value, jd: $("#jd").value, provider });
    if (!fit.input_ok) return setStatus("#job-status", fit.input_problem, true);
    state.fit = { ...fit, role: firstLine($("#jd").value) };
    renderFit();
    $("[data-go=fit]").disabled = false;
    stopThinking();
    go("fit", () => { showTab("overview"); $$("#page-fit [data-count]").forEach(countUp); });
  } catch (err) {
    setStatus("#job-status", err.message, true);
  } finally {
    stopThinking();
    state.busy = false;
    button.removeAttribute("aria-busy");
    button.textContent = "Analyze my fit";
    update();
  }
}

// The "thinking" overlay: a spinning orb and the steps Prepd goes through. Returns a stop function.
const STEPS = ["Reading your resume", "Breaking the job into requirements", "Matching each one to your experience", "Checking every quote against your resume"];
function think(title, note) {
  const box = $("#thinking");
  const step = $("#thinking-step");
  $("#thinking-title").textContent = title;
  box.hidden = false;
  let i = 0;
  const show = () => {
    step.textContent = `${STEPS[i % STEPS.length]}…${i === 0 && note ? ` ${note}` : ""}`;
    play(step);
    i++;
  };
  show();
  const timer = setInterval(show, 2800);
  return () => { clearInterval(timer); box.hidden = true; };
}

const firstLine = (text) => (text.split("\n").map((l) => l.trim()).find(Boolean) || "").slice(0, 90);

// ---------- page 3: fit ----------
const STATUS_LABEL = { met: "Met", partial: "Partial", missing: "Missing" };
const TABS = ["overview", "reqs", "say"];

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
    stat(f.counts.met, "met, with proof", "#32d74b"),
    stat(f.counts.partial, "partly shown", "#ffb340"),
    stat(f.counts.missing, "missing", "#ff6961"),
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

// The score ring, like an Apple Watch Activity ring. The number is also in the label for screen readers.
function ring(score, caption) {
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
  grad.id = "ring-grad";
  for (const [offset, color] of [["0%", "#5e5ce6"], ["100%", "#ff375f"]]) {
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
  const val = circle("val", "url(#ring-grad)");
  val.setAttribute("stroke-dasharray", `${full} ${full}`);
  val.style.setProperty("--full", String(full));
  val.style.setProperty("--off", String(full * (1 - Math.max(0, Math.min(100, score)) / 100)));
  svg.append(defs, circle("", "rgba(94, 92, 230, 0.24)"), val);
  const label = el("div");
  label.append(el("b", "", `${score}%`), el("span", "", "match"));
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

// ---------- wire up ----------
document.documentElement.dataset.platform = window.prepd.platform;
for (const b of $$("[data-go]")) b.addEventListener("click", () => go(b.dataset.go));
for (const b of $$("[data-resume]")) b.addEventListener("click", () => choose("data-resume", b.dataset.resume, resumeViews));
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
$("#review").addEventListener("click", () => { choose("data-resume", "paste", resumeViews); $("#resume").focus(); });

$("#resume").addEventListener("input", update);
$("#jd").addEventListener("input", () => { $("#job-source").hidden = true; update(); });
$("#provider").addEventListener("change", update);
$("#link-form").addEventListener("submit", (e) => { $("#browser-card").classList.remove("done"); fetchJob(e); });
$("#browser-open").addEventListener("click", () => openBrowser());
$("#browser-use").addEventListener("click", useJob);
window.prepd.onJobPage(onJobPage);
$("#sample").addEventListener("click", () => loadSample().catch((e) => setStatus("#resume-status", e.message, true)));
$("#to-job").addEventListener("click", () => go("job"));
$("#back-resume").addEventListener("click", () => go("resume"));
$("#analyze").addEventListener("click", analyze);
$("#edit").addEventListener("click", () => go("resume"));
window.addEventListener("resize", placeThumbs);
document.fonts.ready.then(placeThumbs); // widths change once the system font is ready
placeThumbs();
loadProviders();
