// Electron main process: the only part of the app with full access to the computer.
// It opens the window, and runs the engine when the window asks through the bridge.
import { app, BrowserWindow, clipboard, ipcMain, nativeTheme, net, session, shell } from "electron";
import { tmpdir } from "node:os";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectProviders } from "../engine/ai.js";
import { analyzeFit, generateQuestions, getFeedback, chat } from "../engine/coach.js";
import { SAMPLE_RESUME, SAMPLE_JD } from "../engine/sample.js";
import { extractResumeText } from "../engine/extract/resume-file.js";
import { fetchJobPosting } from "../engine/extract/job-page.js";
import { openJobPage, captureJobPage, closeJobPage, onJobPageChange } from "./job-browser.js";
import { micAccess, prepareVoice, transcribeAudio, onVoiceChange, stopVoice } from "./voice.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(here, "..", "ui");
const UI_URL = pathToFileURL(UI_DIR).href;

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
  // Voice answers: speech becomes text on this computer, in a background process.
  micAccess: () => micAccess(),
  prepareVoice: () => prepareVoice(),
  transcribe: ({ audio }) => transcribeAudio({ audio }),
  analyzeFit,
  generateQuestions,
  getFeedback,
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
const SMOKE_VOICE = SMOKE && process.platform === "darwin" ? path.join(tmpdir(), "prepd-smoke-voice.wav") : "";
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
  if (SMOKE) runSmokeTest(win);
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
      }
      // Change the resume after the check: Fit says so, and changing it back clears the notice.
      await js(`{ const r = document.querySelector("#resume"); r.value += " Extra"; r.dispatchEvent(new Event("input")); document.querySelector("[data-go=fit]").click(); } 1`);
      await new Promise((r) => setTimeout(r, 600));
      const staleShown = await js(`!document.querySelector("#fit-stale").hidden`);
      await js(`{ const r = document.querySelector("#resume"); r.value = r.value.replace(/ Extra$/, ""); r.dispatchEvent(new Event("input")); } 1`);
      console.log("SMOKE stale fit notice:", staleShown, "→ after undo:", await js(`!document.querySelector("#fit-stale").hidden`));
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
      await waitFor(() => js(`!document.querySelector("#iv-feedback-view").hidden`));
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
      } else {
        await js(`{ const a = document.querySelector("#iv-answer"); a.value = ${JSON.stringify(answer + " It took two days and I shipped the fix with a test.")}; a.dispatchEvent(new Event("input")); document.querySelector("#iv-right").click(); } 1`);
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

      // Coach chat: starters, a starter click, a typed message (Enter), a follow-up chip, New chat.
      nativeTheme.themeSource = "light";
      await js(`document.querySelector("[data-go=chat]").click(); 1`);
      await waitFor(() => js(`!document.querySelector("#page-chat").hidden && document.querySelectorAll(".starter").length === 4`));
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
      app.exit(0);
    } catch (err) {
      console.error("SMOKE failed:", err.message);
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
