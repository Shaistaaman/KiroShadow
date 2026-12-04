import { chromium, type Browser, type Page } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { discoverFields, generateCases, type FieldInfo, type GeneratedCase, type VariantName } from "./fields.js";
import { diffAgainstBaseline } from "./diff.js";
import { writeReports } from "./report.js";
import { Recorder } from "./recorder.js";
import { setLiveStatus } from "./live.js";

export type Expect = "accepted" | "rejected" | "safe";
export type Verdict = "pass" | "fail" | "warn" | "info";

export interface CaseInput {
  name: string;
  description?: string;
  values: Record<string, string | boolean>;
  expect?: Expect;
}

export interface RunOptions {
  url: string;
  outRoot: string;
  cases?: CaseInput[];
  variants?: VariantName[];
  formSelector?: string;
  submitSelector?: string;
  viewport?: { width: number; height: number };
  video?: boolean;
}

export interface Step {
  label: string;
  /** Seconds from the start of the video. */
  t: number;
  screenshot?: string;
}

export interface Evidence {
  urlBefore: string;
  urlAfter: string;
  blockedByBrowserValidation: boolean;
  validationMessages: string[];
  errorMessages: string[];
  successMessages: string[];
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  httpStatuses: string[];
  dialogs: string[];
  xssExecuted: boolean;
  payloadReflectedRaw: boolean;
}

export interface CaseResult {
  name: string;
  description: string;
  expect?: Expect;
  observed: "accepted" | "rejected" | "unclear";
  verdict: Verdict;
  reasons: string[];
  values: Record<string, string | boolean>;
  steps: Step[];
  evidence: Evidence;
  screenshots: { filled: string; result: string; diff?: string };
  diffPercent?: number;
  /** Generic gallery used by page, load and visual checks. Overrides the filled/result pair in reports. */
  shots?: { file: string; label: string }[];
  /** Measurements and observations shown in the report (timings, viewport, etc). */
  notes?: string[];
}

export interface RunResult {
  kind?: "form" | "steps" | "load" | "visual";
  runId: string;
  dir: string;
  url: string;
  startedAt: string;
  durationSec: number;
  browser: string;
  fields: FieldInfo[];
  cases: CaseResult[];
  video?: string;
  summary: { total: number; pass: number; fail: number; warn: number; info: number };
}

/** Short pauses so the recording is easy for a human to follow. */
const PACE_MS = Number(process.env.KIROSHADOW_PACE_MS ?? 250);
export const PACE = () => Number(process.env.KIROSHADOW_PACE_MS ?? 250);
const SUCCESS_RE = /success|thank|welcome|submitted|created|registered|confirmed|saved|congrat|you('| a)re (in|all set)/i;
const ERROR_RE = /invalid|required|error|must|please (enter|provide|fill|select)|failed|too (short|long|weak)|not (valid|allowed)|can'?t be (blank|empty)/i;

export function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "run";
}

export async function launch(): Promise<{ browser: Browser; name: string }> {
  if (process.env.KIROSHADOW_BROWSER !== "chromium") {
    try {
      return { browser: await chromium.launch({ channel: "chrome", headless: true }), name: "Google Chrome (headless)" };
    } catch {
      /* fall through to bundled Chromium */
    }
  }
  return { browser: await chromium.launch({ headless: true }), name: "Chromium (headless)" };
}

async function setValue(page: Page, f: FieldInfo, value: string | boolean) {
  const loc = page.locator(f.selector).first();
  switch (f.kind) {
    case "checkbox":
    case "radio":
      await loc.setChecked(Boolean(value), { timeout: 3000 }).catch(() => {});
      break;
    case "select":
      if (value === "") await loc.selectOption({ index: 0 }, { timeout: 3000 }).catch(() => {});
      else await loc.selectOption(String(value), { timeout: 3000 }).catch(() => {});
      break;
    default:
      await loc.fill(String(value), { timeout: 3000 }).catch(() => {});
  }
}

function resolveField(fields: FieldInfo[], key: string): FieldInfo | undefined {
  const k = key.toLowerCase();
  return (
    fields.find((f) => f.key.toLowerCase() === k) ??
    fields.find((f) => f.label.toLowerCase() === k) ??
    fields.find((f) => f.label.toLowerCase().includes(k) || f.key.toLowerCase().includes(k))
  );
}

