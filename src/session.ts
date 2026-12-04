import type { Page } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { launch, emptyEvidence, slug, type CaseResult, type Evidence, type RunResult } from "./runner.js";
import { Recorder } from "./recorder.js";
import { setLiveStatus } from "./live.js";
import { writeReports } from "./report.js";

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  tablet: { width: 820, height: 1180 },
  mobile: { width: 390, height: 844 },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;

export interface Session {
  page: Page;
  dir: string;
  runId: string;
  /** Absolute seconds, converted to video time at the end. */
  now(): number;
  shot(file: string, opts?: { fullPage?: boolean; selector?: string }): Promise<string>;
  live(step: string, extra?: Record<string, unknown>): void;
  /** Evidence collected since the last reset. */
  evidence(): Evidence;
  resetEvidence(url?: string): void;
}

export interface SessionOptions {
  kind: NonNullable<RunResult["kind"]>;
  url: string;
  label: string;
  outRoot: string;
  video?: boolean;
  viewport?: { width: number; height: number };
}

/** Shared scaffold: browser, recording, live feed, evidence listeners, summary and reports. */
export async function runSession(o: SessionOptions, body: (s: Session) => Promise<CaseResult[]>): Promise<RunResult> {
  const startedAt = new Date();
  const stamp = startedAt.toISOString().slice(0, 16).replace("T", "_").replace(":", "");
  const u = new URL(o.url);
  const runId = `${stamp}_${slug(o.label)}_${slug(u.host + u.pathname)}`.slice(0, 80);
  const dir = path.join(o.outRoot, runId);
  fs.mkdirSync(dir, { recursive: true });

  const { browser, name: browserName } = await launch();
  const context = await browser.newContext({ viewport: o.viewport ?? { width: 1100, height: 760 } });
  const page = await context.newPage();
  const recorder = o.video === false ? undefined : new Recorder(page, dir, o.outRoot);
  await recorder?.start().catch(() => {});
  const t0 = Date.now();

  let ev = emptyEvidence(o.url);
  page.on("console", (m) => m.type() === "error" && !/favicon\.ico/.test(m.location().url) && ev.consoleErrors.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => ev.pageErrors.push(String(e.message).slice(0, 300)));
  page.on("requestfailed", (r) => !/favicon\.ico/.test(r.url()) && ev.failedRequests.push(`${r.method()} ${r.url()} (${r.failure()?.errorText})`));
  page.on("response", (r) => {
    if (r.status() >= 400 && !/favicon\.ico/.test(r.url())) ev.httpStatuses.push(`${r.request().method()} ${r.status()} ${new URL(r.url()).pathname}`);
  });
  page.on("dialog", async (d) => {
    ev.dialogs.push(`${d.type()}: ${d.message().slice(0, 120)}`);
    await d.dismiss().catch(() => {});
  });

  const session: Session = {
    page,
    dir,
    runId,
    now: () => Date.now() / 1000,
    async shot(file, opts) {
      if (opts?.selector) await page.locator(opts.selector).first().screenshot({ path: path.join(dir, file) });
      else await page.screenshot({ path: path.join(dir, file), fullPage: opts?.fullPage ?? true });
      return file;
    },
    live: (step, extra = {}) => setLiveStatus(o.outRoot, { state: "running", run: runId, url: o.url, step, ...extra }),
    evidence: () => ev,
    resetEvidence: (url = "") => {
      ev = emptyEvidence(url);
    },
  };
  session.live("Starting browser");

  let cases: CaseResult[] = [];
  try {
    cases = await body(session);
  } catch (e) {
    setLiveStatus(o.outRoot, { state: "error", message: (e as Error).message });
    throw e;
  } finally {
    const video = await recorder?.stop().catch(() => undefined);
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    (session as any)._video = video;
  }

  const origin = recorder?.firstTs || t0 / 1000;
  for (const c of cases) for (const st of c.steps) st.t = Math.max(0, Math.round((st.t - origin) * 10) / 10);

  const summary = { total: cases.length, pass: 0, fail: 0, warn: 0, info: 0 };
  for (const c of cases) summary[c.verdict]++;
  const run: RunResult = {
    kind: o.kind,
    runId,
    dir,
    url: o.url,
    startedAt: startedAt.toISOString(),
    durationSec: Math.round(((Date.now() - t0) / 1000) * 10) / 10,
    browser: browserName,
    fields: [],
    cases,
    video: (session as any)._video,
    summary,
  };
  writeReports(run);
  setLiveStatus(o.outRoot, { state: "done", run: runId, url: o.url, summary });
  return run;
}

export function caseBase(name: string, description: string): CaseResult {
  return {
    name,
    description,
    observed: "unclear",
    verdict: "info",
    reasons: [],
    values: {},
    steps: [],
    evidence: emptyEvidence(""),
    screenshots: { filled: "", result: "" },
  };
}
