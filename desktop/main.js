// Electron main process: the only part of the app with full access to the computer.
// It opens the window, and runs the engine when the window asks through the bridge.
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, session, shell } from "electron";
import { tmpdir } from "node:os";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectProviders } from "../engine/ai.js";
import { analyzeFit, generateQuestions, followUp, getFeedback, rewriteBullets, buildPitch, questionsToAsk, chat } from "../engine/coach.js";
import { panel, surprise } from "../engine/room.js";
import { bridgeMap, bridgeLesson, bridgeCheck } from "../engine/bridge.js";
import { atsCheck } from "../engine/ats.js";
import { SAMPLE_RESUME, SAMPLE_JD } from "../engine/sample.js";
import { extractResumeText } from "../engine/extract/resume-file.js";
import { fetchJobPosting } from "../engine/extract/job-page.js";
import { openJobPage, captureJobPage, closeJobPage, onJobPageChange } from "./job-browser.js";
import { micAccess, prepareVoice, transcribeAudio, onVoiceChange, stopVoice } from "./voice.js";
import { readStore, writeStore, deleteStore } from "../engine/store.js";
import { matchStories, stepsCovered } from "../engine/stories.js";
import { storyIdeas, shapeStory } from "../engine/tell.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(here, "..", "ui");
const UI_URL = pathToFileURL(UI_DIR).href;

// ---------- export a report ----------
// The user picks where to save. Markdown is written as is; a PDF is drawn from the same text in a
// hidden window with scripts off, so the report can't run anything, then printed to PDF.
const escapeHtml = (t) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function markdownToHtml(md) {
  return md.split("\n").map((line) => {
    const t = escapeHtml(line);
    if (line.startsWith("# ")) return `<h1>${t.slice(2)}</h1>`;
    if (line.startsWith("## ")) return `<h2>${t.slice(3)}</h2>`;
    if (line.startsWith("- ")) return `<li>${t.slice(2)}</li>`;
    return t.trim() ? `<p>${t.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</p>` : "";
  }).join("\n");
}
async function exportReport({ text, name }) {
  text = String(text || "").slice(0, 300_000);
  const safeName = String(name || "Prepd report").replace(/[^\w .-]/g, "").slice(0, 80) || "Prepd report";
  // The smoke test can't click a save dialog: it writes to a temporary file instead.
  const { canceled, filePath } = process.env.PREPD_SMOKE === "1"
    ? { canceled: false, filePath: path.join(tmpdir(), `prepd-smoke-report.${name === "md" ? "md" : "pdf"}`) }
    : await dialog.showSaveDialog(mainWindow, {
      title: "Save interview report", defaultPath: path.join(app.getPath("documents"), `${safeName}.pdf`),
      filters: [{ name: "PDF", extensions: ["pdf"] }, { name: "Markdown", extensions: ["md"] }],
    });
  if (canceled || !filePath) return { saved: false };
  if (filePath.toLowerCase().endsWith(".md")) {
    await writeFile(filePath, text, "utf8");
  } else {
    const html = `<!DOCTYPE html><meta charset="utf-8"><style>body{font:14px/1.55 -apple-system,system-ui,sans-serif;color:#23140b;margin:48px;max-width:720px}
      h1{font-size:24px;margin:0 0 8px}h2{font-size:17px;margin:28px 0 6px;color:#c2410c}p{margin:4px 0}li{margin:2px 0 2px 18px}</style>${markdownToHtml(text)}`;
    const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      await writeFile(filePath, await win.webContents.printToPDF({ pageSize: "A4", printBackground: true }));
    } finally {
      win.destroy();
    }
  }
  return { saved: true, file: path.basename(filePath), ...(process.env.PREPD_SMOKE === "1" ? { path: filePath } : {}) };
}

// Saved work lives in one file in the app's private folder. The smoke test uses a throwaway file,
// so testing never touches the user's real data.
const dataFile = () => (SMOKE ? path.join(tmpdir(), `prepd-smoke-${process.pid}.json`) : path.join(app.getPath("userData"), "prepd-data.json"));
let saving = Promise.resolve(); // one write at a time, in order
const saveData = (json) => (saving = saving.catch(() => {}).then(() => writeStore(dataFile(), JSON.parse(json)).then(() => true)));

