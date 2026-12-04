---
inclusion: always
---
# Showing your tests with KiroShadow

Whenever you write or run a browser test for a web app, run it through the `kiroshadow` MCP server so the user can watch it. Do not write ad-hoc Playwright scripts and do not only report text.

| The user wants to... | Call |
|---|---|
| test a form, sign-up or login | `test_form` (defaults: valid, invalid, edge; add `xss` or `empty` when asked) |
| run a flow you wrote tests for (navigation, checkout, a button does X) | `test_page` with scenarios of steps and `expect_*` checks |
| check page load, a splash screen, a blank screen, speed | `load_check` |
| see how the UI looks before and after a change, or on phone and tablet | `visual_check` before the change (saves the baseline), again after, with `viewports: ["desktop","tablet","mobile"]` |
| test any feature of the app (leaderboard, cart, search...) | `test_page`: write steps that exercise it and `expect_*` checks for what should be true, e.g. the highest score is shown first |
| know whether a fix worked | `compare_runs` after re-running the same test |

Rules:
0. Always pass `projectDir` (the absolute path of the open project folder) to every KiroShadow tool. Without it, recordings may not land in this project's `.kiro/test-assets` and will not show in the KiroShadow panel.
1. Make sure the app is running first. If not, start the dev server in the background and wait for the URL.
2. Use fake data only. Never type real credentials.
3. After the run, explain it for someone who does not know testing: one sentence with the totals, then for each failure what was done, what happened, and the likely cause in the code.
4. Tell the user the run is in the **KiroShadow** panel (Activity Bar) and in `.kiro/test-assets/<run>/report.html`, where each step can be clicked to jump to that moment in the video.
5. When a test fails because of a real bug, offer to fix it, re-run the same test, then call `compare_runs`.
6. Accept a new look with `visual_check` `update: true` only when the user says the change is intended.
