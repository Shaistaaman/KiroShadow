# Kiroween 2026 submission pack: KiroShadow

Fill the `<...>` placeholders before submitting.

## Category
**Frankenstein.** It stitches together a headless browser (Playwright and Chrome), the MCP protocol, a screencast-to-video encoder (ffmpeg), pixel diffing, and an IDE extension into one tool. (If you add a spookier panel design, **Costume Contest** is the alternative.)

Bonus prizes to tick: Best Demo (automatic), Bonus Blog Prize, Social Blitz Prize.

## Tagline
Don't trust the test summary. Watch the footage.

## Elevator pitch (179 characters)
A headless browser runs Kiro's UI tests (form fills, page loads, before/after visuals) and records video and screenshots in the IDE, so you can see how each test passed or failed.

## Text description

**The problem.** When an AI agent writes and runs UI tests, the user gets a chat message: "all tests passed." Most people can't tell whether the form was really filled, whether the page loaded or showed a blank screen, or whether the layout broke. They have to trust the agent.

**What KiroShadow does.** KiroShadow is an MCP server plus a Kiro extension that turns the agent's tests into something you can watch.

- `test_form` finds a form on its own and fills it with valid, invalid and edge-case data (plus blank and script-injection data on request).
- `test_page` runs any scripted flow the agent writes (click, type, press, expect text, expect URL) and screenshots every key step and the exact moment of failure.
- `load_check` captures frames while a page loads, measures load time and first paint, detects splash screens, and flags blank pages, console errors and failed requests.
- `visual_check` saves a baseline and later shows Before, After and a highlighted pixel diff at desktop, tablet and mobile sizes. It also flags sideways scrolling and broken images.
- `compare_runs` compares two runs and says which cases were fixed or broke.

Every run is saved in `.kiro/test-assets/<run>/` with a WebM video, step screenshots, diffs, and a report where each step can be clicked to jump to that moment in the video. Each verdict comes with a plain-language reason.

**In the IDE.** A new **KiroShadow** icon in the Activity Bar has two sections, **Test Screenshots** and **Test Videos**, with one folder per run, thumbnails, and pass/fail marks. A **Live View** opens by itself when a test starts and streams the headless browser while it works.

**Who it is for.** Anyone using an AI agent who is not a testing expert, and teams who want visible evidence of what the agent tested.

**How it is built.** TypeScript, the MCP SDK, Playwright driving Google Chrome, Chrome DevTools Protocol screencast frames encoded to WebM with ffmpeg, pixelmatch for diffs, and a plain JavaScript VS Code-style extension.

**Try it.** `npm install && npm run build`, open the folder in Kiro, start any web app, and ask: "Test the sign-up form at http://localhost:5173". The demo app has a planted bug (`npm run demo-app`).

## How Kiro was used

Edit this to match what you actually did. The items below describe what is in the repo.

- **Kiro IDE.** Built and tested in the IDE. The result also works in Kiro CLI and Crew because it is a standard MCP server. <Add which surfaces you actually tried.>
- **MCP.** The core of the project. `kiroshadow` exposes six tools. MCP let the agent drive a real browser and receive screenshots back in the chat, which the agent cannot do on its own.
- **Steering.** `.kiro/steering/kiroshadow.md` is always included. It maps a user request to the right tool (form, flow, page load, visual) and tells the agent how to explain results to a non-tester. The biggest effect was the rule to always run tests through the tool instead of writing throwaway scripts.
- **Hooks.** `.kiro/hooks/retest-on-ui-change.json` runs on `PostFileSave` for UI files. It asks the agent to re-run the form test and the visual check, so a regression shows up right after the edit.
- **Specs.** `.kiro/specs/kiroshadow/` has requirements in EARS form, a design with decisions, and a task list. Two decisions came from the spec stage: an MCP server instead of an IDE-only extension, and a custom screencast recorder.
- **Property-based testing.** `test/fields.test.mjs` uses fast-check on the test-data generators. It found a real bug on its first run: a "valid" number could fall below a field's `min` when `min` was above 30. The example-based demo never hit it.
- **End-to-end test.** `npm run e2e` drives all six tools through the real MCP protocol against the demo app, including the planted bug and a splash screen.
- **Custom agents / Powers / Crew.** <Not used. Say so, or add what you tried.>

**Design choice worth noting.** Playwright's built-in video recording needs a separate ffmpeg download that is unavailable on some systems (it failed on macOS 13). KiroShadow records Chrome screencast frames and encodes them with `ffmpeg-static`, which works anywhere and also feeds the live view.

## Demo video script (about 2:40)

