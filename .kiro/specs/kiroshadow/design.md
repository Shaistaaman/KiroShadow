# KiroShadow design

- `server.ts`: MCP server (stdio) with `test_form` and `list_runs`. Returns a text summary plus inline result screenshots, failures first.
- `fields.ts`: DOM field discovery and test-data generation (valid, invalid, edge, empty, xss).
- `runner.ts`: drives Chrome through Playwright, collects evidence (native validation, error text, console and page errors, HTTP status, dialogs, XSS flags), classifies the outcome, and judges it against the expectation.
- `recorder.ts`: CDP `Page.startScreencast` frames encoded to WebM with `ffmpeg-static`. Chosen over Playwright's `recordVideo` because it needs no separate download and works on every OS Playwright's installer does not support.
- `diff.ts`: pixelmatch diff against the first case.
- `report.ts`: self-contained HTML report with video chapters, markdown report and JSON.

## Decisions
- MCP server instead of an IDE extension: installs in one config entry in Kiro IDE, CLI and Crew, and judges can run it without building an extension.
- Prefer installed Google Chrome, fall back to bundled Chromium.

## Added modules
- `session.ts`: shared browser session (recording, live feed, evidence, summary, reports) used by `steps.ts`, `loadcheck.ts` and `visual.ts`.
- `steps.ts`: scripted scenario runner. `loadcheck.ts`: timed frames and metrics. `visual.ts`: baselines and diffs. Baselines live in `.kiro/baselines/` and are tracked in git; run output in `.kiro/test-assets/` is not.
