#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { runFormTests, type RunResult } from "./runner.js";
import { compareRuns } from "./compare.js";
import { setLiveStatus } from "./live.js";
import { runSteps, StepSchema } from "./steps.js";
import { runLoadCheck } from "./loadcheck.js";
import { runVisualCheck } from "./visual.js";

const DEFAULT_PROJECT = process.env.KIROSHADOW_PROJECT ?? process.cwd();
const projectDirSchema = z
  .string()
  .optional()
  .describe("Absolute path of the user's open project folder. ALWAYS pass it, so recordings are saved in <projectDir>/.kiro/test-assets for the KiroShadow panel.");

/** Where to save runs and baselines for a given project folder. */
function roots(projectDir?: string) {
  const project = projectDir && path.isAbsolute(projectDir) ? projectDir : DEFAULT_PROJECT;
  const out = process.env.KIROSHADOW_OUT && !projectDir ? process.env.KIROSHADOW_OUT : path.join(project, ".kiro", "test-assets");
  const baselines = process.env.KIROSHADOW_BASELINES && !projectDir ? process.env.KIROSHADOW_BASELINES : path.join(project, ".kiro", "baselines");
  return { out, baselines };
}
const KEEP = Number(process.env.KIROSHADOW_KEEP ?? 20);

function prune(root: string) {
  if (!fs.existsSync(root)) return;
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const d of dirs.slice(0, Math.max(0, dirs.length - KEEP))) fs.rmSync(path.join(root, d), { recursive: true, force: true });
}

function describe(run: RunResult): string {
  const s = run.summary;
  const lines = [
    `KiroShadow ran a ${run.kind ?? "form"} check on ${run.url} with ${s.total} case(s): ${s.pass} passed, ${s.fail} failed, ${s.warn} need a look${s.info ? `, ${s.info} informational` : ""}.`,
    "",
    ...run.cases.map((c) => `- ${c.verdict.toUpperCase()} "${c.name}"${c.expect ? ` (expected ${c.expect}, observed ${c.observed})` : ""}: ${c.reasons.join("; ")}`),
    "",
    `Visual report: ${path.join(run.dir, "report.html")}`,
    run.video ? `Video: ${path.join(run.dir, run.video)}` : "",
    `Assets folder: ${run.dir}`,
    "",
    "Tell the user to open report.html to watch how each case ran. Quote the reasons above when explaining failures.",
  ];
  return lines.filter((l) => l !== undefined).join("\n");
}

function reply(run: RunResult) {
  const content: any[] = [{ type: "text", text: describe(run) }];
  const ordered = [...run.cases].sort((a, b) => Number(b.verdict === "fail") - Number(a.verdict === "fail")).slice(0, 4);
  for (const c of ordered) {
    const rel = c.screenshots.diff && c.verdict === "fail" ? c.screenshots.diff : c.screenshots.result;
    if (!rel) continue;
    const file = path.join(run.dir, rel);
    if (fs.existsSync(file) && fs.statSync(file).size < 1_500_000) {
      content.push({ type: "text", text: `Screenshot: "${c.name}" (${c.verdict})` });
      content.push({ type: "image", data: fs.readFileSync(file).toString("base64"), mimeType: "image/png" });
    }
  }
  return { content };
}

async function guarded(projectDir: string | undefined, fn: (r: ReturnType<typeof roots>) => Promise<RunResult>) {
  const r = roots(projectDir);
  try {
    const run = await fn(r);
    prune(r.out);
    return reply(run);
  } catch (e: any) {
    setLiveStatus(r.out, { state: "error", message: e.message });
    return { isError: true, content: [{ type: "text" as const, text: `KiroShadow could not finish: ${e.message}` }] };
  }
}

const server = new McpServer({ name: "kiroshadow", version: "0.1.0" });

server.registerTool(
  "test_form",
  {
    title: "Haunt a form (test it in a headless browser)",
    description:
      "Opens a page in a headless browser, finds its form, fills it with several kinds of data (valid, invalid, edge-case; optionally empty and XSS), submits each, " +
      "and records a WebM video, step screenshots, pixel diffs, and a visual report into .kiro/test-assets/<run>/. " +
      "Use this whenever the user wants to test a form or sign-up/login flow in a running web app. Fields are auto-detected, so selectors are optional. " +
      "Provide `cases` only when the user gives specific data to try.",
    inputSchema: {
      url: z.string().url().describe("URL of the running app page that contains the form, e.g. http://localhost:5173/signup"),
      variants: z
        .array(z.enum(["valid", "invalid", "edge", "empty", "xss"]))
        .optional()
        .describe("Auto-generated data sets to try. Default: valid, invalid, edge."),
      cases: z
        .array(
          z.object({
            name: z.string(),
            description: z.string().optional(),
            values: z.record(z.string(), z.union([z.string(), z.boolean()])).describe("Field name/id/label -> value"),
            expect: z.enum(["accepted", "rejected", "safe"]).optional().describe("What should happen. Omit to just observe."),
          }),
        )
        .optional()
        .describe("Custom cases. Overrides `variants`."),
      formSelector: z.string().optional().describe("CSS selector of the form if the page has several"),
      submitSelector: z.string().optional().describe("CSS selector of the submit button"),
      video: z.boolean().optional().describe("Record a video (default true)"),
      projectDir: projectDirSchema,
    },
  },
  async (args) => {
    const R = roots(args.projectDir);
    try {
      const run = await runFormTests({ ...args, outRoot: R.out });
      prune(R.out);
      const content: any[] = [{ type: "text", text: describe(run) }];
      // Inline the result screenshots (failures first) so they show up in chat.
      const ordered = [...run.cases].sort((a, b) => Number(b.verdict === "fail") - Number(a.verdict === "fail")).slice(0, 4);
      for (const c of ordered) {
        const file = path.join(run.dir, c.screenshots.result);
        if (fs.statSync(file).size < 1_500_000) {
          content.push({ type: "text", text: `Screenshot: "${c.name}" after submit (${c.verdict})` });
          content.push({ type: "image", data: fs.readFileSync(file).toString("base64"), mimeType: "image/png" });
        }
      }
      return { content };
    } catch (e: any) {
      setLiveStatus(R.out, { state: "error", message: e.message });
      return { isError: true, content: [{ type: "text", text: `KiroShadow could not test the form: ${e.message}` }] };
    }
  },
);

