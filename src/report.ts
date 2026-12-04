import fs from "node:fs";
import path from "node:path";
import type { CaseResult, RunResult } from "./runner.js";

const esc = (s: unknown) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ICON = { pass: "✅", fail: "💀", warn: "👻", info: "🔍" } as const;
const LABEL = { pass: "Passed", fail: "Failed", warn: "Needs a look", info: "Observed" } as const;

export function writeReports(run: RunResult) {
  fs.writeFileSync(path.join(run.dir, "results.json"), JSON.stringify(run, null, 2));
  fs.writeFileSync(path.join(run.dir, "report.md"), markdown(run));
  fs.writeFileSync(path.join(run.dir, "report.html"), html(run));
}

function headline(run: RunResult) {
  const s = run.summary;
  if (s.fail) return `${s.fail} of ${s.total} test${s.total > 1 ? "s" : ""} failed`;
  if (s.warn) return `${s.pass} passed, ${s.warn} need a look`;
  return `All ${s.total} tests passed`;
}

function markdown(run: RunResult) {
  const lines: string[] = [];
  lines.push(`# KiroShadow report: ${headline(run)}`, "");
  lines.push(`- Page: ${run.url}`, `- Run: \`${run.runId}\` (${run.durationSec}s, ${run.browser})`);
  if (run.video) lines.push(`- Video: [${run.video}](${run.video})`);
  lines.push(`- Visual report: [report.html](report.html)`, "");
  if (!run.kind || run.kind === "form") {
    lines.push("| Case | Expected | Observed | Result |", "|---|---|---|---|");
    for (const c of run.cases) lines.push(`| ${c.name} | ${c.expect ?? "-"} | ${c.observed} | ${ICON[c.verdict]} ${LABEL[c.verdict]} |`);
  } else {
    lines.push("| Case | Result | Summary |", "|---|---|---|");
    for (const c of run.cases) lines.push(`| ${c.name} | ${ICON[c.verdict]} ${LABEL[c.verdict]} | ${c.reasons[0] ?? ""} |`);
  }
  lines.push("");
  for (const c of run.cases) {
    lines.push(`## ${ICON[c.verdict]} ${c.name}`, "", c.description ? `${c.description}\n` : "");
    for (const r of c.reasons) lines.push(`- ${r}`);
    lines.push("", "**Input**", "");
    for (const [k, v] of Object.entries(c.values)) lines.push(`- ${k}: \`${String(v).replace(/\n/g, " ").slice(0, 60)}\``);
    if (c.shots) lines.push("", c.shots.map((x) => `![${x.label}](${x.file})`).join(" "));
    else lines.push("", `![filled](${c.screenshots.filled}) ![result](${c.screenshots.result})`);
    if (c.notes?.length) lines.push("", ...c.notes.map((n) => `- ${n}`));
    if (c.screenshots.diff) lines.push("", `Difference from "${run.cases[0].name}": ${c.diffPercent}% of pixels. ![diff](${c.screenshots.diff})`);
    const e = c.evidence;
    if (e.pageErrors.length) lines.push("", "Page errors:", ...e.pageErrors.map((x) => `- ${x}`));
    if (e.consoleErrors.length) lines.push("", "Console errors:", ...e.consoleErrors.map((x) => `- ${x}`));
    lines.push("");
  }
  return lines.join("\n");
}

