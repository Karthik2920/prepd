// `npm run smoke:flow`: drives the real window through the fast path with the practice AI.
// Start → speak → one fix → retry → surprise → card → The Room → fix → Bridge → Fit → Chat.
import { tmpdir } from "node:os";
import path from "node:path";
import { nativeTheme } from "electron";
import { mkdir, writeFile } from "node:fs/promises";

// PREPD_FLOW=1 runs the interview, 2 Bridge/Fit/Chat/Stories, 3 the other start choices and AI failures. They can run side by side.
export function runFlowTest(win, app, part) {
  let failed = 0;
  win.webContents.on("console-message", (d) => { if (d.level === "error") { failed++; console.log("PAGE ERROR:", d.message); } });
  win.webContents.once("did-finish-load", async () => {
    const js = (code) => win.webContents.executeJavaScript(code);
    const dir = path.join(tmpdir(), "prepd-shots-flow");
    await mkdir(dir, { recursive: true });
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (what, code, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(code)) return; await sleep(80); } throw new Error(`Timed out: ${what}`); };
    const ok = async (name, code) => { const v = await js(code); if (!v) failed++; console.log(v ? "ok  " : "FAIL", name); };
    const shot = async (name) => { await sleep(1100); await writeFile(path.join(dir, `${name}.png`), (await win.webContents.capturePage()).toPNG()); };
    const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click(); 1`);
    const press = (text) => js(`{ const b = [...document.querySelectorAll("button")].find((x) => x.offsetParent && x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) throw new Error("No button: ${text}"); b.click(); } 1`);
    const type = (sel, t) => js(`{ const a = document.querySelector(${JSON.stringify(sel)}); a.value = ${JSON.stringify(t)}; a.dispatchEvent(new Event("input")); } 1`);
    const answering = `!document.querySelector("#iv-question").hidden && !document.querySelector("#iv-answer-view").hidden`;
    const feedback = `!document.querySelector("#iv-feedback-view").hidden && document.querySelector("#iv-fix").textContent.length > 5`;
    const reply = async (t) => { await type("#iv-answer", t); await click("#iv-right"); await sleep(300);
      await until("feedback or follow-up", `(${feedback}) || !document.querySelector("#iv-follow").hidden`);
      if (!(await js(feedback))) { await click("#iv-left"); await until("feedback", feedback); } await sleep(700); };
    try {
      await until("AI list", `document.querySelector("#provider option[value=mock]") !== null`);
      await js(`{ const p = document.querySelector("#provider"); p.value = "mock"; p.dispatchEvent(new Event("change")); room.muted = true; } 1`);
      await click("#sample");
      await until("sample", `document.querySelector("#jd").value.length > 100`);
      await js(`document.querySelector("#ai").open = false; 1`);
      await shot("1-setup");

      if (part === "3") {
        // Dark, small window: the "In minutes" and "A week" paths, a slow AI, and an AI that fails.
        nativeTheme.themeSource = "dark";
        win.setSize(1024, 640);
        await js(`window.realCall = window.call; window.release = null; 1`);
        // Slow: the rest of the questions arrive only after the first answer is done.
        await js(`window.call = async (name, x) => { if (name === "generateQuestions") await new Promise((r) => { window.release = r; }); return realCall(name, x); }; 1`);
        await press("In minutes");
        await click("#go-interview");
        await until("first question", answering);
        await reply("I build small tools that save people time, and I want to do that here.");
        await ok("no follow-up when short on time", `!iv.followUps[0]`);
        // This window is hidden and barely draws, so a screenshot may catch an entrance animation at its start.
        await shot("20-dark-fix");
        await press("Next question");
        await until("waiting is shown", `!document.querySelector("#iv-fix-thinking").hidden`);
        await shot("21-dark-waiting");
        await js(`release(); 1`);
        await until("question 2 after the wait", `${answering} && iv.i === 1`);
        await ok("three questions", `iv.questions.length === 3`);
        await sleep(600);
        await press("Skip this question");
        await until("question 3", `${answering} && iv.i === 2`);
        await sleep(600);
        await press("Skip and finish");
        await until("card without a surprise", `!document.querySelector("#iv-summary").hidden && iv.questions.length === 3`);
        await shot("22-dark-card");
        await press("Hear what they said");
        await until("panel", `document.querySelectorAll("#room-talk li").length >= 1`);
        await press("Skip to the vote");
        await until("votes", `document.querySelector("#room-seats .yes, #room-seats .no, #room-seats .unsure") !== null`);
        await shot("23-dark-room");
        // Failing: you keep your answer, see why, and can still finish.
        await click("[data-go=setup]");
        await sleep(700);
        await js(`window.call = async (name, x) => { if (["generateQuestions", "surprise", "panel", "storyIdeas", "shapeStory"].includes(name)) throw new Error("The AI is busy."); return realCall(name, x); }; 1`);
        await press("Tomorrow");
        await click("#go-interview");
        await until("first question again", `${answering} && iv.i === 0 && iv.questions.length === 1`);
        await reply("I fixed a login bug for 300 users and wrote the test that keeps it fixed.");
        await click("#iv-right");
        await until("general ideas when the AI can't help", `document.querySelector("#tell-body .starter")?.textContent.includes("A problem you solved")`);
        await click("#tell-body .starter");
        await sleep(500);
        await press("I'd rather type");
        await type("#story-text", "The server crashed and I restarted it.");
        await press("Done");
        await until("says it failed", `document.querySelector("#story-status").textContent.includes("What you said is safe")`);
        await press("Keep it as I said it");
        await until("kept as said", `store.stories.length === 1 && store.stories[0].text === "The server crashed and I restarted it."`);
        await sleep(500);
        await press("Next question");
        await until("the reason is shown", `document.querySelector("#iv-fix-status").textContent.includes("The AI is busy")`);
        await ok("the button says Finish", `document.querySelector("#iv-right").textContent === "Finish"`);
        await shot("24-dark-failed");
        await click("#iv-right");
        await until("card after a failure", `!document.querySelector("#iv-summary").hidden && document.querySelector(".take-row") !== null`);
        await sleep(600);
        await press("Hear what they said");
        await until("room says why", `document.querySelector("#room-status").textContent.includes("The AI is busy")`);
        await js(`window.call = realCall; 1`);
        await press("Try again");
        await until("room recovers", `document.querySelectorAll("#room-talk li").length >= 1`);
        // A week: Bridge first.
        await click("[data-go=setup]");
        await sleep(700);
        await press("A week or more");
        await click("#go-interview");
        await until("bridge", `!document.querySelector("#page-bridge").hidden && document.querySelectorAll(".skill").length >= 3`);
        await shot("25-dark-bridge");
        await ok("choice is remembered", `store.when === "week"`);
        await ok("footer button reachable", `(() => { const b = [...document.querySelectorAll("#page-bridge .page-foot .btn")].at(-1).getBoundingClientRect(); return b.bottom <= innerHeight && b.top > 0; })()`);
      } else {
      if (part !== "2") {
      // Start: the first question is there at once; speak it, hear it back, get one fix.
      const t0 = Date.now();
      await click("#go-interview");
      await until("first question", `${answering} && document.querySelector("#iv-q").textContent === "Tell me about yourself."`);
      console.log(`ok   talking ${Date.now() - t0} ms after Start`);
      await press("Help me start");
      await until("first lines", `document.querySelector("#iv-start-help .lead-line")?.textContent.length > 20`);
      await shot("2-first-question");
      await click("#iv-speak");
      await until("recording", `!document.querySelector("#iv-recorder").hidden`);
      await sleep(8000);
      await click("#iv-stop");
      await until("transcript", `document.querySelector("#iv-recorder").hidden`, 180_000);
      await ok("voice became text", `document.querySelector("#iv-answer").value.length > 20`);
      await reply(await js(`document.querySelector("#iv-answer").value`));
      await ok("one fix, details hidden", `document.querySelector("#iv-feedback-view").classList.contains("brief") && !document.querySelector("#iv-notes").offsetParent`);
      await ok("own recording can play", `new Promise((r) => { const a = new Audio(iv.tries[0][0].url); a.oncanplaythrough = () => r(a.duration > 3); a.onerror = () => r(false); })`);
      await shot("3-one-fix");
      await press("Scores and");
      await ok("details open", `Boolean(document.querySelector("#iv-notes").offsetParent)`);
      await shot("3b-details");
      await press("‹ Just the fix");
      await press("Try it again");
      await until("retry", `${answering} && document.querySelector("#iv-answer").value === ""`);
      await reply("I'm a junior engineer who likes making slow work fast. At Brightline I built a Python service that matched delivery routes to drivers, and it cut manual scheduling time by 40%. I also wrote the tests and set up GitHub Actions. I want this role because your platform team builds tools other people rely on every day.");
      await ok("improvement shown", `document.querySelector(".fix-tag.up") !== null && iv.tries[0].length === 2`);
      await shot("4-better");

      // One story, told out loud. No typing.
      await press("Next: tell one story");
      await until("three ideas", `!document.querySelector("#iv-story").hidden && document.querySelectorAll("#tell-body .starter").length === 3`);
      await ok("ideas come from the resume", `[...document.querySelectorAll("#tell-body .starter span")].every((x) => document.querySelector("#resume").value.includes(x.textContent.replace(/…$/, "").trim()))`);
      await shot("4a-pick-story");
      await click("#tell-body .starter");
      await until("asked to talk", `document.querySelector("#story-speak").offsetParent !== null`);
      await sleep(600);
      await shot("4b-tell");
      await click("#story-speak");
      await until("story recording", `!document.querySelector("#story-recorder").hidden`);
      await sleep(5000);
      await click("#story-stop");
      await until("asks for the missing part", `document.querySelector("#tell-title").textContent.includes("How did it end?")`, 120_000);
      await shot("4c-missing");
      await press("I'd rather type");
      await type("#story-text", "Every endpoint was tested before launch.");
      await press("Done");
      await until("story to remember", `document.querySelector(".tell-card .chain") !== null`);
      await ok("saved with steps", `store.stories.length === 1 && store.stories[0].steps.length >= 2 && store.stories[0].seed.length > 10`);
      await shot("4d-story");
      await press("Practise it");
      await sleep(500);
      await press("I'd rather type");
      await type("#story-text", "Every endpoint was tested.");
      await press("Done");
      await until("steps marked", `document.querySelector("#tell-body .chain .got") !== null && document.querySelector("#tell-body .chain .miss") !== null`);
      await shot("4e-practise");
      await press("Next question");
      await until("question 2", `${answering} && iv.i === 1`);
      await ok("a story takes one question's place", `iv.questions.length === 4`);
      for (let n = 1; n < 4; n++) {
        await reply(n === 2 ? "I fixed it with my team." : "I reproduced the login bug, found the missing validation, fixed it and added 1 regression test so it could not come back. After that I watched the logs for a week to be sure, and I showed the team how to test it.");
        if (n === 1) { await click(".keep button"); await until("kept", `document.querySelector(".kept") !== null`); await ok("one tap keeps an answer", `store.stories.length === 2`); await shot("4f-kept"); }
        await click("#iv-right");
        await until(`question ${n + 2}`, `${answering} && iv.i === ${n + 1}`);
        await sleep(500);
      }
      await ok("surprise comes last, without hints", `iv.questions[4].surprise && document.querySelector("#iv-hints-body").hidden && document.querySelector("#iv-kicker").textContent.includes("haven't prepared")`);
      await click("#iv-hints-toggle");
      await ok("clue on request", `document.querySelector("#iv-outline").textContent.includes("Clue")`);
      await shot("5-surprise");
      await reply("Our plan for the lab sessions changed the night before, so I rewrote the assignment and told everyone early.");
      await click("#iv-right");
      await until("card", `!document.querySelector("#iv-summary").hidden && document.querySelectorAll(".take-row").length >= 3`);
      await ok("card proves the improvement", `document.querySelector(".take-proof") !== null`);
      await until("questions to ask them", `iv.asks.length >= 2`);
      await shot("6-card");

      // The Room, then back in to fix the answer that decided it.
      await press("Hear what they said");
      await until("panel", `document.querySelectorAll("#room-talk li").length >= 1`);
      await shot("7-room-talking");
      await press("Skip to the vote");
      await until("votes", `document.querySelector(".vote.no") !== null`);
      await ok("every quote is really theirs", `[...document.querySelectorAll("#room-talk q")].every((q) => iv.answers.join(" ").includes(q.textContent))`);
      await shot("8-room-vote");
      const at = await js(`iv.panel.deciding_question - 1`);
      await press("Go back in");
      await until("back in", `${answering} && iv.i === ${at} && iv.returnRoom`);
      await reply("I owned the validation fix myself. I tested it against real logins, and reports stopped that week.");
      await press("Leave the room again");
      await until("second panel", `document.querySelectorAll("#room-talk li").length >= 1 && iv.panel.before`);
      await press("Skip to the vote");
      await until("votes changed", `document.querySelector("#room-title").textContent.startsWith("Three yeses")`);
      await ok("changed votes are shown", `document.querySelector("#room-seats").textContent.includes("No → Yes")`);
      await shot("9-room-again");
      await press("Done");
      await until("card again", `!document.querySelector("#iv-summary").hidden`);
      await sleep(700);

      // Leaving The Room mid-sentence stops it.
      await press("Hear what they said");
      await until("replay", `document.querySelectorAll("#room-talk li").length >= 1`);
      await click("[data-go=bridge]");
      await until("map", `document.querySelectorAll(".skill").length >= 3`);
      const lines = await js(`document.querySelectorAll("#room-talk li").length`);
      await sleep(2500);
      await ok("the room stops when you leave", `document.querySelectorAll("#room-talk li").length === ${lines}`);
      await click("[data-go=setup]");
      await until("asks how the interview went", `document.querySelector("#after").offsetParent !== null`);
      await shot("17-setup-after");

      // Everything survives a restart (except recordings, which are never saved).
      await js(`saveNow()`);
      win.webContents.reload();
      await sleep(1500);
      await until("reloaded", `typeof store !== "undefined" && store?.jobs?.length === 1`);
      await ok("saved: bridge, panel, tries, no audio", `(() => { const j = store.jobs[0], x = j.interviews[0]; return j.bridge.map.skills.length > 2 && x.panel.lines.length > 2 && x.tries[0].length === 2 && !JSON.stringify(x).includes("blob:"); })()`);
      }
      if (part !== "1") {
      await click("[data-go=bridge]");
      await until("map", `document.querySelectorAll(".skill").length >= 3`);
      await shot("10-bridge-map");
      const lit = await js(`document.querySelectorAll(".skill.lit").length`);
      await press("Learn it");
      await until("lesson", `document.querySelector(".quiz") !== null`);
      await press("The coat");
      await ok("wrong answer keeps you here", `![...document.querySelectorAll("#page-bridge .page-foot button")].some((b) => b.textContent === "Now say it" && b.offsetParent)`);
      await press("The ticket");
      await shot("11-lesson");
      await press("Now say it");
      await until("explain", `document.querySelector(".cues") !== null`);
      await type(".explain textarea", "It keeps a value");
      await press("Check my answer");
      await until("marked", `document.querySelector(".cues .miss") !== null`);
      await shot("12-explain-missing");
      const full = "It stores a value under a key, so I can look it up quickly when I need a customer by ID.";
      await press("Give me a hint"); await press("Show me an answer");
      await type(".explain textarea", full);
      await press("Check my answer");
      await until("seen the answer", `[...document.querySelectorAll("button")].some((b) => b.textContent === "Try without it")`);
      await ok("copying doesn't light it", `bridge.data.lit.length === 0`);
      await press("Try without it");
      await type(".explain textarea", full);
      await press("Check my answer");
      await until("passed", `[...document.querySelectorAll("button")].some((b) => b.textContent === "Light it up")`);
      await press("Light it up");
      await until("map again", `document.querySelectorAll(".skill").length >= 3`);
      await ok("one more skill lit", `document.querySelectorAll(".skill.lit").length === ${lit + 1}`);
      await shot("13-bridge-lit");

      await click("[data-go=fit]");
      await until("fit", `document.querySelectorAll("#fit-lead li").length >= 1 && !document.querySelector("#fit-result").hidden`);
      await shot("14-fit");
      await click("[data-go=chat]");
      await until("chat", `document.querySelectorAll(".starter").length === 3`);
      await shot("15-chat");
      // Stories from an older version are still there to read, fix or delete.
      await js(`store.stories.push({ id: "old-story-1", title: "Old story", text: "Typed long ago.", tags: [], updatedAt: 1 }, { id: "old-pitch-1", title: "Old pitch", text: "I am me.", tags: ["pitch"], updatedAt: 1 }); 1`);
      await click("[data-go=interview]");
      await sleep(700);
      await press("Your stories");
      await until("old ones listed", `document.querySelectorAll(".told .story-card").length === 2 && document.querySelectorAll("#tell-body .starter").length === 3`);
      await shot("16-stories");
      await press("Old story");
      await until("old one opens", `document.querySelector(".tell-card .full")?.textContent === "Typed long ago."`);
      await press("Fix the words");
      await until("its words can be fixed", `document.querySelector("#story-text").value === "Typed long ago."`);
      await type("#story-text", "Typed long ago. Then I fixed it.");
      await press("Done");
      await until("fixed in place", `store.stories.length === 2 && store.stories[0].text.includes("fixed it") && document.querySelector(".tell-card") !== null`);
      await ok("no Stories tab", `document.querySelector("[data-go=stories]") === null`);
      win.setSize(760, 700);
      await shot("18-setup-small");
      await ok("nothing runs off a small window", `document.querySelector("#main").scrollWidth <= document.querySelector("#main").clientWidth`);
      }
      }
    } catch (err) {
      failed++;
      console.log("FAIL", err.message);
      await shot("fail");
    }
    console.log(failed ? `FLOW: ${failed} problem(s)` : `FLOW part ${part}: all good`, "|", dir);
    app.exit(failed ? 1 : 0);
  });
}