// Everything the window is allowed to ask for. Nothing else exists on the other side.
const API = {
  detectProviders: () => detectProviders(),
  sample: () => ({ resume: SAMPLE_RESUME, jd: SAMPLE_JD }),
  // The window sends the file's bytes (only what the user picked), never a path on disk.
  readResumeFile: ({ name, bytes }) => extractResumeText({ name, bytes }),
  fetchJob: ({ url }) => fetchJobPosting(url, (href, options) => net.fetch(href, options)),
  // Sites that need a sign-in (LinkedIn): open in Prepd's browser, then read the page the user sees.
  openJobPage,
  captureJobPage: () => captureJobPage(),
  closeJobPage: () => closeJobPage(),
  // Copy report: written by the main process, so the page needs no clipboard permission.
  copyText: ({ text }) => { clipboard.writeText(String(text || "").slice(0, 200_000)); return true; },
  exportReport,
  // Voice answers: speech becomes text on this computer, in a background process.
  micAccess: () => micAccess(),
  prepareVoice: () => prepareVoice(),
  transcribe: ({ audio }) => transcribeAudio({ audio }),
  // Saved work: the window sends the whole store as JSON text; the engine cleans it before writing.
  loadData: () => readStore(dataFile()),
  saveData: ({ json }) => {
    if (typeof json !== "string" || json.length > 9_000_000) throw Object.assign(new Error("Couldn't save."), { code: "bad_input" });
    return saveData(json);
  },
  // Which saved stories fit a question: word overlap in code, no AI.
  matchStories: ({ question, keywords, stories }) => matchStories(question, keywords, stories),
  forgetData: () => (saving = saving.catch(() => {}).then(() => deleteStore(dataFile())).then(() => true)),
  analyzeFit,
  generateQuestions,
  followUp,
  getFeedback,
  rewriteBullets,
  buildPitch,
  questionsToAsk,
  panel,
  surprise,
  bridgeMap,
  bridgeLesson,
  bridgeCheck,
  storyIdeas,
  shapeStory,
  stepsCovered: async ({ steps, said }) => ({ covered: stepsCovered(steps, said) }),
  // ATS keyword check: plain code, no AI.
  atsCheck: ({ resume, requirements }) => atsCheck(String(resume || ""), Array.isArray(requirements) ? requirements.slice(0, 20) : []),
  chat,
};

// Keep only plain values from the window's input. `provider` must be a name like "claude",
// never an object, so the window can't hand the engine something that pretends to be a provider.
function plainInput(input) {
  if (!input || typeof input !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (["string", "number", "boolean"].includes(typeof v) || Array.isArray(v)) out[k] = v;
    else if (k === "bytes" && v instanceof Uint8Array) out[k] = v; // a file the user chose (size is checked by the reader)
    else if (k === "audio" && v instanceof Float32Array) out[k] = v; // a voice recording (length is checked by the transcriber)
  }
  if (typeof out.provider !== "string") delete out.provider;
  return out;
}

for (const [name, fn] of Object.entries(API)) {
  ipcMain.handle(`prepd:${name}`, async (event, input) => {
    // Only our own page may call in.
    if (!String(event.senderFrame?.url || "").startsWith(UI_URL)) return { ok: false, error: { code: "failed", message: "Not allowed." } };
    try {
      return { ok: true, data: await fn(plainInput(input)) };
    } catch (err) {
      // The window gets a short code and message; the details stay in this process's log.
      console.error(`[${name}]`, err.code || "", err.message, err.detail || "");
      const known = typeof err.code === "string";
      return { ok: false, error: { code: known ? err.code : "failed", message: known ? err.message : "Something went wrong. Please try again." } };
    }
  });
}

const SMOKE = process.env.PREPD_SMOKE === "1"; // automated check: see runSmokeTest below

// In the automated check, a spoken WAV file (made with macOS's `say`) stands in for the microphone.
const SMOKE_VOICE = SMOKE && process.platform === "darwin" ? path.join(tmpdir(), `prepd-smoke-voice-${process.pid}.wav`) : "";
if (SMOKE_VOICE) {
  const { execFileSync } = await import("node:child_process");
  execFileSync("say", ["-o", SMOKE_VOICE, "--data-format=LEI16@16000", "I designed REST APIs in Flask for the mobile team, and I wrote automated tests for every endpoint."]);
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
  app.commandLine.appendSwitch("disable-features", "AudioServiceOutOfProcess,AudioServiceSandbox"); // lets the fake mic read the file (tests only)
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-file-for-fake-audio-capture", `${SMOKE_VOICE}%noloop`);
}

let mainWindow = null;
// Tell the app window what Prepd's browser is doing (loading, waiting, found a job, closed).
onJobPageChange((info) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("prepd:job-page", info);
});
onVoiceChange((info) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("prepd:voice", info);
});

function createWindow() {
  const mac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    title: "Prepd",
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0d0806" : "#fbf6f0",
    // On Mac the window buttons sit inside our own glass top bar, like Apple's apps.
    ...(mac ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 } } : {}),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true, // the page and the bridge live in separate JavaScript worlds
      sandbox: true,          // the page runs like a browser tab: no Node, no files
      nodeIntegration: false,
    },
  });
  if (!SMOKE) win.once("ready-to-show", () => win.show());

  // Never navigate away from our page or open new windows. Web links open in the browser.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });

  win.loadFile(path.join(UI_DIR, "index.html"));
  if (SMOKE && process.env.PREPD_FLOW) import("./smoke-flow.js").then((m) => m.runFlowTest(win, app, process.env.PREPD_FLOW));
  else if (SMOKE) runSmokeTest(win);
  mainWindow = win;
  win.on("closed", () => closeJobPage());
  return win;
}