function card(c: CaseResult, i: number, hasVideo: boolean) {
  const e = c.evidence;
  const chips = c.steps
    .map((s) => (hasVideo ? `<button class="chip" data-t="${s.t}" title="Jump to ${s.t}s in the video">${esc(s.label)}</button>` : `<span class="chip">${esc(s.label)}</span>`))
    .join("");
  const rows = Object.entries(c.values)
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td><code>${esc(String(v).replace(/\n/g, " ").slice(0, 70))}</code></td></tr>`)
    .join("");
  const evidence = [
    ...e.validationMessages.map((m) => `Browser validation: ${m}`),
    ...e.errorMessages.map((m) => `Page error text: ${m}`),
    ...e.successMessages.map((m) => `Page success text: ${m}`),
    ...e.pageErrors.map((m) => `Uncaught error: ${m}`),
    ...e.consoleErrors.map((m) => `Console error: ${m}`),
    ...e.failedRequests.map((m) => `Failed request: ${m}`),
    ...e.httpStatuses.map((m) => `Request: ${m}`),
    ...e.dialogs.map((m) => `Dialog: ${m}`),
  ];
  return `
  <section class="case ${c.verdict}" id="case-${i}">
    <header><span class="badge">${ICON[c.verdict]} ${LABEL[c.verdict]}</span><h2>${esc(c.name)}</h2>
      ${c.expect ? `<span class="meta">expected <b>${esc(c.expect)}</b> · observed <b>${esc(c.observed)}</b></span>` : ""}</header>
    ${c.description ? `<p class="desc">${esc(c.description)}</p>` : ""}
    <ul class="reasons">${c.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    <div class="chips">${chips}</div>
    <div class="shots">
      ${
        c.shots
          ? c.shots.map((x) => `<figure><img loading="lazy" src="${esc(x.file)}"><figcaption>${esc(x.label)}</figcaption></figure>`).join("")
          : `<figure><img loading="lazy" src="${esc(c.screenshots.filled)}"><figcaption>Filled in</figcaption></figure>
      <figure><img loading="lazy" src="${esc(c.screenshots.result)}"><figcaption>After submit</figcaption></figure>
      ${c.screenshots.diff ? `<figure><img loading="lazy" src="${esc(c.screenshots.diff)}"><figcaption>Changed pixels vs first case (${c.diffPercent}%)</figcaption></figure>` : ""}`
      }
    </div>
    ${c.notes?.length ? `<ul class="notes">${c.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    <details><summary>Input and evidence</summary>
      <table>${rows}</table>
      ${evidence.length ? `<ul class="evidence">${evidence.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    </details>
  </section>`;
}

function html(run: RunResult) {
  const s = run.summary;
  const hasVideo = Boolean(run.video);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KiroShadow: ${esc(run.url)}</title>
<style>
:root{--bg:#0e0b16;--card:#17122a;--line:#2b2347;--fg:#ece7ff;--dim:#9a90c4;--pass:#46d38a;--fail:#ff5b6e;--warn:#ffb454;--info:#7cb7ff;--accent:#a678ff}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a1a55 0,var(--bg) 60%);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 20px 80px}
h1{margin:0;font-size:28px}h1 small{display:block;font-size:14px;color:var(--dim);font-weight:400;margin-top:4px}
.summary{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0}.pill{padding:6px 14px;border-radius:99px;border:1px solid var(--line);background:var(--card)}
.pill.pass{color:var(--pass)}.pill.fail{color:var(--fail)}.pill.warn{color:var(--warn)}
video{width:100%;max-height:560px;background:#000;border-radius:12px;border:1px solid var(--line)}
.case{background:var(--card);border:1px solid var(--line);border-left:5px solid var(--info);border-radius:12px;padding:18px 20px;margin:22px 0}
.case.pass{border-left-color:var(--pass)}.case.fail{border-left-color:var(--fail)}.case.warn{border-left-color:var(--warn)}
.case header{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.case h2{margin:0;font-size:19px}
.badge{font-weight:600}.meta{margin-left:auto;color:var(--dim);font-size:13px}
.desc{color:var(--dim);margin:6px 0}.reasons{margin:8px 0;padding-left:20px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.chip{font:12px system-ui;background:#231b3f;color:var(--fg);border:1px solid var(--line);border-radius:99px;padding:3px 10px}
button.chip{cursor:pointer}button.chip:hover{border-color:var(--accent)}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}
figure{margin:0;background:#0b0813;border:1px solid var(--line);border-radius:8px;overflow:hidden}
figure img{width:100%;display:block;cursor:zoom-in}figcaption{padding:6px 10px;color:var(--dim);font-size:12px}
details{margin-top:12px}summary{cursor:pointer;color:var(--dim)}table{border-collapse:collapse;margin:8px 0}td{padding:3px 12px 3px 0;vertical-align:top}
code{color:#d6c7ff}.notes{font-size:13px;color:var(--dim);margin:10px 0 0;padding-left:20px}.evidence{font:12px ui-monospace,monospace;color:var(--dim)}
#lightbox{position:fixed;inset:0;background:#000d;display:none;align-items:center;justify-content:center;padding:20px;overflow:auto;cursor:zoom-out}
#lightbox img{max-width:100%;max-height:none}
</style></head><body><main>
<h1>👻 ${esc(headline(run))}<small>${esc(run.url)} · ${esc(run.startedAt.replace("T", " ").slice(0, 16))} · ${run.durationSec}s · ${esc(run.browser)}</small></h1>
<div class="summary">
  <span class="pill pass">✅ ${s.pass} passed</span><span class="pill fail">💀 ${s.fail} failed</span>
  <span class="pill warn">👻 ${s.warn} need a look</span>${s.info ? `<span class="pill">🔍 ${s.info} observed</span>` : ""}
</div>
${hasVideo ? `<video id="v" src="${esc(run.video!)}" controls preload="metadata"></video><p class="desc">Click a step below to jump to that moment in the recording.</p>` : ""}
${run.cases.map((c, i) => card(c, i, hasVideo)).join("\n")}
</main><div id="lightbox"><img></div>
<script>
const v=document.getElementById('v');
document.querySelectorAll('button.chip').forEach(b=>b.onclick=()=>{if(!v)return;v.currentTime=Math.max(0,parseFloat(b.dataset.t)-0.3);v.play();v.scrollIntoView({behavior:'smooth',block:'center'})});
const lb=document.getElementById('lightbox');
document.querySelectorAll('figure img').forEach(i=>i.onclick=()=>{lb.firstChild.src=i.src;lb.style.display='flex'});
lb.onclick=()=>lb.style.display='none';
</script></body></html>`;
}