export async function runFormTests(opts: RunOptions): Promise<RunResult> {
  const startedAt = new Date();
  const stamp = startedAt.toISOString().slice(0, 16).replace("T", "_").replace(":", "");
  const u = new URL(opts.url);
  const runId = `${stamp}_${slug(u.host + u.pathname)}`;
  const dir = path.join(opts.outRoot, runId);
  fs.mkdirSync(dir, { recursive: true });

  const { browser, name: browserName } = await launch();
  const wantVideo = opts.video !== false;
  const context = await browser.newContext({ viewport: opts.viewport ?? { width: 1100, height: 760 } });
  const page = await context.newPage();
  const recorder = wantVideo ? new Recorder(page, dir, opts.outRoot) : undefined;
  await recorder?.start().catch(() => {});
  const t0 = Date.now();
  const live = (step: string, extra: Record<string, unknown> = {}) => setLiveStatus(opts.outRoot, { state: "running", run: runId, url: opts.url, step, ...extra });
  live("Starting browser");
  // Absolute seconds; converted to video-relative time once the recording has finished.
  const now = () => Date.now() / 1000;

  // Live evidence buffers, reset per case.
  let ev: Evidence = emptyEvidence("");
  page.on("console", (m) => m.type() === "error" && !/favicon\.ico/.test(m.location().url) && ev.consoleErrors.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => ev.pageErrors.push(String(e.message).slice(0, 300)));
  page.on("requestfailed", (r) => !/favicon\.ico/.test(r.url()) && ev.failedRequests.push(`${r.method()} ${r.url()} (${r.failure()?.errorText})`));
  page.on("response", (r) => {
    if (/favicon\.ico/.test(r.url())) return;
    if (r.request().method() !== "GET" || r.status() >= 400) ev.httpStatuses.push(`${r.request().method()} ${r.status()} ${new URL(r.url()).pathname}`);
  });
  page.on("dialog", async (d) => {
    ev.dialogs.push(`${d.type()}: ${d.message().slice(0, 120)}`);
    await d.dismiss().catch(() => {});
  });

  const shot = async (file: string) => {
    await page.screenshot({ path: path.join(dir, file), fullPage: true });
    return file;
  };

  // Discover fields once.
  await page.goto(opts.url, { waitUntil: "load" });
  const fields = await discoverFields(page, opts.formSelector);
  if (fields.length === 0) {
    await context.close();
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`No form fields found at ${opts.url}. Pass formSelector if the form is rendered later or inside an iframe.`);
  }

  const cases: CaseInput[] =
    opts.cases && opts.cases.length
      ? opts.cases
      : generateCases(fields, opts.variants ?? ["valid", "invalid", "edge"]).map((c: GeneratedCase) => ({ ...c }));

  const results: CaseResult[] = [];
  let idx = 0;
  for (const c of cases) {
    idx++;
    const prefix = String(idx).padStart(2, "0") + "-" + slug(c.name);
    const steps: Step[] = [];
    ev = emptyEvidence("");

    await page.goto(opts.url, { waitUntil: "load" });
    await page.evaluate(() => {
      delete (window as any).__kiroshadow_xss;
    });
    ev.urlBefore = page.url();
    steps.push({ label: `Open page`, t: now() });
    live("Opening page", { case: c.name, caseIndex: idx, caseTotal: cases.length });

    for (const [key, value] of Object.entries(c.values)) {
      const f = resolveField(fields, key);
      if (!f) {
        steps.push({ label: `Field "${key}" not found, skipped`, t: now() });
        continue;
      }
      await setValue(page, f, value);
      await page.waitForTimeout(PACE_MS);
      const shown = f.kind === "password" ? "••••••••" : typeof value === "string" && value.length > 40 ? value.slice(0, 37) + "..." : String(value);
      steps.push({ label: `Fill ${f.label}: ${shown === "" ? "(blank)" : shown}`, t: now() });
      live(`Filling ${f.label}`, { case: c.name, caseIndex: idx, caseTotal: cases.length });
    }
    await page.waitForTimeout(PACE_MS * 2);
    const filled = await shot(`${prefix}-filled.png`);
    steps.push({ label: "All fields filled", t: now(), screenshot: filled });

    const before = await page.evaluate(() => document.body.innerText);

    // Native browser validation state, read before submit.
    const native = await page.evaluate((formSel) => {
      const form = (formSel ? document.querySelector(formSel) : null) ?? document.querySelector("form");
      if (!(form instanceof HTMLFormElement)) return { valid: true, messages: [] as string[] };
      const msgs: string[] = [];
      form.querySelectorAll<HTMLInputElement>("input,select,textarea").forEach((el) => {
        if (el.willValidate && !el.checkValidity()) msgs.push(`${el.name || el.id || el.type}: ${el.validationMessage}`);
      });
      return { valid: form.checkValidity(), messages: msgs };
    }, opts.formSelector ?? null);
    ev.blockedByBrowserValidation = !native.valid;
    ev.validationMessages = native.messages;

    // Submit.
    const submit = opts.submitSelector
      ? page.locator(opts.submitSelector).first()
      : page.locator('form button[type="submit"], form input[type="submit"], form button:not([type]), button[type="submit"]').first();
    if (await submit.count()) await submit.click({ timeout: 3000 }).catch(() => {});
    else await page.keyboard.press("Enter");
    steps.push({ label: "Submit", t: now() });
    live("Submitting", { case: c.name, caseIndex: idx, caseTotal: cases.length });

    await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(900);

    ev.urlAfter = page.url();
    const after = await page.evaluate(() => ({
      text: document.body.innerText,
      alerts: Array.from(document.querySelectorAll('[role="alert"],[aria-invalid="true"],.error,.invalid-feedback,.field-error,.form-error,[class*="error"]'))
        .map((e) => (e as HTMLElement).innerText?.trim())
        .filter(Boolean),
      xss: Boolean((window as any).__kiroshadow_xss),
      raw: Boolean(document.querySelector("img[onerror]")),
    }));
    ev.xssExecuted = after.xss;
    ev.payloadReflectedRaw = after.raw;
    const beforeLines = new Set(before.split("\n").map((l) => l.trim()));
    const added = after.text.split("\n").map((l) => l.trim()).filter((l) => l && !beforeLines.has(l));
    ev.errorMessages = Array.from(new Set([...after.alerts, ...added.filter((l) => ERROR_RE.test(l))])).slice(0, 8);
    ev.successMessages = added.filter((l) => SUCCESS_RE.test(l) && !ERROR_RE.test(l)).slice(0, 5);

    const result = await shot(`${prefix}-result.png`);
    steps.push({ label: "Result", t: now(), screenshot: result });

    // Classify what the page did.
    let observed: CaseResult["observed"] = "unclear";
    if (ev.blockedByBrowserValidation || ev.errorMessages.length) observed = "rejected";
    else if (ev.successMessages.length || ev.urlAfter !== ev.urlBefore) observed = "accepted";

    const { verdict, reasons } = judge(c.expect, observed, ev);
    results.push({
      name: c.name,
      description: c.description ?? "",
      expect: c.expect,
      observed,
      verdict,
      reasons,
      values: Object.fromEntries(
        Object.entries(c.values).map(([k, v]) => [k, resolveField(fields, k)?.kind === "password" ? "••••••••" : v]),
      ),
      steps,
      evidence: { ...ev },
      screenshots: { filled, result },
    });
  }

  await diffAgainstBaseline(dir, results);

  const video = await recorder?.stop();
  await context.close();
  await browser.close();

  // Make step times relative to the first video frame so report buttons seek correctly.
  const origin = recorder?.firstTs || t0 / 1000;
  for (const r of results) for (const st of r.steps) st.t = Math.max(0, Math.round((st.t - origin) * 10) / 10);

  const summary = { total: results.length, pass: 0, fail: 0, warn: 0, info: 0 };
  for (const r of results) summary[r.verdict]++;
  const run: RunResult = {
    runId,
    dir,
    url: opts.url,
    startedAt: startedAt.toISOString(),
    durationSec: Math.round(((Date.now() - t0) / 1000) * 10) / 10,
    browser: browserName,
    fields,
    cases: results,
    video,
    summary,
  };
  writeReports(run);
  setLiveStatus(opts.outRoot, { state: "done", run: runId, url: opts.url, summary });
  return run;
}

