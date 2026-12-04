# KiroShadow requirements

## Goal
Let a Kiro user see how an agent tested their web form, and why it passed or failed, without knowing anything about testing.

## Requirements (EARS)
1. WHEN the agent is asked to test a form, THE system SHALL open the page in a headless browser and detect its fields without selectors from the user.
2. THE system SHALL run at least three data sets per form: valid, invalid, and edge-case, and optionally empty and XSS.
3. WHEN a case runs, THE system SHALL save a screenshot after filling and after submitting.
4. THE system SHALL record the whole run as a WebM video and record the video time of every step.
5. THE system SHALL compare each result screenshot with the first case and save a highlighted pixel diff.
6. THE system SHALL judge every case against what was expected (accepted, rejected, safe) and give the reason in plain language.
7. THE system SHALL save everything in `.kiro/test-assets/<run-id>/`, including `report.html`, `report.md` and `results.json`.
8. THE system SHALL mask password values in reports.
9. IF video encoding is unavailable, THEN THE system SHALL still produce screenshots and reports.
10. THE system SHALL keep only the newest N runs (default 20).

## Beyond forms
11. WHEN the agent writes an end-to-end test, THE system SHALL run its steps (open, click, type, press, select, wait, expect text/visible/url) and capture a screenshot at each key step and at the moment of failure (`test_page`).
12. WHEN asked to check page loading, THE system SHALL capture frames during loading, measure load time and first paint, detect a splash or loading screen, and flag blank pages, errors and failed requests (`load_check`).
13. WHEN asked to check appearance, THE system SHALL compare screenshots with a saved baseline at desktop, tablet and mobile sizes, highlight changed pixels, and flag sideways scrolling and broken images (`visual_check`).
14. THE system SHALL show a live view of the browser while any run is in progress.
15. THE system SHALL compare two runs and report fixed and regressed cases (`compare_runs`).