app.whenReady().then(() => {
  // No camera, microphone, location or notifications for now. (The Practice Room in v1.5 will ask for the mic.)
  // The only permission Prepd's page gets is the microphone, for voice answers, and only from our own page.
  const micOnly = (permission, details, url) =>
    permission === "media" && String(url || "").startsWith(UI_URL) && (!details?.mediaTypes || details.mediaTypes.every((t) => t === "audio"));
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => callback(micOnly(permission, details, details?.requestingUrl || wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin, details) => micOnly(permission, details, details?.requestingUrl || origin));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", () => stopVoice());

// `npm run smoke`: drives the real window with the mock provider: loads the sample, runs a fit
// analysis, and saves screenshots of both screens in light and dark. Proves window + bridge + engine work.
function runSmokeTest(win) {
  // Page errors are printed, so a failing check says why.
  win.webContents.on("console-message", (details) => { if (details.level === "error" || details.level === 3) console.log("PAGE ERROR:", details.message); });
  win.webContents.once("did-finish-load", async () => {
    const js = (code) => win.webContents.executeJavaScript(code);
    const dir = path.join(tmpdir(), "prepd-shots");
    const shot = async (name) => {
      await new Promise((r) => setTimeout(r, 1100)); // let the entrance animations finish
      const file = path.join(dir, `${name}.png`);
      await writeFile(file, (await win.webContents.capturePage()).toPNG());
      return file;
    };
    try {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(dir, { recursive: true });
      await deleteStore(dataFile()); // start the run with nothing saved
      await waitFor(() => js(`document.querySelector("#provider option[value=mock]") !== null`));
      await shot("0-setup-empty");
      // Pick the built-in practice AI the way the page does it: through the hidden select.
      await js(`{ const p = document.querySelector("#provider"); p.value = "mock"; p.dispatchEvent(new Event("change")); } 1`);
      // Upload the real .docx test file through the page's own file input, like a user would.
      const { readFile } = await import("node:fs/promises");
      const docx = (await readFile(path.join(here, "..", "test", "fixtures", "resume.docx"))).toString("base64");
      await js(`(() => {
        const bytes = Uint8Array.from(atob("${docx}"), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], "Alex_Morgan_Resume.docx"));
        const input = document.querySelector("#file");
        input.files = dt.files;
        input.dispatchEvent(new Event("change"));
        return 1;
      })()`);
      await waitFor(() => js(`!document.querySelector("#file-card").hidden`));
      console.log("SMOKE upload:", await js(`document.querySelector("#file-detail").textContent`));
      await js(`document.querySelector("#sample").click(); 1`); // fills the job too
      await waitFor(() => js(`document.querySelector("#jd").value.length > 100`));
      // With a resume and a job in, every feature opens right away, in any order.
      console.log("SMOKE open features:", await js(`["fit", "interview", "chat"].map(p => p + (document.querySelector("[data-go=" + p + "]").disabled ? " locked" : " open")).join(", ")
        + " | setup: " + ["#go-chat", "#go-interview", "#analyze"].map(s => document.querySelector(s).textContent.trim() + (document.querySelector(s).disabled ? " (off)" : "")).join(", ")
        + " | headline: " + document.querySelector("#setup-title").textContent + " | AI cards: " + [...document.querySelectorAll(".ai-opt")].map(b => b.querySelector("b").textContent + (b.getAttribute("aria-checked") === "true" ? "*" : "")).join(", ")`));
      await js(`document.querySelector(".ai-opt[data-ai=ollama]").click(); 1`);
      console.log("SMOKE local AI card:", await js(`document.querySelector(".ai-opt[data-ai=ollama] small").textContent + " || " + document.querySelector("#ai-status").textContent + " || still using: " + document.querySelector("#provider").value`));
      await shot("1-setup-ready");
      await js(`document.querySelector("[data-job=link]").click(); 1`);
      await shot("2-setup-job-link");
      await js(`document.querySelector("[data-job=paste]").click(); 1`);
      for (const theme of ["dark"]) {
        await js(`document.querySelector("#analyze").click(); 1`);
        await waitFor(() => js(`!document.querySelector("#fit-result").hidden && document.querySelector("#fit-title").textContent.length > 0`));
        await new Promise((r) => setTimeout(r, 1200)); // let the ring and numbers finish
        await shot(`3-fit-overview-${theme}`);
        await js(`document.querySelector("[data-tab=reqs]").click(); 1`);
        await shot(`4-fit-requirements-${theme}`);
        await js(`document.querySelector("[data-tab=say]").click(); 1`);
        await shot(`5-fit-say-${theme}`);
        await js(`document.querySelector("[data-tab=resume]").click(); 1`);
        await waitFor(() => js(`document.querySelector("#ats-score").textContent.length > 0`));
        await js(`document.querySelector("#rewrite-run").click(); 1`);
        await waitFor(() => js(`document.querySelectorAll(".rewrite").length > 0 || document.querySelector("#rewrite-status").textContent.length > 0`));
        console.log("SMOKE resume tab:", await js(`document.querySelector("#ats-score").textContent + " | missing: " + [...document.querySelectorAll(".ats-term:not(.found)")].map(t => t.textContent).slice(0, 5).join(", ") + " | rewrites: " + document.querySelectorAll(".rewrite").length + " " + document.querySelector("#rewrite-status").textContent`));
        await shot(`5b-fit-resume-${theme}`);
      }
      // Change the resume after the check: Fit says so, and changing it back clears the notice.
      await js(`{ const r = document.querySelector("#resume"); r.value += " Extra"; r.dispatchEvent(new Event("input")); document.querySelector("[data-go=fit]").click(); } 1`);
      await new Promise((r) => setTimeout(r, 600));
      const staleShown = await js(`!document.querySelector("#fit-stale").hidden`);
      await js(`{ const r = document.querySelector("#resume"); r.value = r.value.replace(/ Extra$/, ""); r.dispatchEvent(new Event("input")); } 1`);
      console.log("SMOKE stale fit notice:", staleShown, "→ after undo:", await js(`!document.querySelector("#fit-stale").hidden`));
      // PREPD_PART=1 runs the interview half and 2 the rest, so they can run side by side. Unset runs both.
      const part = process.env.PREPD_PART || "";
      if (part !== "2") {
      // Mock interview: 3 questions, answer one, skip one, answer one, then the summary.
      nativeTheme.themeSource = "light";
      await js(`document.querySelector("#to-interview").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#page-interview").hidden`));
      await js(`document.querySelector("[data-ivcount='3']").click(); 1`);
      await shot("8-interview-setup-light");
      await js(`document.querySelector("#iv-start").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-question").hidden && document.querySelector("#iv-q").textContent.length > 0`));
      const answer = "At my internship there was a login bug affecting users. I reproduced it, found that bad input was not validated, added input validation and a regression test, and it stopped happening.";
      await js(`{ const a = document.querySelector("#iv-answer"); a.value = ${JSON.stringify(answer)}; a.dispatchEvent(new Event("input")); } 1`);
      await shot("9-interview-question-light");
      await js(`document.querySelector("#iv-right").click(); 1`);
      // The interviewer probes the answer; reply, then get feedback on the whole exchange.
      await waitFor(() => js(`!document.querySelector("#iv-follow").hidden`));
      await new Promise((r) => setTimeout(r, 900));
      await shot("9d-interview-follow-up-light");
      await js(`{ const a = document.querySelector("#iv-answer"); a.value = "I owned the fix end to end. Support tickets about logins dropped by 35% within a week."; a.dispatchEvent(new Event("input")); document.querySelector("#iv-right").click(); } 1`);
      await waitFor(() => js(`!document.querySelector("#iv-feedback-view").hidden`));
      console.log("SMOKE follow-up:", await js(`document.querySelector("#iv-follow-q").textContent + " || in feedback: " + (document.querySelector(".follow-note")?.textContent || "none") + " || number warning: " + (document.querySelector("#iv-warn").hidden ? "none" : document.querySelector("#iv-warn").textContent)`));
      await shot("10-interview-feedback-light");
      nativeTheme.themeSource = "dark";
      await shot("10-interview-feedback-dark");
      nativeTheme.themeSource = "light";
      await js(`document.querySelector("#iv-right").click(); 1`); // next question
      await waitFor(() => js(`!document.querySelector("#iv-answer-view").hidden && document.querySelector("#iv-kicker").textContent.startsWith("Question 2")`));
      await js(`document.querySelector("#iv-left").click(); 1`); // skip
      await waitFor(() => js(`document.querySelector("#iv-kicker").textContent.startsWith("Question 3")`));
      if (SMOKE_VOICE) {
        // Answer question 3 by voice: press Speak, let the fake microphone play, press Stop.
        await js(`document.querySelector("#iv-speak").click(); 1`);
        await waitFor(() => js(`!document.querySelector("#iv-recorder").hidden`));
        await new Promise((r) => setTimeout(r, 4000));
        await shot("9b-interview-recording-light");
        await new Promise((r) => setTimeout(r, 4500));
        await js(`document.querySelector("#iv-stop").click(); 1`);
        await waitFor(() => js(`document.querySelector("#iv-recorder").hidden`), 180_000); // first run downloads the model
        console.log("SMOKE voice:", await js(`document.querySelector("#iv-status").textContent + " || " + document.querySelector("#iv-answer").value`));
        await shot("9c-interview-after-voice-light");
        await js(`document.querySelector("#iv-right").click(); 1`);
        await waitFor(() => js(`!document.querySelector("#iv-follow").hidden`));
        await js(`document.querySelector("#iv-left").click(); 1`); // skip the follow-up this time
        await waitFor(() => js(`!document.querySelector("#iv-feedback-view").hidden && document.querySelector(".delivery") !== null`));
        console.log("SMOKE delivery:", await js(`[...document.querySelectorAll(".dchip")].map(c => c.textContent).join(" | ") + " || notes: " + [...document.querySelectorAll(".delivery li")].map(l => l.textContent).join(" / ")`));
        await new Promise((r) => setTimeout(r, 1000));
        await shot("10b-interview-delivery-light");
      } else {
        await js(`{ const a = document.querySelector("#iv-answer"); a.value = ${JSON.stringify(answer + " It took two days and I shipped the fix with a test.")}; a.dispatchEvent(new Event("input")); document.querySelector("#iv-right").click(); } 1`);
        await waitFor(() => js(`!document.querySelector("#iv-follow").hidden`));
        await js(`document.querySelector("#iv-left").click(); 1`); // skip the follow-up this time
      }
      await waitFor(() => js(`!document.querySelector("#iv-feedback-view").hidden`));
      await js(`document.querySelector("#iv-right").click(); 1`); // see summary
      await waitFor(() => js(`!document.querySelector("#iv-summary").hidden`));
      await new Promise((r) => setTimeout(r, 1300));
      await shot("11-interview-summary-light");
      nativeTheme.themeSource = "dark";
      await shot("11-interview-summary-dark");
      console.log("SMOKE interview:", await js(`document.querySelector("#iv-sum-title").textContent + " | " + [...document.querySelectorAll(".score-chip")].map(c => c.textContent).join(", ")`));
      const saved = String((await clipboard.readText()) ?? ""); // put the user's clipboard back afterwards
      await js(`document.querySelector("#iv-copy").click(); 1`);
      await new Promise((r) => setTimeout(r, 500));
      console.log("SMOKE copy:", await js(`document.querySelector("#iv-copy-status").textContent`), "|", String(await clipboard.readText()).split("\n")[0]);
      clipboard.writeText(saved);
      // Save the report as a PDF (the smoke run writes to a temporary file instead of asking where).
      await js(`document.querySelector("#iv-export").click(); 1`);
      await waitFor(() => js(`document.querySelector("#iv-copy-status").textContent.startsWith("Saved")`), 30_000);
      const { stat, readFile: readBytes } = await import("node:fs/promises");
      const pdf = path.join(tmpdir(), "prepd-smoke-report.pdf");
      console.log("SMOKE export:", await js(`document.querySelector("#iv-copy-status").textContent`), `${(await stat(pdf)).size} bytes, starts ${(await readBytes(pdf)).subarray(0, 5).toString()}`);

      // Stories: tell one (typed here), answer one short question, and it should then fit a later question.
      await js(`document.querySelector("#iv-take .story-rows .link").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-story").hidden && document.querySelectorAll("#tell-body .starter").length === 3`));
      await js(`document.querySelector("#tell-body .starter").click(); document.querySelector("#story-type").click();
        document.querySelector("#story-text").value = "Dispatchers scheduled delivery routes by hand. I built a Python service that matched delivery routes to drivers and tested every endpoint."; document.querySelector("#story-done").click(); 1`);
      await waitFor(() => js(`document.querySelector("#tell-title").textContent.includes("How did it end?")`));
      await js(`document.querySelector("#story-type").click(); document.querySelector("#story-text").value = "Manual scheduling time fell 40%."; document.querySelector("#story-done").click(); 1`);
      await waitFor(() => js(`document.querySelector("#tell-body .chain") !== null && document.querySelector(".tell-card") !== null`));
      console.log("SMOKE story saved:", await js(`document.querySelector("#tell-title").textContent + " | " + document.querySelector("#tell-body .chain").textContent`));
      await shot("12a-stories");
      await js(`[...document.querySelectorAll("#tell-actions .btn")].at(-1).click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-summary").hidden`));
      await new Promise((r) => setTimeout(r, 800));

      // A second, shorter session: the summary compares it with the first one.
      nativeTheme.themeSource = "dark";
      await js(`document.querySelector("#iv-again").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-setup").hidden && !document.querySelector("#iv-history").hidden`));
      await new Promise((r) => setTimeout(r, 600));
      if (SMOKE_VOICE) { // the mic check, with the fake microphone playing speech
        await js(`document.querySelector("#iv-mic-test").click(); 1`);
        await waitFor(() => js(`!document.querySelector("#iv-mic-test").disabled && document.querySelector("#iv-mic-note").textContent !== "Say something…" && document.querySelector("#iv-mic-note").textContent.length > 0`), 15_000);
        console.log("SMOKE mic test:", await js(`document.querySelector("#iv-mic-note").textContent`));
      }
      await js(`document.querySelector("#iv-read").click(); 1`); // read questions aloud this time
      await js(`document.querySelector("#iv-start").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-question").hidden && document.querySelector("#iv-kicker").textContent.startsWith("Question 1")`));
      await waitFor(() => js(`!document.querySelector("#iv-stories").hidden`));
      console.log("SMOKE story hint:", await js(`document.querySelector("#iv-q").textContent.slice(0, 60) + " -> " + document.querySelector(".story-fit").textContent`));
      await js(`{ const a = document.querySelector("#iv-answer"); a.value = ${JSON.stringify(answer + " I owned the fix end to end, and support tickets about logins dropped by 35% within a week. I would add monitoring next time. ".repeat(2))}; a.dispatchEvent(new Event("input")); document.querySelector("#iv-right").click(); } 1`);
      await waitFor(() => js(`!document.querySelector("#iv-follow").hidden`));
      await js(`document.querySelector("#iv-left").click(); 1`); // skip the follow-up
      await waitFor(() => js(`!document.querySelector("#iv-feedback-view").hidden`));
      // Keep this answer as a story, with one tap and without leaving the interview.
      await js(`document.querySelector(".keep button").click(); 1`);
      await waitFor(() => js(`document.querySelector(".kept") !== null`));
      console.log("SMOKE story kept:", await js(`document.querySelector(".kept").textContent + " | " + store.stories.length + " stories"`));
      await waitFor(() => js(`!document.querySelector("#iv-feedback-view").hidden`));
      for (let q = 2; q <= 3; q++) {
        await js(`document.querySelector("#iv-right").click(); 1`);
        await waitFor(() => js(`!document.querySelector("#iv-answer-view").hidden && document.querySelector("#iv-kicker").textContent.startsWith("Question ${q}")`));
        await js(`document.querySelector("#iv-left").click(); 1`); // skip
        if (q === 2) await waitFor(() => js(`document.querySelector("#iv-kicker").textContent.startsWith("Question 3")`));
      }
      await waitFor(() => js(`!document.querySelector("#iv-summary").hidden`));
      await new Promise((r) => setTimeout(r, 1300));
      console.log("SMOKE compare:", await js(`document.querySelector("#iv-compare").hidden ? "hidden" : document.querySelector("#iv-compare").textContent`));
      await shot("11b-summary-compare-dark");
      await js(`document.querySelector("#iv-again").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-trend").hidden`));
      await new Promise((r) => setTimeout(r, 900));
      console.log("SMOKE trend:", await js(`document.querySelector("#iv-trend-note").textContent + " | points " + document.querySelectorAll("#iv-trend .dot").length + " | " + document.querySelector(".trend-svg").getAttribute("aria-label")`));
      await js(`document.querySelector("#iv-trend .pt:last-of-type").dispatchEvent(new PointerEvent("pointerenter")); 1`);
      await new Promise((r) => setTimeout(r, 300));
      await shot("8b-interview-progress-dark");
      nativeTheme.themeSource = "light";

      }
      if (part === "1") { console.log("SMOKE part 1 done:", dir); await deleteStore(dataFile()); return app.exit(0); }
      if (part === "2") { // this half needs one finished interview to look back on
        await js(`(async () => { await saveNow(); const answer = "I fixed the login bug and wrote a test for it."; const q = { question: "Tell me about a bug you fixed.", kind: "behavioral", testing: "", jd_link: "", evidence: [], outline: [], keywords: [] };
          const feedback = [await call("getFeedback", { resume: document.querySelector("#resume").value, jd: document.querySelector("#jd").value, question: q.question, answer, provider: "mock" })];
          activeJob().interviews.push({ id: newId(), date: Date.now(), type: "mixed", count: 1, role: "", questions: [q], answers: [answer], feedback, followUps: [], delivery: [], times: [], finished: true }); await saveNow(); openInterview(); })().then(() => 1)`);
        await waitFor(() => js(`!document.querySelector("#iv-setup").hidden && !document.querySelector("#page-interview").hidden`));
        await new Promise((r) => setTimeout(r, 700));
      }
      // More interview types and the company-style switch.
      await js(`document.querySelector("[data-ivtype=negotiation]").click(); 1`);
      console.log("SMOKE types:", await js(`document.querySelector("#iv-type-note").textContent + " | style switch: " + (document.querySelector("#iv-style-wrap").hidden ? "hidden" : document.querySelector("#iv-style-label").textContent)`));
      await shot("8c-interview-types-light");
      await js(`document.querySelector("[data-ivtype=mixed]").click(); 1`);
      // Debrief a real interview, then practise its exact questions.
      await js(`document.querySelector("#iv-debrief-open").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-debrief").hidden`));
      await js(`{ document.querySelector("#debrief-qs").value = "1. Tell me about a time you disagreed with a teammate.\\n2. How would you design a rate limiter for our API?";
        document.querySelector("[data-outcome=tough]").click();
        document.querySelector("#debrief-notes").value = "Rambled on the design question.";
        document.querySelector("#debrief-form").requestSubmit(); } 1`);
      await waitFor(() => js(`document.querySelectorAll(".debrief-row").length === 1`));
      await shot("8d-debrief-light");
      await js(`document.querySelector(".debrief-row .btn").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-question").hidden`));
      console.log("SMOKE debrief:", await js(`document.querySelector(".debrief-row") ? "" : "row gone? "`), await js(`document.querySelector("#iv-kicker").textContent + " | " + document.querySelector("#iv-q").textContent`));
      // Coach chat: starters, a starter click, a typed message (Enter), a follow-up chip, New chat.
      nativeTheme.themeSource = "light";
      await js(`document.querySelector("[data-go=chat]").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#page-chat").hidden && document.querySelectorAll(".starter").length === 3`));
      console.log("SMOKE chat starters:", await js(`[...document.querySelectorAll(".starter")].map(b => b.textContent).join(" | ")`));
      await shot("12-chat-start-light");
      await js(`document.querySelector(".starter").click(); 1`);
      await waitFor(() => js(`document.querySelectorAll(".msg.coach").length === 1`));
      await js(`{ const a = document.querySelector("#chat-input"); a.value = "Can you make that\\nshorter?"; a.dispatchEvent(new Event("input"));
        a.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); } 1`);
      await waitFor(() => js(`document.querySelectorAll(".msg.coach").length === 2`));
      await js(`document.querySelector(".follow button").click(); 1`);
      await waitFor(() => js(`document.querySelectorAll(".msg.coach").length === 3`));
      console.log("SMOKE chat:", await js(`document.querySelectorAll(".msg.user").length + " sent, " + document.querySelectorAll(".msg.coach").length + " replies, follow-up rows: " + document.querySelectorAll(".follow").length + " | " + document.querySelector(".msg.coach .text").textContent.slice(0, 80)`));
      await shot("13-chat-convo-light");
      nativeTheme.themeSource = "dark";
      await shot("13-chat-convo-dark");
      if (SMOKE_VOICE) {
        await js(`document.querySelector("#chat-speak").click(); 1`);
        await waitFor(() => js(`!document.querySelector("#chat-recorder").hidden`));
        await new Promise((r) => setTimeout(r, 8500));
        await js(`document.querySelector("#chat-stop").click(); 1`);
        await waitFor(() => js(`document.querySelector("#chat-recorder").hidden`), 60_000);
        console.log("SMOKE chat voice:", await js(`document.querySelector("#chat-status").textContent + " || " + document.querySelector("#chat-input").value`));
      }
      await js(`document.querySelector("#chat-new").click(); 1`);
      console.log("SMOKE new chat:", await js(`document.querySelectorAll(".msg").length + " messages, starters shown: " + !document.querySelector("#chat-starters").hidden`));
      nativeTheme.themeSource = "light";

      // Small windows: every page's main buttons must stay visible and clickable (nothing may cover them).
      nativeTheme.themeSource = "light";
      const [bigW, bigH] = win.getSize();
      // Measure layout with "Reduce motion" on, so page changes are instant and nothing is mid-animation.
      win.webContents.debugger.attach("1.3");
      await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      win.setSize(1024, 640);
      await new Promise((r) => setTimeout(r, 500));
      const reach = (sels) => js(`(${(list) => list.map((sel) => {
        const n = document.querySelector(sel);
        if (!n || !n.offsetParent) return `${sel}: not shown`;
        const r = n.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const inView = r.bottom <= innerHeight && r.top >= 0;
        return `${sel}: ${inView && (top === n || n.contains(top)) ? "ok" : `BLOCKED by ${top ? top.className || top.tagName : "nothing"}${inView ? "" : " (off screen)"}`}`;
      }).join(", ")})(${JSON.stringify(sels)})`);
      const pages = [
        ["setup", ["#go-interview", "#analyze", "#go-chat"]],
        ["interview", ["#iv-start", "#iv-debrief-open"]],
        ["bridge", ["#bridge-view .page-foot .btn:last-child"]],
        ["chat", ["#chat-send", "#chat-speak"]],
        ["fit", ["#to-interview", "#fit-chat", "#edit"]],
      ];
      const layout = [];
      for (const [pg, sels] of pages) {
        await js(`document.querySelector("[data-go=${pg}]").click(); 1`);
        await new Promise((r) => setTimeout(r, 700));
        // The interview page shows whichever view you were on: check that view's own buttons.
        const view = pg === "interview" ? await js(`["setup", "question", "summary", "debrief"].find((v) => !document.querySelector("#iv-" + v).hidden)`) : "";
        const check = pg !== "interview" ? sels : view === "setup" ? sels : view === "question" ? ["#iv-right", "#iv-left"] : view === "summary" ? ["#iv-copy", "#iv-export", "#iv-again"] : ["#debrief-back"];
        layout.push(`${pg}${view ? ` (${view})` : ""} → ${await reach(check)}`);
        await shot(`17-small-${pg}`);
      }
      // The interview setup itself (the screen from the bug report), whatever view the interview was on.
      await js(`document.querySelector("[data-go=interview]").click(); 1`);
      await new Promise((r) => setTimeout(r, 500));
      await js(`{ for (const v of ["question", "summary", "debrief"]) document.querySelector("#iv-" + v).hidden = true; document.querySelector("#iv-setup").hidden = false; } 1`);
      await new Promise((r) => setTimeout(r, 300));
      layout.push(`interview (setup) → ${await reach(["#iv-start", "#iv-debrief-open"])}`);
      await shot("17-small-interview-setup");
      console.log("SMOKE small window:\n  " + layout.join("\n  "));
      win.setSize(bigW, bigH);
      await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [] });
      win.webContents.debugger.detach();
      await new Promise((r) => setTimeout(r, 400));

      // Saving: everything above is on disk; reopen the window and it all comes back.
      await new Promise((r) => setTimeout(r, 1200)); // let the last save land
      const disk = await readStore(dataFile());
      const job = disk.jobs[0];
      console.log("SMOKE saved:", `${disk.jobs.length} job "${job?.company}", resume ${disk.resume.text.length} chars, ${job?.interviews.length} interview(s) finished=${job?.interviews[0]?.finished}, fit ${job?.fit ? "yes" : "no"}, ${job?.chats.length} chat(s) with ${job?.chats.at(-1)?.messages.length ?? 0} messages`);
      win.webContents.reload();
      await new Promise((r) => win.webContents.once("did-finish-load", r));
      await waitFor(() => js(`document.querySelector("#jd").value.length > 100 && document.querySelectorAll(".job-chip").length > 0`));
      await new Promise((r) => setTimeout(r, 1500));
      console.log("SMOKE restored:", await js(`["resume " + document.querySelector("#resume").value.length + " chars",
        "headline " + document.querySelector("#setup-title").textContent,
        "chips " + [...document.querySelectorAll(".job-chip")].map(c => c.textContent.replace("×", "")).join("/"),
        "fit nav " + (document.querySelector("[data-go=fit]").disabled ? "locked" : "open")].join(" | ")`));
      await shot("14-setup-restored");
      await js(`document.querySelector("[data-go=interview]").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#iv-history").hidden`));
      console.log("SMOKE history:", await js(`[...document.querySelectorAll(".hist-row")].map(r => r.textContent).join(" / ")`));
      await shot("15-interview-history");
      await js(`document.querySelector("[data-go=chat]").click(); 1`);
      await new Promise((r) => setTimeout(r, 900));
      console.log("SMOKE chat restored:", await js(`document.querySelectorAll(".msg.user").length + " sent, " + document.querySelectorAll(".msg.coach").length + " replies"`));
      // A second job: New job, paste a description, then switch back to the first.
      await js(`document.querySelector("[data-go=setup]").click(); 1`);
      await new Promise((r) => setTimeout(r, 700));
      await js(`document.querySelector(".job-chip.add").click(); 1`);
      await new Promise((r) => setTimeout(r, 400));
      await js(`{ const a = document.querySelector("#jd"); a.value = "Senior Product Manager at Stripe\\n\\nLead payments roadmap. Requirements: 5+ years of product management."; a.dispatchEvent(new Event("input")); } 1`);
      await new Promise((r) => setTimeout(r, 1200));
      const two = await js(`[...document.querySelectorAll(".job-pick")].map(b => b.textContent).join(" + ") + " | headline " + document.querySelector("#setup-title").textContent + " | fit nav " + (document.querySelector("[data-go=fit]").disabled ? "locked" : "open")`);
      await shot("16-two-jobs");
      await js(`document.querySelector(".job-pick").click(); 1`);
      await new Promise((r) => setTimeout(r, 900));
      console.log("SMOKE jobs:", two, "|| back to first:", await js(`document.querySelector("#setup-title").textContent + " jd " + document.querySelector("#jd").value.slice(0, 40)`));
      // Delete the second job (the page asks first; the test answers yes), then forget everything.
      await js(`window.confirm = () => true; [...document.querySelectorAll(".job-chip")].find(c => c.textContent.includes("Stripe")).querySelector(".job-del").click(); 1`);
      await new Promise((r) => setTimeout(r, 700));
      console.log("SMOKE after delete:", (await readStore(dataFile())).jobs.map((j) => j.company).join(", "));

      // Optional: PREPD_SMOKE_URL=<job link> also tries the Job page's link flow (and Prepd's browser for LinkedIn).
      if (process.env.PREPD_SMOKE_URL) {
        nativeTheme.themeSource = "light";
        await js(`document.querySelector("[data-go=setup]").click(); document.querySelector("[data-job=link]").click();
          document.querySelector("#job-url").value = ${JSON.stringify(process.env.PREPD_SMOKE_URL)};
          document.querySelector("#fetch").click(); 1`);
        await new Promise((r) => setTimeout(r, 15000)); // give the site time to load
        await shot("6-job-browser");
        const others = BrowserWindow.getAllWindows().filter((w) => w !== win);
        // Only the address is logged: never screenshot a third-party page (it could show someone's details).
        if (others[0]) console.log("SMOKE browser page:", others[0].webContents.getURL().split("?")[0]);
        console.log("SMOKE link card:", await js(`[document.querySelector("#browser-title").textContent, document.querySelector("#job-status").textContent, document.querySelector("#jd").value.slice(0, 120)].join(" | ")`));
        if (await js(`!document.querySelector("#browser-use").hidden && document.querySelector("#browser-card").classList.contains("found")`)) {
          await js(`document.querySelector("#jd").value = ""; document.querySelector("#browser-use").click(); 1`);
          await waitFor(() => js(`!document.querySelector("#job-source").hidden && document.querySelector("#jd").value.length > 200`));
          console.log("SMOKE captured job:", await js(`document.querySelector("#job-source").textContent + " || " + document.querySelector("#jd").value.slice(0, 300).replace(/\\s+/g, " ")`));
        }
      }
      console.log("SMOKE fit title:", await js(`document.querySelector("#fit-title").textContent`));
      console.log("SMOKE page can reach:", await js(`JSON.stringify({ require: typeof require, process: typeof process, bridge: Object.keys(window.prepd) })`));
      console.log("SMOKE screenshots:", dir);
      await deleteStore(dataFile());
      app.exit(0);
    } catch (err) {
      console.error("SMOKE failed:", err.message);
      await deleteStore(dataFile()).catch(() => {});
      app.exit(1);
    }
  });
}

async function waitFor(check, timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("timed out waiting for the page");
}
