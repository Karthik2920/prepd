# Prepd: product spec

> The original plan, kept for history. For Prepd as it is today, see [README.md](README.md) and [ROADMAP.md](ROADMAP.md).

*Formerly "Rehearse". Name chosen 2026-12-19; trademark and domain check pending.*

Prepare for a specific job with your own resume, using the AI account you already have.

## Who it's for
Job seekers who want feedback tied to a real job description. People who already use
Claude Code, Codex or Gemini CLI can use their own login; everyone else gets a free built-in model.

## Product shape
A downloadable desktop app (macOS and Windows), built with Electron.

## Features

### Version 1
1. **Workspace**: upload a resume (PDF or pasted text) and paste a job description. Every feature uses this pair.
2. **Fit Analysis**: the JD broken into requirements (must-have or nice-to-have, weighted); each marked
   met, partial or missing, with the exact resume line as proof. Visuals: match bar, skills chart, gap list.
   Talking points: what to lead with and how to say it.
3. **Mock Interview**: tailored questions, answers typed or spoken, scores, an improved answer
   with [placeholders] for missing facts, and a summary report.
4. **Chat**: a coach that already knows the resume and JD.

### Version 1.5
**Practice Room** (voice first): the question and a script appear on screen like a video call; the user
speaks the answer aloud. The app transcribes on the user's computer (Whisper, with word timings) and reports:
- Fluency: pace (words per minute), long pauses, filler words, restarts
- Accuracy: how closely the script was followed, and where the user stumbled
- Voice: volume steadiness, pitch variety (monotone vs engaged)
- Language: grammar and hedging, judged by the AI from the transcript only
- "Confidence" is a summary of these measured signals, with reasons shown, never read from a face.

Practice ladder: **Read** (full script), **Cue** (bullet hints only), **Live** (question only).
Audio is processed locally and never uploaded; only the transcript goes to the chosen AI.
Note: the Web Speech API does not work inside Electron, so speech-to-text uses on-device Whisper.

### Version 2
- **Practice Room camera**: eye contact via an on-device face tracker (MediaPipe); optional local recording to rewatch.
  Video is never uploaded. The app explains camera and microphone permissions before the OS asks.
5. **Learn**: videos, articles and code repos for the user's gaps. Links come only from real search
   APIs (YouTube, GitHub, web); the AI ranks and explains them but never invents a link.

## Choosing a model
| Option | How it works |
|---|---|
| Claude | Runs the user's installed Claude Code (`claude -p`) with their own login |
| ChatGPT | Runs the user's installed Codex (`codex exec`) with their own login |
| Gemini | Runs the user's installed Gemini CLI with their own login |
| Built-in | A free Gemini model through a small Prepd server, with a daily limit; always works |

The app detects which CLIs are installed and signed in, and shows a setup guide for the rest.

## Principles
- **The AI suggests, code verifies.** Quotes, links and numbers are checked against real sources (`_ground.js`).
- **Untrusted input stays data.** Resume, JD and answers are fenced in tags; the model is told to ignore instructions inside them.
- **CLIs can't touch the computer.** Every call runs with tools off (Claude) or read-only sandbox (Codex),
  in an empty temporary folder.
- **Private by default.** No accounts, no cloud database. History is a file on the user's computer.
  Text goes only to the AI provider the user picked.
- **Model text is never treated as HTML** (rendered with textContent).

## Before public launch
- Read each AI vendor's current terms on third-party tools running their CLI; word the feature to match.
- Code signing: Apple Developer ID (macOS) and a Windows signing certificate, or accept install warnings.
- Privacy notice in the app and README.

## Build plan (one layer at a time)
1. ✅ Grounding guard (`_ground.js` + tests)
2. ✅ Prompts and schemas (`_prompts.js` + tests)
3. ✅ Provider adapter: one `ask({ system, prompt, schema })` for Claude, Codex, Gemini, built-in and a mock; CLI detection
4. ✅ Engine: questions, feedback, fit analysis and chat, using prompts + adapter + guard (tested with the mock)
5. ✅ Electron shell: window, safe bridge (IPC), engine wired in
6. ✅ UI: Resume, Job and Fit pages: file upload (PDF, Word), job links, tabs, animations
7. ✅ UI: Mock Interview, one question per page: setup, STAR cue hints (show/hide), voice answers (on-device Whisper), scored feedback, highlighted placeholders, summary, copy report
8. ✅ UI: Chat
9. Ember redesign: one Setup page (resume + job + AI cards), nav Setup → Interview → Chat → Fit
   - 9a. ✅ Structure and dark Ember look (glow canvas, frosted panels)
   - 9b. ✅ Light "dawn" mode + follow the Mac setting + toggle
   - 9c. ✅ GSAP motion on every page
10. ✅ Saving: resume, jobs, interviews and chats kept on this Mac; several jobs, one workspace each
11. ✅ Follow-up questions (the interviewer probes your answer)
12. ✅ Delivery feedback on spoken answers: pace, fillers, pauses, hedging, then energy and pitch
13. ✅ Progress over time; answer timer; story bank (STAR stories mapped to questions)
14. ✅ Better scoring (seniority level, credibility, stands-out) and one targeted drill per answer;
    summary compared with last time; Fit: ATS keyword check in code + grounded bullet rewrites
15. ✅ More interview types: company style, recruiter screen, salary negotiation, "Tell me about yourself"
    builder, questions to ask them, "Defend your resume"; debrief after a real interview
16. ✅ Export report (PDF/Markdown); spoken questions + mic check (Practice Room, v1.5)
17. ✅ Free fallback: local AI through Ollama (a hosted option can still be added at launch)
18. Packaging: installers, icons, signing, auto-update, GitHub Releases, README
19. v2: technical rounds (code runner, design whiteboard, AI-assisted coding), scenario rounds, camera feedback, Learn

Then v1.5 (Practice Room, voice) and v2 (camera, Learn), each planned in steps when we get there.