server.registerTool(
  "test_page",
  {
    title: "Run scripted browser steps and record them",
    description:
      "Runs a scripted UI scenario (open, click, type, press, select, wait, expect text/visible/url, screenshot) in a headless browser and records video, a screenshot after each key step, and a report in .kiro/test-assets. " +
      "Use this to execute the end-to-end tests you wrote, such as navigation, a login flow, or a checkout. Failures include a screenshot of the moment it broke.",
    inputSchema: {
      url: z.string().url().describe("Start URL of the running app"),
      scenarios: z.array(z.object({ name: z.string(), description: z.string().optional(), steps: z.array(StepSchema).min(1) })).min(1),
      video: z.boolean().optional(),
      projectDir: projectDirSchema,
    },
  },
  async ({ projectDir, ...a }) => guarded(projectDir, (r) => runSteps({ ...a, outRoot: r.out })),
);

server.registerTool(
  "load_check",
  {
    title: "Check how a page loads",
    description:
      "Loads a page in a headless browser and captures frames at 0.15s, 0.6s, 1.5s and 3s plus the final state. Reports load time, first paint, whether a splash/loading screen showed, blank screens, console errors and failed requests. " +
      "Use when asked to test page loading, splash screens, or first impressions.",
    inputSchema: { url: z.string().url(), maxLoadMs: z.number().optional().describe("Load time limit in ms (default 3000)"), video: z.boolean().optional(), projectDir: projectDirSchema },
  },
  async ({ projectDir, ...a }) => guarded(projectDir, (r) => runLoadCheck({ ...a, outRoot: r.out })),
);

server.registerTool(
  "visual_check",
  {
    title: "Compare how a page looks before and after a change",
    description:
      "Screenshots a page at desktop/tablet/mobile sizes and compares it with a saved baseline in .kiro/baselines, highlighting changed pixels. The first call saves the baseline. " +
      "Also flags sideways scrolling and broken images. Call it before making a UI change (to save the baseline) and again after (to see the before/after). Set update=true to accept the new look.",
    inputSchema: {
      url: z.string().url(),
      name: z.string().describe("Short name for this page or component, e.g. 'home' or 'signup'"),
      viewports: z.array(z.enum(["desktop", "tablet", "mobile"])).optional().describe("Default: desktop"),
      threshold: z.number().optional().describe("Max % of changed pixels before failing (default 0.5)"),
      update: z.boolean().optional().describe("Replace the baseline with the current look"),
      selector: z.string().optional().describe("Capture only this element"),
      waitMs: z.number().optional(),
      projectDir: projectDirSchema,
    },
  },
  async ({ projectDir, ...a }) => guarded(projectDir, (r) => runVisualCheck({ ...a, outRoot: r.out, baselineRoot: r.baselines })),
);

server.registerTool(
  "list_runs",
  { title: "List past test runs", description: "Lists saved test runs in .kiro/test-assets with their pass/fail summary.", inputSchema: { projectDir: projectDirSchema } },
  async ({ projectDir }) => {
    const OUT_ROOT = roots(projectDir).out;
    if (!fs.existsSync(OUT_ROOT)) return { content: [{ type: "text", text: "No test runs yet." }] };
    const rows = fs.readdirSync(OUT_ROOT).sort().reverse().flatMap((d) => {
      const f = path.join(OUT_ROOT, d, "results.json");
      if (!fs.existsSync(f)) return [];
      const r = JSON.parse(fs.readFileSync(f, "utf8")) as RunResult;
      return [`${d}: ${r.summary.pass}/${r.summary.total} passed, ${r.summary.fail} failed. ${path.join(OUT_ROOT, d, "report.html")}`];
    });
    return { content: [{ type: "text", text: rows.join("\n") || "No test runs yet." }] };
  },
);

server.registerTool(
  "compare_runs",
  {
    title: "Compare two test runs",
    description: "Compares two saved runs case by case (default: the two newest) and reports which cases were fixed, regressed or unchanged. Use after fixing a bug and re-running test_form.",
    inputSchema: { before: z.string().optional().describe("Older run id"), after: z.string().optional().describe("Newer run id"), projectDir: projectDirSchema },
  },
  async ({ before, after, projectDir }) => {
    try {
      const r = compareRuns(roots(projectDir).out, before, after);
      return { content: [{ type: "text", text: r.md }] };
    } catch (e: any) {
      return { isError: true, content: [{ type: "text", text: e.message }] };
    }
  },
);

await server.connect(new StdioServerTransport());
