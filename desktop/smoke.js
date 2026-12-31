// `npm run smoke`: drives the real window with the practice AI, the way a person would, in four parts side by side.
//   1 the full interview, out loud: front desk → hallway → interview → panel → card, and a restart
//   2 a resume file, Learn, the proof check, Chat and Stories
//   3 in a hurry, a slow AI, an AI that fails, your own setup, the debrief, and a second job
//   4 every room at several window sizes
// Every click must land on a button that's visible and on top, and every screen is checked for faint or cut-off text.
import { app, clipboard } from "electron";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = JSON.stringify;

// Runs in the page: what's hard to read, cut off, or off the window?
const LOOK = `(() => {
  const out = [], rgb = (c) => { const m = c.match(/color\\(srgb ([^)]+)\\)/); const v = (m ? m[1].split(/[ /]+/).map((x, i) => (i < 3 ? x * 255 : +x)) : (c.match(/[\\d.]+/g) || [0, 0, 0, 0]).map(Number)); return v.length < 4 ? [...v, 1] : v; };
  const lum = (v) => { const a = v.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; };
  // The colour behind some words: every see-through layer up to the first solid one, else the room's walls.
  const wall = (hall) => hall ? [47, 10, 21, 1] : rgb(getComputedStyle(document.querySelector("#walls")).backgroundColor);
  const behind = (n, hall) => { const layers = []; let solid = null; for (let b = n; b && b !== document.body; b = b.parentElement) { const s = getComputedStyle(b); if (s.backgroundImage !== "none") return null; const c = rgb(s.backgroundColor); if (c[3] === 1) { solid = c; break; } if (c[3] > 0) layers.push(c); }
    let base = solid || (document.body.dataset.look === "desk" ? [75, 20, 36, 1] : wall(hall));
    for (const l of layers.reverse()) base = [0, 1, 2].map((i) => l[i] * l[3] + base[i] * (1 - l[3])).concat(1); return base; };
  for (const d of document.querySelectorAll("dialog:not([open])")) if (d.checkVisibility()) out.push("closed box still showing: " + d.id);
  const main = document.querySelector("#main"), hall = document.body.dataset.look === "hall";
  for (const n of document.querySelectorAll("#main :is(h1,h2,h3,p,b,li,button,a,small,label,summary,textarea,span), #top button, #out, #plan button, #ai[open] *, #note[open] *")) {
    const own = n.tagName === "TEXTAREA" ? n.value || n.placeholder : [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join("").trim();
    if (!own || n.disabled || n.closest("[hidden], .sr-only, .q:not(.on), .no-check") || !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const r = n.getBoundingClientRect(), s = getComputedStyle(n);
    if (r.width < 2 || r.height < 2) continue;
    if (r.right > innerWidth + 2 || r.left < -2) out.push("off the side: " + own.slice(0, 30));
    if (parseFloat(s.fontSize) < 15) out.push("tiny " + s.fontSize + ": " + own.slice(0, 30));
    if (n.scrollWidth > n.clientWidth + 3 && s.overflowX !== "visible" && s.textOverflow !== "ellipsis" && n.clientWidth) out.push("cut: " + own.slice(0, 30));
    const bg = n.closest(".bulb-btn.lit") ? null : behind(n, hall); if (!bg) continue;
    const c = rgb(n.tagName === "TEXTAREA" && !n.value ? getComputedStyle(n, "::placeholder").color : s.color), a = lum(c) + 0.05, b = lum(bg) + 0.05, k = Math.max(a, b) / Math.min(a, b);
    if (k < (parseFloat(s.fontSize) >= 24 ? 2.6 : 3.6)) out.push("faint " + k.toFixed(1) + ": " + own.slice(0, 30));
  }
  if (main.scrollWidth > main.clientWidth + 1) out.push("page is " + (main.scrollWidth - main.clientWidth) + "px too wide");
  return [...new Set(out)].slice(0, 6).join(" | ");
})()`;

// Prepd's website and server, pretended: a newer version, and notes that fail once and then arrive.
let notes = null;
export async function pretendOnline() {
  const [{ makeNote }, { memoryStore }, { createServer }] = await Promise.all([import(new URL("../server/lib/note.js", import.meta.url)), import(new URL("../server/lib/store.js", import.meta.url)), import("node:http")]);
  notes = memoryStore(); const note = makeNote({ store: notes }); let down = true;
  await new Promise((done) => createServer((q, r) => { let b = ""; q.on("data", (c) => { b += c; }).on("end", async () => {
    if (q.url === "/prepd/version.json") return r.end('{"version":"99.0.0"}');
    if (down) { down = false; return r.writeHead(500).end("{}"); }
    const res = await note(new Request("http://x/api/note", { method: "POST", headers: { "x-prepd": q.headers["x-prepd"] || "" }, body: b }));
    r.writeHead(res.status).end(await res.text());
  }); }).listen(8790, "127.0.0.1", done));
}

