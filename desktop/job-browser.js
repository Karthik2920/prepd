// Prepd's own browser window, for job sites that only show postings to signed-in people
// (LinkedIn). The user signs in and browses as normal; Prepd reads the job from the page
// they're looking at, like copy and paste. It never crawls or reads other pages.
import { BrowserWindow, session } from "electron";
import { AiError } from "../engine/errors.js";
import { canonicalJobUrl, checkJobUrl, readJobFromPage } from "../engine/extract/job-page.js";

// Its own cookie jar, kept on this computer and separate from the app window,
// so a LinkedIn sign-in is remembered next time but never mixed with anything else.
const PARTITION = "persist:prepd-browser";
let win = null;
let timer = null;
let lastState = "";
let notify = () => {};

export function onJobPageChange(fn) {
  notify = fn;
}

// "Delete it all" also signs you out of any job site you opened here.
export async function forgetJobSites() { closeJobPage(); const ses = browserSession(); await ses.clearStorageData(); await ses.clearCache(); }

let sessionReady = false;
function browserSession() {
  const ses = session.fromPartition(PARTITION);
  if (!sessionReady) {
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false)); // no camera, mic, location…
    sessionReady = true;
  }
  return ses;
}

const safePrefs = () => ({ session: browserSession(), sandbox: true, contextIsolation: true, nodeIntegration: false });

function send(state, extra = {}) {
  const key = JSON.stringify({ state, ...extra });
  if (key === lastState) return; // only tell the app when something changed
  lastState = key;
  notify({ state, ...extra });
}

// The page's HTML, as text. Our code runs inside the page only to read it; the page
// can't reach the app (this window has no bridge).
async function pageHtml() {
  return win.webContents.executeJavaScript("document.documentElement.outerHTML.slice(0, 4000000)", true);
}

// Is there a job description on screen yet? Checked when the page changes and every few seconds,
// because sites like LinkedIn load the description after the page itself.
async function check() {
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
  const host = new URL(win.webContents.getURL() || "about:blank").hostname;
  try {
    const job = readJobFromPage(await pageHtml(), win.webContents.getURL());
    send("found", { host, title: job.title || "Job description" });
  } catch {
    send("waiting", { host });
  }
}

export async function openJobPage({ url }) {
  const target = canonicalJobUrl(checkJobUrl(url).href);
  if (!win || win.isDestroyed()) {
    win = new BrowserWindow({ width: 1060, height: 860, title: "Prepd browser", show: false, webPreferences: safePrefs() });
    // Automated checks never put this window on screen: a person could start typing into it.
    if (process.env.PREPD_SMOKE !== "1") win.once("ready-to-show", () => win.show());
    // Sign-in pop-ups ("Continue with Google") open as small windows in the same private session.
    win.webContents.setWindowOpenHandler(({ url: next }) =>
      next.startsWith("https://") ? { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 720, webPreferences: safePrefs() } } : { action: "deny" });
    win.webContents.on("will-navigate", (e, next) => { if (!/^https?:/.test(next)) e.preventDefault(); });
    for (const ev of ["did-stop-loading", "did-navigate-in-page"]) win.webContents.on(ev, () => setTimeout(check, 600));
    win.on("closed", () => {
      win = null;
      clearInterval(timer);
      send("closed");
    });
    timer = setInterval(check, 3000);
  } else {
    win.focus();
  }
  send("loading", { host: new URL(target).hostname });
  await win.loadURL(target).catch(() => {}); // a page that fails still shows its own error in the window
  return { url: target };
}

// Read the job from the page the user has open, then close the window.
export async function captureJobPage() {
  if (!win || win.isDestroyed()) throw new AiError("bad_input", "Open the job in Prepd's browser first.");
  const pageUrl = win.webContents.getURL();
  checkJobUrl(pageUrl);
  const job = readJobFromPage(await pageHtml(), pageUrl);
  closeJobPage();
  return job;
}

export function closeJobPage() {
  if (win && !win.isDestroyed()) win.close();
}
