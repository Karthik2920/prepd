// The bridge between the window and the main process. It runs before the page loads and
// puts exactly one object on the page: window.prepd, with a fixed list of functions.
// The page can't send any other message. (Sandboxed preloads must be CommonJS, hence .cjs.)
const { contextBridge, ipcRenderer } = require("electron");

// Each call resolves to { ok: true, data } or { ok: false, error: { code, message } }.
// A plain object crosses the bridge reliably; a thrown Error would lose its `code`.
const call = (name) => (input) => ipcRenderer.invoke(`prepd:${name}`, input);

contextBridge.exposeInMainWorld("prepd", {
  platform: process.platform, // lets the page leave room for the Mac window buttons
  detectProviders: call("detectProviders"),
  // Setting up the free AI on this Mac.
  localStatus: call("localStatus"),
  openLocal: call("openLocal"),
  getLocal: call("getLocal"),
  onLocal: (callback) => ipcRenderer.on("prepd:local", (_event, info) => callback(info)),
  newerPrepd: call("newerPrepd"),
  aboutNote: call("aboutNote"),
  sendNote: call("sendNote"),
  inviteStatus: call("inviteStatus"),
  useInvite: call("useInvite"),
  dropInvite: call("dropInvite"),
  sample: call("sample"),
  copyText: call("copyText"),
  exportReport: call("exportReport"),
  readResumeFile: call("readResumeFile"),
  fetchJob: call("fetchJob"),
  openJobPage: call("openJobPage"),
  captureJobPage: call("captureJobPage"),
  closeJobPage: call("closeJobPage"),
  // Updates from Prepd's browser window. Only the plain info object is passed on, never the raw event.
  onJobPage: (callback) => ipcRenderer.on("prepd:job-page", (_event, info) => callback(info)),
  micAccess: call("micAccess"),
  prepareVoice: call("prepareVoice"),
  transcribe: call("transcribe"),
  // The interviewers' voices.
  voicesReady: call("voicesReady"),
  getVoices: call("getVoices"),
  speak: call("speak"),
  onSpeak: (callback) => ipcRenderer.on("prepd:speak", (_event, info) => callback(info)),
  saveCard: call("saveCard"),
  onVoice: (callback) => ipcRenderer.on("prepd:voice", (_event, info) => callback(info)),
  analyzeFit: call("analyzeFit"),
  generateQuestions: call("generateQuestions"),
  getFeedback: call("getFeedback"),
  onEarly: (callback) => ipcRenderer.on("prepd:early", (_event, info) => callback(info)),
  followUp: call("followUp"),
  rewriteBullets: call("rewriteBullets"),
  buildPitch: call("buildPitch"),
  questionsToAsk: call("questionsToAsk"),
  panel: call("panel"),
  surprise: call("surprise"),
  bridgeMap: call("bridgeMap"),
  bridgeLesson: call("bridgeLesson"),
  bridgeCheck: call("bridgeCheck"),
  atsCheck: call("atsCheck"),
  chat: call("chat"),
  loadData: call("loadData"),
  matchStories: call("matchStories"),
  storyIdeas: call("storyIdeas"),
  shapeStory: call("shapeStory"),
  stepsCovered: call("stepsCovered"),
  saveData: call("saveData"),
  forgetData: call("forgetData"),
});