export function runSmoke(win, part) {
  let failed = 0;
  const t0 = Date.now(), dir = path.join(tmpdir(), "prepd-shots", part), took = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
  const bad = (...a) => { failed++; console.log(`[${part}] FAIL`, ...a); };
  const note = (...a) => console.log(`[${part}]`, ...a);
  win.webContents.on("console-message", (d) => { if (d.level === "error") bad("page error:", d.message); });
  win.webContents.once("did-finish-load", async () => {
    const js = (code) => win.webContents.executeJavaScript(code);
    const until = async (what, code, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(code)) return; await sleep(60); } throw new Error(`Timed out: ${what}`); };
    const ok = async (name, code) => { const v = await js(code); if (!v) bad(name); };
    const shot = async (name) => { await sleep(750); const wrong = await js(LOOK); if (wrong) bad(`look ${name}:`, wrong); await writeFile(path.join(dir, `${name}.png`), (await win.webContents.capturePage()).toPNG()); };
    // A click counts only if the button can really be reached.
    const hit = async (find, name) => {
      let why = "";
      for (let i = 0; i < 12; i++) {
        why = await js(`(() => { const n = ${find}; if (!n) return "not there"; if (n.disabled) return "switched off"; n.scrollIntoView({ block: "nearest" }); const r = n.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, t = document.elementFromPoint(x, y);
          if (!(t && (t === n || n.contains(t)))) return "covered by " + (t ? t.id || t.className || t.tagName : "nothing"); n.click(); return ""; })()`);
        if (!why) return;
        await sleep(150);
      }
      throw new Error(`Can't click ${name}: ${why}`);
    };
    const click = (sel) => hit(`document.querySelector(${q(sel)})`, sel);
    const press = (text) => hit(`((all) => all.find((x) => x.textContent.trim() === ${q(text)}) || all.find((x) => x.textContent.trim().startsWith(${q(text)})))([...document.querySelectorAll("button")].filter((x) => x.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) && !x.closest(".q:not(.on)")))`, `“${text}”`);
    const type = (sel, t) => js(`{ const a = document.querySelector(${q(sel)}); a.value = ${q(t)}; a.dispatchEvent(new Event("input")); } 1`);
    const at = (look) => until(`look ${look}`, `!rooms.walking() && document.body.dataset.look === ${q(look)}`);
    const mock = () => js(`{ const p = document.querySelector("#provider"); p.value = "mock"; p.dispatchEvent(new Event("change")); document.querySelector("#ai").open = false; } 1`);
    const sample = async () => { await until("AI list", `document.querySelector("#provider option[value=mock]") !== null`); await mock(); await click("#sample"); await until("sample", `document.querySelector("#jd").value.length > 100`); };
    const fix = `!document.querySelector("#iv-feedback-view").hidden && document.querySelector("#iv-fix").textContent.length > 5`;
    const answer = async (t, follow = "") => {
      await press("Type instead"); await type("#iv-answer", t); await press("I’m done"); await sleep(150);
      if (await js(`document.querySelector("#iv-status").textContent.startsWith("That was quick")`)) await press("I’m done");
      await until("fix or follow-up", `(${fix}) || document.querySelector("#iv-kicker").textContent === "One follow-up"`);
      if (!(await js(fix))) { if (follow) { await press("Type instead"); await type("#iv-answer", follow); await press("I’m done"); } else await press("Skip this one"); await until("fix", fix); }
    };
    const GOOD = "I'm a junior engineer who likes making slow work fast. At Brightline I built a Python service that matched delivery routes to drivers, and it cut manual scheduling time by 40%. I also wrote the tests and set up GitHub Actions. I want this role because your platform team builds tools other people rely on every day.";
    const failing = (names) => js(`window.realCall ||= window.call; window.call = async (name, x) => { if (${q(names)}.includes(name)) throw new Error("The AI is busy."); return realCall(name, x); }; 1`);

    const parts = {
      async 1() {
        await until("AI list", `document.querySelector("#provider option[value=mock]") !== null`);
        await mock();
        await shot("01-first");
        await sample();
        await shot("02-resume-in");
        await ok("three of their own lines", `[...document.querySelectorAll("#found li")].length === 3 && [...document.querySelectorAll("#found li")].every((x) => document.querySelector("#resume").value.includes(x.textContent.replace(/…$/, "").trim()))`);
        await press("That’s me"); await sleep(700);
        await shot("03-job");
        await press("That’s the one"); await sleep(700);
        await shot("04-when");
        await press("Tomorrow");
        await at("hall");
        // Every sound is really there: loud enough, not clipped, and finished within three seconds.
        const heard = await js(`Promise.all(sound.names.map(async (n) => { const b = await sound.render(n), v = b.getChannelData(0); let peak = 0, sum = 0; for (const x of v) { peak = Math.max(peak, Math.abs(x)); sum += x * x; } return [n, peak, Math.sqrt(sum / v.length), b.duration, Math.abs(v[v.length - 1])]; }))`);
        for (const [n, peak, rms, long, end] of heard) if (!(peak > 0.6 && peak < 0.95 && rms > 0.008 && long < 3 && end < 0.01)) bad("sound", n, peak, rms, long, end);
        await ok("the wall is heard parting", `sound.log.includes("wall")`);
        await shot("05-hall");
        // Walk there by scrolling, all the way to the orange door.
        for (let i = 0; i < 60 && (await js(`rooms.here() === "hall"`)); i++) { await js(`dispatchEvent(new WheelEvent("wheel", { deltaY: 160 })); 1`); await sleep(60); }
        await ok("footsteps, on both feet", `sound.log.includes("stepA") && sound.log.includes("stepB")`);
        await ok("walking to the end opens the interview", `rooms.here() === "interview"`);
        await at("talk");
        await ok("asks for a hello first", `!document.querySelector("#iv-mic").hidden`);
        await shot("06-hello");
        await press("Say hello");
        await until("heard", `!document.querySelector("#iv-mic-go").hidden`, 12_000);
        await press("I’m ready");
        await until("first question", `document.querySelector("#iv-q").textContent === "Tell me about yourself." && !document.querySelector("#iv-question").hidden`);
        await ok("Maya has a real voice here", `voice.have`);
        await until("Maya asks out loud", `voice.played.some((x) => x.who === "maya" && x.text === "Tell me about yourself.")`, 20_000);
        await shot("07-question");
        await press("Help me start");
        await until("first lines", `document.querySelector("#iv-start-help .lead-line")?.textContent.length > 20`);
        await shot("07b-help");
        await press("Speak");
        await until("words appear while talking", `document.querySelectorAll("#iv-live span:not(.waiting)").length > 3`, 45_000);
        await shot("08-live");
        await sleep(4200);
        await press("I’m done");
        await until("heard you", `document.querySelector("#iv-answer-view").dataset.say === "check" && document.querySelector("#iv-answer").value.length > 20`, 60_000);
        await shot("09-did-i-hear");
        await press("Yes, that’s it");
        await until("follow-up", `document.querySelector("#iv-kicker").textContent === "One follow-up"`);
        await shot("10-follow-up");
        await answerFollow();
        await ok("the paper quotes your exact words", `(() => { const w = document.querySelector("#iv-fix .weak-words"); return w && [iv.answers[0], iv.followUps[0]?.answer || ""].join("\\n").includes(w.textContent); })()`);
        await ok("your own recording plays", `new Promise((r) => { const a = new Audio(iv.tries[0][0].url); a.oncanplaythrough = () => r(a.duration > 3); a.onerror = () => r(false); })`);
        await shot("11-fix");
        await press("Scores and"); await shot("11b-scores"); await press("Just the fix");
        await press("Say it better");
        await answer(GOOD);
        await ok("before and after", `document.querySelectorAll(".sheets-two .sheet").length === 2 && iv.tries[0].length === 2`);
        await shot("12-compare");
        for (let n = 1; n < 4; n++) {
          await press("Next question");
          await until(`question ${n + 1}`, `iv.i === ${n} && !document.querySelector("#iv-answer-view").hidden`);
          if (n === 1) await shot("13-question-2");
          await answer(n === 2 ? "I fixed it with my team." : "I reproduced the login bug, found the missing validation, fixed it and added 1 regression test so it could not come back. After that I watched the logs for a week to be sure, and I showed the team how to test it.");
          if (n === 1) { await press("Keep it"); await until("kept", `document.querySelector(".kept") !== null`); }
        }
        await press("One surprise");
        await until("surprise", `iv.i === 4 && iv.questions[4].surprise && !document.querySelector("#iv-answer-view").hidden`);
        await ok("no hints on a surprise", `document.querySelector("#iv-hints-body").hidden`);
        await shot("14-surprise");
        await answer("Our plan for the lab sessions changed the night before, so I rewrote the assignment and told everyone early.");
        await js(`voice.played.length = 0; 1`);
        await ok("door, chair, pencil, paper", `["door", "chair", "pencil", "paper"].every((x) => sound.log.includes(x))`);
        await press("Leave the room");
        await until("they talk", `document.querySelector("#room-line").textContent.length > 5`);
        await until("a voice", `voice.played.length > 0`, 15_000);
        await shot("15-panel");
        await press("Next");
        await until("second person", `voice.played.length > 1 || iv.panel.lines.length < 2`, 15_000);
        await ok("each person has their own voice", `new Set(voice.played.map((x) => x.who)).size === new Set(voice.played.map((x) => iv.panel.lines.find((l) => l.text === x.text)?.speaker)).size`);
        await press("Skip to the vote");
        await until("votes", `document.querySelector(".vote.no") !== null`);
        await ok("every quote is really theirs", `[...document.querySelectorAll("#room-talk q")].every((x) => iv.answers.join(" ").includes(x.textContent))`);
        await ok("silence after skipping", `!document.querySelector(".speaking")`);
        await shot("16-vote");
        await press("Go back in");
        await until("back in", `iv.returnRoom && !document.querySelector("#iv-question").hidden`);
        await answer("I owned the validation fix myself. I tested it against real logins, and reports stopped that week.");
        await press("Leave the room again");
        await until("second panel", `iv.panel.before && document.querySelector("#room-line").textContent.length > 5`);
        await press("Skip to the vote");
        await until("three yeses", `document.querySelector("#room-title").textContent.startsWith("Three yeses")`);
        await ok("changed votes show", `document.querySelector("#room-seats").textContent.includes("No → Yes")`);
        await press("Get your card");
        await at("card");
        await until("questions to ask", `iv.asks.length >= 2`);
        await shot("17-card");
        await press("Save the card");
        await until("card saved", `document.querySelector("#iv-copy-status").textContent.startsWith("Saved")`);
        const png = path.join(tmpdir(), "prepd-smoke-card.png");
        await writeFile(path.join(dir, "18-saved-card.png"), await readFile(png));
        await press("See all scores"); await shot("19-scores");
        await press("Save report");
        await until("report saved", `document.querySelector("#iv-copy-status").textContent.includes("prepd-smoke-report")`, 20_000);
        if ((await stat(path.join(tmpdir(), "prepd-smoke-report.pdf"))).size < 3000) bad("the PDF is empty");
        const before = await clipboard.readText();
        await press("Copy report"); await sleep(400);
        if (!String(await clipboard.readText()).startsWith("#")) bad("report not copied");
        clipboard.writeText(before);
        await click("#out");
        await at("hall");
        await ok("ticked on the plan", `document.querySelector('#plan [data-go="interview"]').classList.contains("done")`);
        await shot("20-hall-after");
        await js(`saveNow()`);
        win.webContents.reload(); await sleep(800);
        await until("welcome back", `typeof store !== "undefined" && document.body.dataset.look === "hall" && !rooms.walking() && document.querySelector("#hall-title").textContent.startsWith("Welcome back")`);
        await ok("everything kept, no audio", `(() => { const x = store.jobs[0].interviews[0]; return x.finished && x.panel.lines.length > 2 && x.tries[0].length === 2 && x.tries[0][0].weak && !JSON.stringify(x).includes("blob:"); })()`);
        await shot("21-welcome-back");
        async function answerFollow() { await press("Type instead"); await type("#iv-answer", "I wrote every test for it myself, and nothing broke after launch."); await press("I’m done"); await until("fix", fix); }
      },

      async 2() {
        await until("AI list", `document.querySelector("#provider option[value=mock]") !== null`);
        await mock();
        const docx = (await readFile(path.join(here, "..", "test", "fixtures", "resume.docx"))).toString("base64");
        await js(`(() => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob("${docx}"), (c) => c.charCodeAt(0))], "Alex_Morgan_Resume.docx")); const f = document.querySelector("#file"); f.files = dt.files; f.dispatchEvent(new Event("change")); return 1; })()`);
        await until("file read", `!document.querySelector("#file-card").hidden && document.querySelector("#resume").value.length > 100`);
        await shot("01-file");
        await press("Check the text"); await shot("01b-text");
        await js(`document.querySelector("#sample").click(); 1`); // the sample is only offered before you hand over your own
        await until("sample", `document.querySelector("#jd").value.length > 100`);
        await press("That’s me"); await sleep(600); await press("That’s the one"); await sleep(600);
        await press("Next week");
        await at("hall");
        await ok("Learn comes first", `document.querySelector("#go-interview").textContent === "Next: learn the job"`);
        await press("Next: learn");
        await until("lamps", `document.querySelectorAll(".bulb-btn").length >= 3 && !rooms.walking()`);
        await shot("02-lamps");
        const n = await js(`bridge.data.map.skills.length`), kinds = new Set();
        let light = -1;
        for (let i = 0; i < n; i++) {
          await js(`document.querySelectorAll(".bulb-btn")[${i}].click(); 1`);
          if (await js(`bridge.has(${i})`)) { await press("I’d rather learn it"); }
          await press("Learn it");
          await until("lesson", `document.querySelector(".cab, .trim, .pairs, .pick") !== null`);
          const kind = await js(`document.querySelector(".cab") ? "sort" : document.querySelector(".trim") ? "cut" : document.querySelector(".pairs") ? "match" : "pick"`);
          if (!kinds.has(kind)) {
            kinds.add(kind);
            if (kind === "sort") { await press("Customers"); await press("Orders"); await sleep(500); await shot("03-sort"); await press("Kim"); await ok("a wrong card stays", `document.querySelectorAll(".sheets .got").length === 0`); await press("Lee"); await press("Amir"); }
            if (kind === "cut") { await shot("03-cut"); await press("the report is late"); await press("Hi, just"); await press("and basically"); }
            if (kind === "match") { await press("Key"); await press("what you get back"); await shot("03-match"); await press("what you look"); await press("Value"); await press("what you get"); await press("Table"); await press("where they"); }
            await shot(`04-${kind}-done`);
            await press("Now say it");
            light = i;
          } else { await press("Back to the lamps"); }
          if (light !== i) continue;
          await until("say it", `!document.querySelector("#learn-say").hidden`);
          await press("Type instead"); await type("#learn-text", "It keeps a value"); await press("Check it");
          await until("marked", `document.querySelector("#learn-cues .miss") !== null && document.querySelector("#bridge-thinking").hidden`);
          await shot("05-nearly");
          const full = "It stores a value under a key, so I can look it up quickly when I need a customer by ID.";
          if (kinds.size === 1) {
            await press("Give me a hint"); await press("Show me an answer"); await type("#learn-text", full); await press("Check it");
            await until("once more", `document.querySelector("#learn-check").textContent === "Say it without help"`);
            await ok("copying doesn't light it", `bridge.data.lit.length === 0`);
            await press("Say it without help"); await press("Speak");
            await until("listening", `document.querySelector("#learn-say").checkVisibility() && !document.querySelector("#learn-stop").hidden`);
            await sleep(5500); await press("I’m done");
            await until("heard and checked", `document.querySelector("#learn-check").textContent === "Turn the light on"`, 60_000);
          } else { await type("#learn-text", full); await press("Check it"); await until("passed", `document.querySelector("#learn-check").textContent === "Turn the light on"`); }
          await press("Turn the light on");
        }
        await ok("lamp and drawer sounds", `["lamp", "drawer", "paper"].every((x) => sound.log.includes(x))`);
        await ok("a light came on", `document.querySelectorAll(".bulb-btn.lit").length >= 1`);
        await shot("06-lit");
        if (!kinds.has("cut")) { // whichever the sample job didn't bring up
          await js(`bridge.teach(0, { ...bridge.data.lessons[0], activity: { kind: "cut", took: "Say the point first.", parts: [{ text: "Hi, just checking in,", keep: false }, { text: "the report is late.", keep: true }, { text: "and basically that is it.", keep: false }] } }); 1`);
          await press("the report"); await press("Hi, just"); await press("and basically");
          await until("cut", `document.querySelector(".lesson h1").textContent === "13 words became 4."`);
          kinds.add("cut"); await shot("06-cut"); await press("Back to the lamps");
        }
        note("activities seen:", [...kinds].join(", "));
        await press("Your proof");
        await until("fit", `document.querySelectorAll("#fit-lead li").length >= 1 && !document.querySelector("#fit-result").hidden`);
        await sleep(1000); await shot("07-proof");
        for (const t of ["reqs", "say", "resume"]) { await click(`[data-tab=${t}]`); if (t === "resume") { await click("#rewrite-run"); await until("rewrites", `document.querySelectorAll(".rewrite").length > 0`); } await shot(`07-${t}`); }
        await js(`{ const r = document.querySelector("#resume"); r.value += " Extra"; r.dispatchEvent(new Event("input")); } 1`);
        await ok("says when it's out of date", `!document.querySelector("#fit-stale").hidden`);
        await js(`{ const r = document.querySelector("#resume"); r.value = r.value.replace(/ Extra$/, ""); r.dispatchEvent(new Event("input")); } 1`);
        await press("Ask in chat");
        await at("chat");
        await until("hello", `document.querySelector(".hello-msg") !== null`);
        await shot("08-chat");
        await press("Calm me down");
        await until("reply", `document.querySelectorAll(".msg.coach").length === 1 && !chat.busy`);
        await type("#chat-input", `Tell me about ${await js(`bridge.data.map.skills.find((_, i) => !bridge.data.lit.includes(i))?.name || "it"`)}`);
        await js(`document.querySelector("#chat-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); 1`);
        await until("second reply", `document.querySelectorAll(".msg.coach").length === 2 && !chat.busy`);
        await shot("09-chat-more");
        await press("Start a new chat");
        await until("older chat listed", `document.querySelectorAll("#chat-list button").length === 1 && chat.messages.length === 0`);
        await click("#chat-list button");
        await until("older chat opens", `chat.messages.length === 4`);
        await click("#chat-speak"); await until("mic on", `!document.querySelector("#chat-recorder").hidden`); await sleep(5000); await click("#chat-stop");
        await until("chat heard you", `document.querySelector("#chat-recorder").hidden && document.querySelector("#chat-input").value.length > 10`, 60_000);
        // Stories: tell one out loud, fix it, practise it, delete an old one.
        await js(`store.stories.push({ id: "old-story-1", title: "Old story", text: "Typed long ago.", tags: [], updatedAt: 1 }); 1`);
        await click('#plan [data-go="stories"]');
        await at("stories");
        await until("blank books from the resume", `document.querySelectorAll(".book").length >= 3`);
        await shot("10-shelf");
        await click(".book.blank");
        await until("already listening", `!document.querySelector("#story-recorder").hidden`);
        await sleep(5500); await press("I’m done");
        await until("asks for the missing part", `document.querySelector("#tell-title").textContent.includes("How did it end?")`, 60_000);
        await shot("11-missing");
        await press("I’d rather type"); await type("#story-text", "Every endpoint was tested before launch."); await press("Done");
        await until("a book to remember", `document.querySelector(".open-book .chain") !== null`);
        await shot("12-book");
        await press("Practise it"); await press("I’d rather type"); await type("#story-text", "Every endpoint was tested."); await press("Done");
        await until("steps marked", `document.querySelector("#tell-body .got") !== null && document.querySelector("#tell-body .miss") !== null`);
        await shot("13-practised");
        await press("Back"); await press("Back to the shelf"); await press("Old story"); await press("Fix the words");
        await type("#story-text", "Typed long ago. Then I fixed it."); await press("Done");
        await until("fixed in place", `store.stories.some((s) => s.id === "old-story-1" && s.text.includes("fixed it")) && document.querySelector(".open-book") !== null`);
        await js(`window.confirm = () => true; 1`);
        await press("Delete");
        await ok("deleted", `!store.stories.some((s) => s.id === "old-story-1")`);
        await press("Back to the hallway");
        await at("hall");
      },

      async 3() {
        win.setSize(1024, 660);
        await sample(); await press("That’s me"); await sleep(600); await press("That’s the one"); await sleep(600);
        // Slow: the other questions arrive only after the first answer.
        await js(`window.realCall = window.call; window.release = null; window.call = async (name, x) => { if (name === "generateQuestions") await new Promise((r) => { window.release = r; }); return realCall(name, x); }; 1`);
        const t = Date.now();
        await press("In minutes");
        await at("talk");
        note(`in minutes: question up in ${Date.now() - t} ms`);
        await ok("no mic check in a hurry", `document.querySelector("#iv-mic").hidden && !document.querySelector("#iv-question").hidden`);
        await shot("01-hurry");
        await answer("I build small tools that save people time, and I want to do that here.");
        await ok("no follow-up in a hurry", `!iv.followUps[0]`);
        await shot("02-fix");
        // The fix is on screen before the scores are. Buttons wait for the rest; if the rest fails, your words come back.
        await js(`{ const real = window.call; window.keepCall = real; window.call = async (name, x) => { const out = await real(name, x); if (name === "getFeedback") await new Promise((r, no) => { window.scores = r; window.scoresFail = () => no(new Error("The AI is busy.")); }); return out; }; iv.tries[0] = []; iv.feedback[0] = null; } 1`);
        const again = `giveFeedback({ resume: $("#resume").value, jd: $("#jd").value, question: iv.questions[0].question, provider: "mock" }, "x"); 1`;
        await js(`$("#iv-feedback-view").hidden = true; $("#iv-answer-view").hidden = false; ${again}`);
        await until("fix shows early", `!document.querySelector("#iv-feedback-view").hidden && document.querySelector("#iv-fix .fix-text") !== null && !iv.feedback[0]`);
        await press("Next question");
        await until("asks for a second", `document.querySelector("#iv-fix-status").textContent.startsWith("One second")`);
        await ok("does not run ahead", `iv.i === 0`);
        await js(`scoresFail(); 1`);
        await until("a late failure gives your words back", `!document.querySelector("#iv-answer-view").hidden && document.querySelector("#iv-status").textContent.includes("safe") && iv.i === 0`);
        await js(`${again}`);
        await until("fix shows early again", `!document.querySelector("#iv-feedback-view").hidden && !iv.feedback[0]`);
        await js(`scores(); 1`);
        await until("scores land", `iv.feedback[0]?.average > 0 && iv.tries[0].length === 1 && document.querySelector("#iv-fix").classList.contains("settled")`);
        await js(`window.call = keepCall; 1`);
        await press("Next question");
        await until("wait is shown", `!document.querySelector("#iv-fix-thinking").hidden`);
        await shot("03-waiting");
        await js(`release(); 1`);
        await until("question 2", `iv.i === 1 && !document.querySelector("#iv-answer-view").hidden`);
        // Walk out, and come back to the same question.
        await click("#out"); await at("hall");
        await ok("offers to carry on", `document.querySelector("#go-interview").textContent.startsWith("Carry on")`);
        await shot("04-carry-on");
        await press("Carry on"); await at("talk");
        await ok("same question", `iv.i === 1`);
        await press("Skip this one"); await until("question 3", `iv.i === 2`); await press("Skip and finish");
        await at("card"); await shot("05-card");
        // Failing: your words stay, you see why, and you can still finish.
        await failing(["generateQuestions", "surprise", "panel", "storyIdeas", "shapeStory", "getFeedback"]);
        await js(`setWhen("tonight"); voice.remember("mic-ok", true); 1`);
        await press("Practise again"); await until("fresh start", `iv.i === 0 && iv.questions.length === 1 && !document.querySelector("#iv-question").hidden`);
        const words = "I fixed a login bug for 300 users and wrote the test that keeps it fixed.";
        await press("Type instead"); await type("#iv-answer", words); await press("I’m done");
        await until("reason or follow-up", `document.querySelector("#iv-status").textContent.includes("safe") || document.querySelector("#iv-kicker").textContent === "One follow-up"`);
        if (await js(`document.querySelector("#iv-kicker").textContent === "One follow-up"`)) await press("Skip this one");
        await until("says why", `document.querySelector("#iv-status").textContent.includes("The AI is busy")`);
        await ok("words kept", `iv.answers[0] === ${q(words)}`);
        await shot("06-busy");
        await failing(["generateQuestions", "surprise", "panel", "storyIdeas", "shapeStory"]);
        await js(`giveFeedback({ resume: document.querySelector("#resume").value, jd: document.querySelector("#jd").value, question: iv.questions[0].question, provider: "mock" }, "x").then(() => 1)`);
        await until("fix after all", fix);
        await press("Next question");
        await until("reason shown", `document.querySelector("#iv-fix-status").textContent.includes("The AI is busy")`);
        await shot("07-no-more");
        await press("Finish");
        await until("panel says why", `document.querySelector("#room-status").textContent.includes("The AI is busy")`);
        await js(`window.call = realCall; 1`);
        await press("Try again"); await until("panel recovers", `document.querySelector("#room-line").textContent.length > 5`);
        // Leaving mid-sentence stops them.
        await click("#out"); await at("hall");
        const said = await js(`document.querySelectorAll("#room-talk li").length`); await sleep(1500);
        await ok("they stop when you leave", `document.querySelectorAll("#room-talk li").length === ${said} && !document.querySelector(".speaking")`);
        // Your own setup, then the debrief.
        await press("Change this"); await at("setup"); await click("[data-ivtype=negotiation]"); await click("[data-ivcount='3']"); await shot("08-setup");
        await ok("history is there", `document.querySelectorAll(".hist-row").length >= 1`);
        await press("Start this"); await until("salary talk", `iv.type === "negotiation" && !document.querySelector("#iv-question").hidden`);
        await click("#out"); await at("hall");
        await press("How did the real"); await until("debrief", `!document.querySelector("#iv-debrief").hidden && !rooms.walking()`);
        await type("#debrief-qs", "1. Tell me about a time you disagreed with a teammate.\n2. How would you design a rate limiter for our API?"); await click("[data-outcome=tough]"); await press("Save debrief");
        await until("saved", `document.querySelectorAll(".debrief-row").length === 1`); await shot("09-debrief");
        await press("Practise these"); await until("their real question", `document.querySelector("#iv-q").textContent.startsWith("Tell me about a time you disagreed")`);
        // A second job, and back.
        await click("#out"); await at("hall"); await click('#plan [data-go="setup"]'); await at("desk"); await sleep(700);
        await shot("10-jobs");
        await press("A new one"); await until("an empty box", `document.querySelector("#jd").value === "" && store.activeJobId === ""`); await type("#jd", "Senior Product Manager at Stripe\n\nLead payments roadmap. Requirements: 5+ years of product management. Work with design and engineering every day.");
        await sleep(900); await shot("11-new-job");
        await ok("knows who it is", `document.querySelector("#job-title").textContent.includes("Stripe") && store.jobs.length === 2`);
        await press("Northwind"); await until("back to the first", `document.querySelector("#jd").value.includes("Northwind") && state.desk === "when"`);
        await press("Back to the job"); await sleep(700);
        await js(`window.confirm = () => true; [...document.querySelectorAll(".job-chip")].find((c) => c.textContent.includes("Stripe")).querySelector(".job-del").click(); 1`);
        await until("deleted", `store.jobs.length === 1`);
        await press("Use a link"); await shot("12-link");
        await click("#model-pill"); await shot("13-ai"); await click(".ai-opt[data-ai=ollama]"); await press("Done");
      },

      // Someone with no AI at all sets up the free one, against a pretend Ollama (nothing is downloaded).
      async 6() {
        const { createServer } = await import("node:http"), appDir = process.env.PREPD_OLLAMA_APP;
        await until("AI list", `document.querySelector("#provider option[value=mock]") !== null`);
        // The Prepd people download: no Claude or ChatGPT plans, a newer version on offer, and a way to write to us.
        await ok("only the free AI is offered", `[...document.querySelectorAll(".ai-opt")].map((b) => b.dataset.ai).join() === "ollama"`);
        await ok("a plan can't be used by its name either", `window.prepd.chat({ provider: "claude", resume: "x", jd: "x", messages: [] }).then((r) => !r.ok)`);
        await until("the newer Prepd shows", `!document.querySelector("#newer").hidden`);
        await js(`document.querySelector("#ai").open = false; 1`); await shot("00-newer");
        const gone = `!document.querySelector("#note").checkVisibility()`;
        await ok("the note isn't there until asked for", gone);
        await click("[data-note]"); await ok("the note opens", `document.querySelector("#note").checkVisibility()`);
        await click("#note-close"); await ok("Not now closes it", gone);
        await click("[data-note]"); await until("what goes with it", `document.querySelector("#note-about").textContent.includes("Never your resume")`);
        await shot("00-note"); await click("#note-send");
        await ok("an empty note is stopped", `document.querySelector("#note-status").textContent.includes("few words") && document.querySelector("#note").open`);
        await type("#note-text", "It broke here."); await js(`document.querySelector("#note-email").value = "me@example.com"; 1`); await click("#note-send");
        await until("a failed send keeps the words", `document.querySelector("#note-status").textContent.includes("try again") && document.querySelector("#note-text").value === "It broke here."`);
        await click("#note-send"); await until("sent", `document.querySelector("#note-status").textContent.startsWith("Sent")`);
        const sent = Object.values(await notes.notes());
        if (sent.length !== 1 || sent[0].text !== "It broke here." || !sent[0].app || !sent[0].mac) bad("the note arrived wrong", JSON.stringify(sent));
        await shot("00-sent"); await click("#note-close"); await ok("Close closes it", gone);
        await rm(appDir, { recursive: true, force: true });
        await js(`document.querySelector("#ai").open = false; 1`);
        await click("#model-pill"); await click('[data-ai="ollama"]');
        await until("first step", `document.querySelector("#local-go").textContent === "Get Ollama"`);
        await shot("01-get");
        await mkdir(appDir, { recursive: true }); // they've dragged it to Applications
        await until("it notices the app", `document.querySelector("#local-go").textContent === "Open Ollama"`);
        await shot("02-open");
        let have = false, asked = "", fail = true;
        const server = createServer((q, r) => { let b = ""; q.on("data", (c) => { b += c; }).on("end", async () => {
          if (q.url === "/api/tags") return r.end(JSON.stringify({ models: have ? [{ name: asked }] : [] }));
          asked = JSON.parse(b).model;
          for (let i = 0; i <= 10; i++) { r.write(`${JSON.stringify({ digest: "a", total: 100, completed: i * 10 })}\n`); await sleep(250); if (fail && i === 3) { fail = false; return r.end(); } }
          have = true; r.end('{"status":"success"}\n');
        }); });
        await new Promise((done) => server.listen(8789, "127.0.0.1", done));
        await until("it notices Ollama is open", `document.querySelector("#local-go").textContent === "Download the AI"`);
        await click("#local-go");
        await until("a dropped download is explained", `document.querySelector("#local-note").textContent.includes("stopped") && document.querySelector("#local-go").textContent === "Try again"`);
        await click("#local-go"); await sleep(1500);
        await ok("progress shows", `/^[1-9]\\d?%/.test(document.querySelector("#local-note").textContent) && !document.querySelector("#local-bar").hidden`);
        await shot("03-download");
        await until("ready and chosen", `document.querySelector("#provider").value === "ollama" && document.querySelector("#local").hidden && document.querySelector("#ai-status").textContent.startsWith("Ready")`);
        await shot("04-ready");
        server.close();
      },
      // A friend with an invite code and nothing else, against a pretend server on this computer (no AI, no cost).
      async 5() {
        const [{ makeHandlers }, { memoryStore }, { newCode }, { fakeAi }, { serve }] = await Promise.all(["lib/handlers.js", "lib/store.js", "lib/codes.js", "scripts/fake.js", "scripts/serve.js"].map((f) => import(new URL(`../server/${f}`, import.meta.url))));
        const store = memoryStore(), ai = fakeAi(), code = await newCode(store, "Riya", 1);
        await serve(makeHandlers({ store, ai, env: {} }), 8787);
        await until("AI list", `document.querySelector("#provider option[value=mock]") !== null`);
        await mock();
        await click("#model-pill"); await sleep(200);
        await ok("a place for the code", `!document.querySelector("#invite").hidden && document.querySelector("#invite-drop").hidden`);
        await shot("01-code");
        const use = async (c) => { await js(`document.querySelector("#invite-code").value = ${q(c)}; 1`); await click("#invite-go"); await until("an answer about the code", `!document.querySelector("#invite-go").disabled`); };
        await use("PREPD-AAAA-AAAA");
        await ok("a wrong code is explained", `document.querySelector("#ai-status").textContent.includes("isn't working") && !document.querySelector("#invite").hidden`);
        await use(code.toLowerCase());
        await ok("the right code turns Prepd's AI on", `document.querySelector("#provider").value === "prepd" && document.querySelector("#invite").hidden && document.querySelector("#ai-status").textContent.includes("Riya. 1 interview left")`);
        await shot("02-in");
        await click("#ai-close");
        await click("#sample"); await until("sample", `document.querySelector("#jd").value.length > 100`);
        await press("That’s me"); await sleep(700); await press("That’s the one"); await sleep(700); await press("Tomorrow"); await at("hall");
        await js(`quickStart().then(() => 1)`);
        await until("questions from the server", `iv.questions.length > 1`);
        if (ai.calls.length < 1 || (await store.count("spent")) <= 0) bad("the server wasn't used");
        await js(`iv.answers[0] = ${q(GOOD)}; giveFeedback({ resume: $("#resume").value, jd: $("#jd").value, question: iv.questions[0].question, provider: "prepd" }, "Prepd").then(() => 1)`);
        await ok("feedback comes back", `iv.feedback[0]?.average === 3`);
        if (ai.calls.length !== 2) bad("expected two requests, saw", ai.calls.length);
        await js(`quickStart(); quickStart(); 1`); await sleep(300); await js(`document.querySelector("#ai").open = false; 1`);
        // The one free interview is used: starting again says so, before anything begins.
        await js(`quickStart().then(() => 1)`);
        await ok("used up is said up front", `document.querySelector("#ai").open && document.querySelector("#ai-status").textContent.includes("used all your free interviews")`);
        await shot("03-used");
        await click("#invite-drop"); await until("code gone", `!document.querySelector("#invite").hidden`);
        await ok("removing the code turns it off", `document.querySelector("#provider").value !== "prepd"`);
      },
      async 4() {
        await sample(); await press("That’s me"); await sleep(500); await press("That’s the one"); await sleep(500); await press("Tomorrow"); await at("hall");
        // Every room, at every size a window can be, with movement off so nothing is caught halfway.
        win.webContents.debugger.attach("1.3");
        await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        await js(`voice.remember("mic-ok", true); voice.mute(true); quickStart(); 1`);
        await until("questions", `iv.questions.length > 1`);
        const LONG = "I trained four new people at the shop last summer because the rota kept falling apart and customers were waiting far too long at the counter every single weekend. ".repeat(3);
        await js(`(async () => { iv.answers[0] = ${q(LONG)}; iv.feedback[0] = await call("getFeedback", { resume: $("#resume").value, jd: $("#jd").value, question: iv.questions[0].question, answer: iv.answers[0], provider: "mock" }); recordTry(iv.feedback[0]); saveStoryAs(null, { fallback: "I fixed the login bug." }); renderFit; await saveNow(); })().then(() => 1)`);
        const views = {
          hall: `go("hall")`, learn: `bridge.open()`, fit: `openFit()`, chat: `openChat()`, stories: `tell.visit()`,
          setup: `openSetup()`, question: `go("interview", () => { iv.finished = false; iv.i = 0; ivShow("question", "forward", renderQuestion); })`,
          long: `$("#iv-answer").value = ${q(LONG)}; updateWords(); sayMode("check")`, fix: `$("#iv-answer-view").hidden = true; $("#iv-feedback-view").hidden = false; renderFeedback(iv.feedback[0])`,
          card: `ivShow("summary", "forward", renderSummary)`, desk: `OPEN.setup(); desk("resume")`, job: `desk("job")`, when: `desk("when")`,
        };
        const main = { hall: "#go-interview", learn: ".lamps-view .next", fit: "#to-interview", chat: "#chat-send, #chat-speak", stories: "#tell-actions .next", setup: "#iv-start", question: "#iv-speak", long: "#iv-right", fix: "#iv-fix .next", card: "#iv-save-card", desk: "#resume-next", job: "#job-next", when: "[data-when=week]" };
        for (const [w, h] of [[1360, 860], [1100, 700], [760, 560], [1680, 1000]]) {
          win.setSize(w, h); await sleep(250);
          for (const [name, open] of Object.entries(views)) {
            await js(`{ ${open}; } 1`);
            if (name === "learn") await until("lamps", `document.querySelectorAll(".bulb-btn").length > 2`);
            if (name === "fit") await until("fit", `!document.querySelector("#fit-result").hidden`);
            await sleep(120);
            const wrong = await js(LOOK); if (wrong) bad(`${w}×${h} ${name}:`, wrong);
            const can = await js(`(() => { const n = [...document.querySelectorAll(${q(main[name])})].find((x) => !x.disabled && x.checkVisibility({ checkVisibilityCSS: true })); if (!n) return "no main button"; n.scrollIntoView({ block: "nearest" }); const r = n.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return t && (t === n || n.contains(t)) ? "" : "main button covered by " + (t ? t.id || t.className || t.tagName : "the edge"); })()`);
            if (can) bad(`${w}×${h} ${name}: ${can}`);
            await writeFile(path.join(dir, `${w}-${name}.png`), (await win.webContents.capturePage()).toPNG());
          }
        }
      },
    };
    try {
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      await parts[part]();
    } catch (err) {
      bad(err.message);
      await writeFile(path.join(dir, "fail.png"), (await win.webContents.capturePage()).toPNG()).catch(() => {});
    }
    console.log(failed ? `[${part}] ${failed} problem(s) in ${took()}` : `[${part}] all good in ${took()}`, "|", dir);
    app.exit(failed ? 1 : 0);
  });
}
