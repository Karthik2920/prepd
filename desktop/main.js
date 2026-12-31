// Electron main process: the only part of the app with full access to the computer.
// It opens the window, and runs the engine when the window asks through the bridge.
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, screen, session, shell } from "electron";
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
import { newerPrepd, aboutNote, sendNote, sawProblem } from "./online.js";
import { openJobPage, captureJobPage, closeJobPage, forgetJobSites, onJobPageChange } from "./job-browser.js";
import { micAccess, prepareVoice, transcribeAudio, onVoiceChange, stopVoice } from "./voice.js";
import { voicesReady, getVoices, speakLine, onSpeakChange, stopSpeakWorker } from "./speak.js";
import { readStore, writeStore, deleteStore } from "../engine/store.js";
import { matchStories, stepsCovered } from "../engine/stories.js";
import { storyIdeas, shapeStory } from "../engine/tell.js";
import { inviteFile, inviteKeeper } from "./invite.js";
import { localStatus, openLocal, getLocal } from "./local.js";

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

// Your card as a picture. The window draws it and sends the bytes; the user picks where it goes.
async function saveCard({ bytes }) {
  const png = [0x89, 0x50, 0x4e, 0x47];
  if (!(bytes instanceof Uint8Array) || bytes.length > 8_000_000 || !png.every((b, i) => bytes[i] === b)) throw Object.assign(new Error("Couldn't save the card."), { code: "bad_input" });
  const { canceled, filePath } = process.env.PREPD_SMOKE === "1"
    ? { canceled: false, filePath: path.join(tmpdir(), "prepd-smoke-card.png") }
    : await dialog.showSaveDialog(mainWindow, { title: "Save your card", defaultPath: path.join(app.getPath("documents"), "Prepd card.png"), filters: [{ name: "Picture", extensions: ["png"] }] });
  if (canceled || !filePath) return { saved: false };
  await writeFile(filePath, bytes);
  return { saved: true, file: path.basename(filePath) };
}

// Saved work lives in one file in the app's private folder. The smoke test uses a throwaway file,
// so testing never touches the user's real data.
const dataFile = () => (SMOKE ? path.join(tmpdir(), `prepd-smoke-${process.pid}.json`) : path.join(app.getPath("userData"), "prepd-data.json"));
let saving = Promise.resolve(); // one write at a time, in order
const saveData = (json) => (saving = saving.catch(() => {}).then(() => writeStore(dataFile(), JSON.parse(json)).then(() => true)));

const invite = inviteKeeper(() => inviteFile(app.getPath("userData")));

// The Prepd people download offers only AIs that are clearly fine for a public app. Running on someone's Claude or
// ChatGPT plan isn't clearly allowed, so those two show only while working on Prepd (`npm run app`).
const showPlans = () => !app.isPackaged && process.env.PREPD_PUBLIC !== "1", ownPlan = (id) => id === "claude" || id === "codex";

