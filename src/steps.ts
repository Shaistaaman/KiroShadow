import { z } from "zod";
import { PACE, slug, type CaseResult, type RunResult, type Verdict } from "./runner.js";
import { caseBase, runSession } from "./session.js";

export const StepSchema = z.object({
  action: z.enum(["goto", "click", "fill", "press", "select", "check", "uncheck", "hover", "wait", "screenshot", "expect_text", "expect_not_text", "expect_visible", "expect_url"]),
  selector: z.string().optional().describe("CSS or Playwright selector, e.g. '#email' or 'text=Sign up'"),
  value: z.string().optional().describe("Text to type, option to select, key to press, or URL for goto"),
  text: z.string().optional().describe("Text or URL fragment for expect_* steps"),
  ms: z.number().optional().describe("Milliseconds for wait"),
  label: z.string().optional().describe("Human-readable name for this step, shown in the report"),
});
export type StepDef = z.infer<typeof StepSchema>;
export interface Scenario {
  name: string;
  description?: string;
  steps: StepDef[];
}

function describeStep(s: StepDef): string {
  if (s.label) return s.label;
  switch (s.action) {
    case "goto": return `Open ${s.value}`;
    case "click": return `Click ${s.selector}`;
    case "fill": return `Type into ${s.selector}`;
    case "press": return `Press ${s.value}`;
    case "select": return `Choose "${s.value}" in ${s.selector}`;
    case "check": return `Tick ${s.selector}`;
    case "uncheck": return `Untick ${s.selector}`;
    case "hover": return `Hover ${s.selector}`;
    case "wait": return s.selector ? `Wait for ${s.selector}` : `Wait ${s.ms ?? 500}ms`;
    case "screenshot": return "Screenshot";
    case "expect_text": return `Expect page to show "${s.text}"`;
    case "expect_not_text": return `Expect page not to show "${s.text}"`;
    case "expect_visible": return `Expect ${s.selector} to be visible`;
    case "expect_url": return `Expect URL to contain "${s.text}"`;
  }
}

export async function runSteps(opts: { url: string; outRoot: string; scenarios: Scenario[]; video?: boolean; viewport?: { width: number; height: number } }): Promise<RunResult> {
  return runSession({ kind: "steps", url: opts.url, label: opts.scenarios[0]?.name ?? "scenario", outRoot: opts.outRoot, video: opts.video, viewport: opts.viewport }, async (s) => {
    const out: CaseResult[] = [];
    let n = 0;
    for (const sc of opts.scenarios) {
      const c = caseBase(sc.name, sc.description ?? "");
      c.shots = [];
      s.resetEvidence(opts.url);
      const steps = sc.steps[0]?.action === "goto" ? sc.steps : [{ action: "goto" as const, value: opts.url }, ...sc.steps];
      const failures: string[] = [];
      for (const st of steps) {
        const label = describeStep(st);
        s.live(label, { case: sc.name, caseIndex: out.length + 1, caseTotal: opts.scenarios.length });
        let shotAfter = ["goto", "click", "press", "screenshot", "expect_text", "expect_not_text", "expect_visible", "expect_url"].includes(st.action);
        try {
          const p = s.page;
          const sel = st.selector ?? "";
          const T = { timeout: 4000 };
          switch (st.action) {
            case "goto": await p.goto(new URL(st.value ?? opts.url, opts.url).toString(), { waitUntil: "load" }); break;
            case "click": await p.locator(sel).first().click(T); break;
            case "fill": await p.locator(sel).first().fill(st.value ?? "", T); break;
            case "press": sel ? await p.locator(sel).first().press(st.value ?? "Enter", T) : await p.keyboard.press(st.value ?? "Enter"); break;
            case "select": await p.locator(sel).first().selectOption(st.value ?? "", T); break;
            case "check": await p.locator(sel).first().check(T); break;
            case "uncheck": await p.locator(sel).first().uncheck(T); break;
            case "hover": await p.locator(sel).first().hover(T); break;
            case "wait": sel ? await p.locator(sel).first().waitFor({ timeout: st.ms ?? 5000 }) : await p.waitForTimeout(st.ms ?? 500); break;
            case "screenshot": break;
            case "expect_text": await p.getByText(st.text ?? "", { exact: false }).first().waitFor({ state: "visible", timeout: 4000 }); break;
            case "expect_not_text":
              if (await p.getByText(st.text ?? "", { exact: false }).first().isVisible()) throw new Error(`"${st.text}" is visible`);
              break;
            case "expect_visible": await p.locator(sel).first().waitFor({ state: "visible", timeout: 4000 }); break;
            case "expect_url": await p.waitForURL((u) => u.toString().includes(st.text ?? ""), { timeout: 4000 }); break;
          }
          if (["click", "press", "goto"].includes(st.action)) await p.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
          await p.waitForTimeout(PACE());
          const step = { label, t: s.now(), screenshot: undefined as string | undefined };
          if (shotAfter) {
            step.screenshot = await s.shot(`${String(++n).padStart(2, "0")}-${slug(sc.name)}-${slug(label)}.png`);
            c.shots.push({ file: step.screenshot, label });
          }
          c.steps.push(step);
        } catch (e) {
          const msg = (e as Error).message.split("\n")[0];
          failures.push(`${label}: ${msg}`);
          const file = await s.shot(`${String(++n).padStart(2, "0")}-${slug(sc.name)}-FAILED-${slug(label)}.png`).catch(() => undefined);
          c.steps.push({ label: `FAILED: ${label}`, t: s.now(), screenshot: file });
          if (file) c.shots.push({ file, label: `Failed: ${label}` });
          break;
        }
      }
      const ev = { ...s.evidence(), urlAfter: s.page.url() };
      c.evidence = ev;
      let verdict: Verdict = "pass";
      c.reasons = [];
      if (failures.length) {
        verdict = "fail";
        c.reasons.push(...failures);
      } else c.reasons.push(`All ${steps.length} steps worked`);
      if (!failures.length && (ev.pageErrors.length || ev.consoleErrors.length)) {
        verdict = "warn";
        c.reasons.push(ev.pageErrors[0] ? `Uncaught error: ${ev.pageErrors[0]}` : `Console error: ${ev.consoleErrors[0]}`);
      }
      c.verdict = verdict;
      c.screenshots = { filled: c.shots[0]?.file ?? "", result: c.shots[c.shots.length - 1]?.file ?? "" };
      out.push(c);
    }
    return out;
  });
}