export function emptyEvidence(url: string): Evidence {
  return {
    urlBefore: url,
    urlAfter: url,
    blockedByBrowserValidation: false,
    validationMessages: [],
    errorMessages: [],
    successMessages: [],
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    httpStatuses: [],
    dialogs: [],
    xssExecuted: false,
    payloadReflectedRaw: false,
  };
}

function judge(expect: Expect | undefined, observed: CaseResult["observed"], ev: Evidence): { verdict: Verdict; reasons: string[] } {
  const reasons: string[] = [];
  const crashed = ev.pageErrors.length > 0;
  if (crashed) reasons.push(`Uncaught JavaScript error: ${ev.pageErrors[0]}`);
  const serverErr = ev.httpStatuses.find((s) => / 5\d\d /.test(s));
  if (serverErr) reasons.push(`Server error: ${serverErr}`);

  if (!expect) {
    reasons.unshift(`Page ${observed === "unclear" ? "gave no clear result" : observed} this input`);
    return { verdict: crashed || serverErr ? "warn" : "info", reasons };
  }
  if (expect === "safe") {
    if (ev.xssExecuted) reasons.push("Injected script ran in the page (XSS)");
    if (ev.payloadReflectedRaw) reasons.push("Payload was inserted into the page as raw HTML");
    if (ev.dialogs.length) reasons.push(`Unexpected dialog: ${ev.dialogs[0]}`);
    return { verdict: reasons.length ? "fail" : "pass", reasons: reasons.length ? reasons : ["Payload was not executed or reflected as HTML"] };
  }
  if (expect === "accepted") {
    if (observed === "accepted" && !crashed && !serverErr) return { verdict: "pass", reasons: ["Form accepted the input as expected"] };
    if (observed === "rejected") reasons.unshift(`Expected acceptance, but the form rejected it${ev.errorMessages[0] ? `: "${ev.errorMessages[0]}"` : ev.validationMessages[0] ? `: ${ev.validationMessages[0]}` : ""}`);
    else if (observed === "unclear") reasons.unshift("Expected acceptance, but no confirmation or error appeared");
    return { verdict: observed === "unclear" && !crashed ? "warn" : "fail", reasons };
  }
  // expect rejected
  if (observed === "rejected") return { verdict: "pass", reasons: [`Form rejected the input as expected${ev.errorMessages[0] ? `: "${ev.errorMessages[0]}"` : ""}`] };
  if (observed === "accepted") return { verdict: "fail", reasons: ["Expected rejection, but the form accepted bad input", ...reasons] };
  return { verdict: "warn", reasons: ["Expected an error message, but nothing visible changed", ...reasons] };
}