// Everything the window is allowed to ask for. Nothing else exists on the other side.
const API = {
  detectProviders: async () => { await invite.load(); return (await detectProviders()).filter((p) => showPlans() || !ownPlan(p.id)); },
  newerPrepd: () => newerPrepd(),
  aboutNote: () => aboutNote(),
  sendNote,
  localStatus: () => localStatus(),
  openLocal: () => openLocal(),
  getLocal: () => getLocal((share) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("prepd:local", { share }); }),
  inviteStatus: () => invite.status(),
  useInvite: (x) => invite.use(x),
  dropInvite: () => invite.drop(),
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
  transcribe: ({ audio, preview }) => transcribeAudio({ audio, preview }),
  voicesReady: () => voicesReady(),
  getVoices: () => getVoices(),
  speak: ({ text, who }) => speakLine({ text, who }),
  saveCard,
  // Saved work: the window sends the whole store as JSON text; the engine cleans it before writing.
  loadData: () => readStore(dataFile()),
  saveData: ({ json }) => {
    if (typeof json !== "string" || json.length > 9_000_000) throw Object.assign(new Error("Couldn't save."), { code: "bad_input" });
    return saveData(json);
  },
  // Which saved stories fit a question: word overlap in code, no AI.
  matchStories: ({ question, keywords, stories }) => matchStories(question, keywords, stories),
  forgetData: () => (saving = saving.catch(() => {}).then(() => deleteStore(dataFile())).then(() => forgetJobSites()).then(() => true)),
  analyzeFit,
  generateQuestions,
  followUp,
  // The fix goes to the window as soon as it's written; the scores follow with the full answer.
  getFeedback: (x) => getFeedback({ ...x, onEarly: Number.isInteger(x.early) ? (fix) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("prepd:early", { id: x.early, ...fix }); } : undefined }),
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
  if (typeof out.provider !== "string" || (ownPlan(out.provider) && !showPlans())) delete out.provider;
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
      if (name !== "sendNote") sawProblem(name, err.code);
      console.error(`[${name}]`, err.code || "", err.message, err.detail || "");
      const known = typeof err.code === "string";
      return { ok: false, error: { code: known ? err.code : "failed", message: known ? err.message : "Something went wrong. Please try again." } };
    }
  });
}

const SMOKE = process.env.PREPD_SMOKE === "1"; // automated check: see smoke.js
// Your saved work stays in the same folder whether Prepd runs from its app or from the project.
app.setPath("userData", path.join(app.getPath("appData"), "prepd"));
const { runSmoke, pretendOnline } = SMOKE ? await import("./smoke.js") : {};
if (SMOKE && process.env.PREPD_ONLINE) await pretendOnline();
if (SMOKE) { // a throwaway profile, so tests never touch your settings; only the downloaded voice models are shared
  process.env.PREPD_MODELS ||= path.join(app.getPath("userData"), "models");
  app.setPath("userData", path.join(tmpdir(), `prepd-smoke-profile-${process.pid}`));
}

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

onSpeakChange((info) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("prepd:speak", info);
});

function createWindow() {
  const mac = process.platform === "darwin";
  const area = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    width: Math.min(1360, area.width),
    height: Math.min(860, area.height),
    minWidth: 760,
    minHeight: 560,
    title: "Prepd",
    show: false,
    backgroundColor: "#4b1424",
    ...(mac ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 } } : {}),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true, // the page and the bridge live in separate JavaScript worlds
      sandbox: true,          // the page runs like a browser tab: no Node, no files
      nodeIntegration: false,
      autoplayPolicy: "no-user-gesture-required", // the interviewers and doors make sound on their own
      offscreen: SMOKE,       // tests draw without showing a window
    },
  });
  if (!SMOKE) win.once("ready-to-show", () => win.show());

  // Never navigate away from our page or open new windows. Web links open in the browser.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });

  if (SMOKE) win.webContents.setAudioMuted(true); // tests never talk out loud
  win.loadFile(path.join(UI_DIR, "index.html"));
  if (SMOKE) runSmoke(win, process.env.PREPD_PART || "1");
  mainWindow = win;
  win.on("closed", () => closeJobPage());
  return win;
}

// Only one Prepd at a time: two would overwrite each other's saved work. Opening it again brings this one forward.
if (!SMOKE && !app.requestSingleInstanceLock()) app.exit(0);
const comeForward = () => {
  if (mainWindow && !mainWindow.isDestroyed()) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
  else if (app.isReady()) createWindow();
};
app.on("second-instance", comeForward);
// "Open Prepd" on the website (prepd://open). It only opens the window: nothing in the link is read.
app.on("open-url", (e) => { e.preventDefault(); comeForward(); });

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
app.on("before-quit", () => { stopVoice(); stopSpeakWorker(); });

// `npm run smoke`: drives the real window with the mock provider: loads the sample, runs a fit
// analysis, and saves screenshots of both screens in light and dark. Proves window + bridge + engine work.
