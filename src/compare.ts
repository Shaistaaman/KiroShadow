import fs from "node:fs";
import path from "node:path";
import type { RunResult } from "./runner.js";

function load(root: string, id: string): RunResult {
  return JSON.parse(fs.readFileSync(path.join(root, id, "results.json"), "utf8"));
}

export function listRunIds(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((d) => fs.existsSync(path.join(root, d, "results.json"))).sort();
}

/** Compare two runs case by case. Defaults to the two newest runs (before = older, after = newer). */
export function compareRuns(root: string, beforeId?: string, afterId?: string) {
  const ids = listRunIds(root);
  const after = afterId ?? ids[ids.length - 1];
  const before = beforeId ?? ids[ids.length - 2];
  if (!before || !after) throw new Error("Need at least two runs to compare.");
  const a = load(root, before);
  const b = load(root, after);
  const rows = b.cases.map((c) => {
    const prev = a.cases.find((x) => x.name === c.name);
    let change = "new case";
    if (prev) change = prev.verdict === c.verdict ? "unchanged" : prev.verdict === "fail" && c.verdict === "pass" ? "fixed" : c.verdict === "fail" ? "regressed" : "changed";
    return { name: c.name, before: prev?.verdict ?? "-", after: c.verdict, change, reasonNow: c.reasons[0] ?? "" };
  });
  const md = [
    `# Run comparison`,
    "",
    `Before: \`${before}\` (${a.summary.pass}/${a.summary.total} passed)`,
    `After: \`${after}\` (${b.summary.pass}/${b.summary.total} passed)`,
    "",
    "| Case | Before | After | Change |",
    "|---|---|---|---|",
    ...rows.map((r) => `| ${r.name} | ${r.before} | ${r.after} | ${r.change} |`),
  ].join("\n");
  fs.writeFileSync(path.join(root, after, "comparison.md"), md);
  return { before, after, rows, md };
}
