// Electron main process: the only part of the app with full access to the computer.
// It opens the window, and runs the engine when the window asks through the bridge.
import { app, BrowserWindow, ipcMain, session, shell } from "electron";
import { tmpdir } from "node:os";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectProviders } from "../engine/ai.js";
import { analyzeFit, generateQuestions, getFeedback, chat } from "../engine/coach.js";
import { SAMPLE_RESUME, SAMPLE_JD } from "../engine/sample.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(here, "..", "ui");
const UI_URL = pathToFileURL(UI_DIR).href;

// Everything the window is allowed to ask for. Nothing else exists on the other side.
const API = {
  detectProviders: () => detectProviders(),
  sample: () => ({ resume: SAMPLE_RESUME, jd: SAMPLE_JD }),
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
  }
  if (typeof out.provider !== "string") delete out.provider;
  return out;
}

for (const [name, fn] of Object.entries(API)) {
  ipcMain.handle(`rehearse:${name}`, async (event, input) => {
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

const SMOKE = process.env.REHEARSE_SMOKE === "1"; // automated check: see runSmokeTest below

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    title: "Rehearse",
    show: false,
    backgroundColor: "#f7f7f5",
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
  return win;
}

app.whenReady().then(() => {
  // No camera, microphone, location or notifications for now. (The Practice Room in v1.5 will ask for the mic.)
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

// `npm run smoke`: loads the window, clicks "Run sample" with the mock provider,
// saves a screenshot and prints what the page shows, then quits. Proves window + bridge + engine work.
function runSmokeTest(win) {
  win.webContents.once("did-finish-load", async () => {
    const js = (code) => win.webContents.executeJavaScript(code);
    try {
      await waitFor(() => js(`document.querySelector("#provider option[value=mock]") !== null`));
      await js(`document.querySelector("#provider").value = "mock"; document.querySelector("#run-sample").click();`);
      await waitFor(() => js(`document.querySelector("#result").dataset.state === "done"`));
      const image = await win.webContents.capturePage();
      const file = path.join(tmpdir(), "rehearse-smoke.png");
      await writeFile(file, image.toPNG());
      console.log("SMOKE providers:", await js(`[...document.querySelectorAll("#providers li")].map(li => li.innerText.replace(/\\s+/g, " ")).join(" | ")`));
      console.log("SMOKE result:", await js(`document.querySelector("#result").innerText.slice(0, 300).replace(/\\s+/g, " ")`));
      console.log("SMOKE page can reach:", await js(`JSON.stringify({ require: typeof require, process: typeof process, bridge: Object.keys(window.rehearse) })`));
      console.log("SMOKE screenshot:", file);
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
