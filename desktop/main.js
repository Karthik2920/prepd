// Electron main process: the only part of the app with full access to the computer.
// It opens the window, and runs the engine when the window asks through the bridge.
import { app, BrowserWindow, ipcMain, nativeTheme, net, session, shell } from "electron";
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

let mainWindow = null;
// Tell the app window what Prepd's browser is doing (loading, waiting, found a job, closed).
onJobPageChange((info) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("prepd:job-page", info);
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
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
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
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

// `npm run smoke`: drives the real window with the mock provider: loads the sample, runs a fit
// analysis, and saves screenshots of both screens in light and dark. Proves window + bridge + engine work.
function runSmokeTest(win) {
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
      await js(`document.querySelector("#provider").value = "mock"; 1`);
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
      for (const theme of ["light", "dark"]) {
        nativeTheme.themeSource = theme;
        await js(`document.querySelector("[data-go=resume]").click(); 1`);
        await shot(`1-resume-${theme}`);
        await js(`document.querySelector("[data-go=job]").click(); document.querySelector("[data-job=link]").click(); 1`);
        await shot(`2-job-link-${theme}`);
        await js(`document.querySelector("[data-job=paste]").click(); document.querySelector("#analyze").click(); 1`);
        await waitFor(() => js(`!document.querySelector("#page-fit").hidden && document.querySelector("#fit-title").textContent.length > 0`));
        await new Promise((r) => setTimeout(r, 1200)); // let the ring and numbers finish
        await shot(`3-fit-overview-${theme}`);
        await js(`document.querySelector("[data-tab=reqs]").click(); 1`);
        await shot(`4-fit-requirements-${theme}`);
        await js(`document.querySelector("[data-tab=say]").click(); 1`);
        await shot(`5-fit-say-${theme}`);
      }
      // Optional: PREPD_SMOKE_URL=<job link> also tries the Job page's link flow (and Prepd's browser for LinkedIn).
      if (process.env.PREPD_SMOKE_URL) {
        nativeTheme.themeSource = "light";
        await js(`document.querySelector("[data-go=job]").click(); document.querySelector("[data-job=link]").click();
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