Show the project working in Kiro on your own machine. Upload to YouTube as public. Avoid copyrighted music.

| Time | Screen | Say |
|---|---|---|
| 0:00 | Kiro with a chat message: "AI says: all tests passed ✅" | "When an AI agent tests your app, you get a message like this. You have to trust it. KiroShadow lets you watch." |
| 0:15 | Activity Bar: click the ghost icon (KiroShadow) | "This is KiroShadow, the new panel in Kiro. It's empty. Let's fill it." |
| 0:25 | Chat: "Test the sign-up form at localhost:4173" | "I ask Kiro to test my sign-up form." |
| 0:35 | Live View opens by itself, browser fills the form | "A headless browser opens inside Kiro. It finds the fields itself and tries valid, invalid and edge-case data. I can watch it live." |
| 1:00 | Chat reply: 2 passed, 1 failed, with screenshot | "Two pass. The edge case fails, and Kiro tells me why in plain words: a name with emoji crashes the page." |
| 1:15 | Panel: open the run, click the failed screenshot, then the video | "Every screenshot and the full video are saved here, grouped by run." |
| 1:30 | Open report, click the "Submit" chip, video jumps | "In the report I can click any step and jump to that moment." |
| 1:45 | Chat: "Fix it and re-test" then `compare_runs` result | "Kiro fixes the bug and re-runs. The comparison shows the edge case went from fail to pass." |
| 2:00 | Chat: "Check how the home page loads" then report with splash frames | "It also checks page load. Here it caught the splash screen, and flagged a missing image." |
| 2:15 | Chat: "Compare the look on phone and desktop" then diff image | "And before/after visuals. The red areas changed, and on mobile it caught a panel wider than the screen." |
| 2:30 | `.kiro` folder: steering, hook, spec, tests | "Built with MCP, steering, hooks, specs and property-based tests. That's KiroShadow. Don't trust the summary. Watch the footage." |

Tips: record at 1080p, use a clean workspace, zoom the editor font, run the demo app first, and rehearse once because the live view is the strongest moment.

## Blog post draft (Bonus Blog Prize)

Publish on dev.to, Hashnode or Medium during the submission period. It must say it was written for the Kiroween 2026 hackathon.

> **I built a ghost that haunts my AI's tests (Kiroween 2026)**
>
> *This post was written as part of the Kiroween 2026 hackathon.*
>
> My AI agent kept telling me "all tests passed." I had no idea what it actually did. So I built KiroShadow, an MCP server and Kiro extension that runs the agent's UI tests in a headless Chrome and records everything: a video, a screenshot at every step, before/after diffs, and a plain-language report. A ghost icon in Kiro's Activity Bar shows every run, and a live view lets you watch the browser while it works.
>
> Three things I learned building it with Kiro:
> 1. **Steering matters more than the tool.** The tool existed from the start, but the agent only used it reliably after I added a steering file that maps requests to tools.
> 2. **Property-based tests found a bug my demo never hit.** A generated "valid" number fell below a field's minimum.
> 3. **Check the platform before you trust a library.** Playwright's video recording would not install on my macOS 13, so I recorded Chrome's screencast frames and encoded them with ffmpeg myself. That also gave me the live view for free.
>
> Code: <GitHub URL>. Demo: <YouTube URL>.

## Social post draft (Social Blitz Prize)

Must start with the hashtag and be posted during the submission period.

> #KiroweenHackathon26 My favorite thing about @kiro_dev: MCP lets the agent do things it can't do alone. I built KiroShadow, a ghost that runs my AI's UI tests in a headless browser and leaves video, screenshots and diffs in the IDE. I stopped trusting "tests passed" and started watching the footage. <YouTube URL>

## Submission checklist

- [ ] New project, started on or after October 30, 2026.
- [ ] Public GitHub repo with the MIT license visible in the About section.
- [ ] `/.kiro` is in the repo and is **not** ignored. `.kiro/test-assets/` is git-ignored in this project, which could look like ignoring a `.kiro` sub-folder. Either delete that line from `.gitignore`, or keep it and force-add one sample run:
  `git add -f .kiro/test-assets/<one-run-folder>`
- [ ] README tells judges how to install and run it (done), and `npm run demo-app` plus `npm run demo` work from a fresh clone.
- [ ] A URL for judges to try the project. This is a local tool, so put the repo URL and add the setup steps in the private judge notes.
- [ ] Demo video under 3 minutes, public on YouTube.
- [ ] "How Kiro was used" section edited so every claim is true.
- [ ] Blog and social post links added to the submission.
- [ ] Submit before **December 4, 2026, 2:00 PM Pacific**.
