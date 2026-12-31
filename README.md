# Prepd

**Say it here before you say it there.** Prepd is a Mac app that interviews you out loud, with questions made from your resume and the job, then gives you one thing to fix.

[Website and download](https://karthiksaraf.dev/prepd) · [Privacy](https://karthiksaraf.dev/prepd/privacy) · [What's next](ROADMAP.md)

![Maya, the interviewer, at her desk](docs/share.jpg)

## Why

Most interview prep is reading. The interview is talking. Prepd gives people a place to say their answers out loud, hear what's weak, and try again before it counts.

## How it works

| | |
|---|---|
| ![The front desk](docs/desk.jpg) **1. Front desk.** Add a resume and a job, and say when the interview is. | ![The hallway](docs/hallway.jpg) **2. The hallway.** Every part of the app is a room you walk to. |
| ![The interview](docs/interview.jpg) **3. Your interview.** Maya asks out loud, and you answer out loud. | ![One thing to fix](docs/fix.jpg) **4. One fix.** The change that would help most, then you say it again. |
| ![The panel](docs/panel.jpg) **5. The panel.** Three interviewers talk about you after you leave. | ![Learn the job](docs/learn.jpg) **6. Learn the job.** The main ideas, for someone new to the field. |
| ![Your stories](docs/stories.jpg) **7. Your stories.** Tell them by talking. Prepd shapes them. | ![Chat](docs/chat.jpg) **8. Chat.** A coach that knows your resume and the job. |

## What makes it different

- **It checks the AI.** When Prepd quotes you, code confirms you really said it. Numbers you never gave are flagged.
- **It stays on your Mac.** Listening, voices and the free AI all run there. No account.
- **It's short.** One fix at a time, with the full scores only if you ask.

## How it's built

```mermaid
flowchart LR
  A[Resume and job] --> B[Questions]
  B --> C[You answer out loud]
  C --> D[Whisper turns it into text]
  D --> E[AI writes feedback]
  E --> F[Code checks the quotes and numbers]
  F --> G[One fix]
  G --> C
```

| Folder | What's in it |
|---|---|
| `desktop/` | The Electron app: window, microphone, voices, saving, updates |
| `ui/` | Everything you see: the rooms, sounds and animation |
| `engine/` | The interview itself: prompts, checks, AI providers, resume and job reading |
| `server/` | A small Vercel server: notes from the app, the Windows list, invite codes ([details](server/README.md)) |
| `site/prepd/` | The website, privacy page and installer |
| `test/`, `desktop/smoke.js` | Automated tests, and click-throughs of the real app |

**The AI.** The app people download uses a free model through [Ollama](https://ollama.com): `qwen2.5:7b`, or `llama3.2:3b` on Macs with less memory. Claude and ChatGPT plans show only when running from this folder, because their rules don't clearly allow a public app to use them.

**The voices.** Whisper listens and Kokoro speaks, both on the Mac.

## Run it

Needs Node 22 or later, and a Mac with an Apple chip.

```sh
npm install
npm run app          # open Prepd
npm test             # 105 tests
npm run smoke        # clicks through the real app, 6 parts at once (needs npm install in server/ too)
npm run build:mac    # makes the .dmg in dist/
```

## Release a new version

1. Change the version in `package.json`, then run the tests, `npm run smoke` and `npm run build:mac`.
2. Make a release in [prepd-download](https://github.com/Karthik2920/prepd-download) with the new `.dmg`.
3. Put the new version and SHA-256 in `scripts/install.sh`, and copy it to `site/prepd/`.
4. Update the download link in `site/prepd/index.html` and the number in `site/prepd/version.json`. The app reads that file to offer the new version.
5. Copy `site/prepd/` into the portfolio repo and push.

## Honest limits

- Just released. No results from real users yet.
- Mac with an Apple chip only. The app isn't signed with an Apple developer account, so the first opening takes an extra step.
- The free AI's advice can be general.
- The panel's vote is practice, not a prediction.

## Using this code

You're welcome to read it and learn from it. It has no open-source license, so please [ask](https://karthiksaraf.dev/#contact) before reusing it. Alex Morgan, whose resume appears in the samples and tests, is made up. The Bodoni Moda font belongs to its authors, under the [SIL Open Font License](https://openfontlicense.org).

Made by [Karthik Saraf](https://karthiksaraf.dev), built with Claude Code.
