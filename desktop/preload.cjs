// The bridge between the window and the main process. It runs before the page loads and
// puts exactly one object on the page: window.rehearse, with a fixed list of functions.
// The page can't send any other message. (Sandboxed preloads must be CommonJS, hence .cjs.)
const { contextBridge, ipcRenderer } = require("electron");

// Each call resolves to { ok: true, data } or { ok: false, error: { code, message } }.
// A plain object crosses the bridge reliably; a thrown Error would lose its `code`.
const call = (name) => (input) => ipcRenderer.invoke(`rehearse:${name}`, input);

contextBridge.exposeInMainWorld("rehearse", {
  detectProviders: call("detectProviders"),
  sample: call("sample"),
  analyzeFit: call("analyzeFit"),
  generateQuestions: call("generateQuestions"),
  getFeedback: call("getFeedback"),
  chat: call("chat"),
});
