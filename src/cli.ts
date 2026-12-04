#!/usr/bin/env node
// Usage: node dist/cli.js <url> [variants,comma,separated]
import path from "node:path";
import { runFormTests } from "./runner.js";
import type { VariantName } from "./fields.js";

const url = process.argv[2];
if (!url) {
  console.error("Usage: kiroshadow <url> [valid,invalid,edge,empty,xss]");
  process.exit(1);
}
const variants = (process.argv[3]?.split(",") as VariantName[] | undefined) ?? undefined;
const out = process.env.KIROSHADOW_OUT ?? path.join(process.cwd(), ".kiro", "test-assets");

const run = await runFormTests({ url, outRoot: out, variants });
console.log(`\n👻 ${run.summary.pass} passed, ${run.summary.fail} failed, ${run.summary.warn} need a look`);
for (const c of run.cases) console.log(`  ${c.verdict.toUpperCase().padEnd(5)} ${c.name}: ${c.reasons.join("; ")}`);
console.log(`\nReport: ${path.join(run.dir, "report.html")}`);
process.exit(run.summary.fail ? 1 : 0);
