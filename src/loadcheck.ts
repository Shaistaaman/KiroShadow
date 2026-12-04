import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import type { RunResult, Verdict } from "./runner.js";
import { caseBase, runSession } from "./session.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readPng(file: string) {
  return PNG.sync.read(fs.readFileSync(file));
}

/** Fraction of pixels that differ from the page's dominant (top-left) colour. 0 means a blank page. */
function contentRatio(png: PNG): number {
  const { data, width, height } = png;
  const r = data[0], g = data[1], b = data[2];
  let diff = 0;
  const total = width * height;
  for (let i = 0; i < total; i += 3) {
    const o = i * 4;
    if (Math.abs(data[o] - r) + Math.abs(data[o + 1] - g) + Math.abs(data[o + 2] - b) > 24) diff++;
  }
  return diff / (total / 3);
}

export async function runLoadCheck(opts: { url: string; outRoot: string; maxLoadMs?: number; video?: boolean }): Promise<RunResult> {
  const maxLoad = opts.maxLoadMs ?? 3000;
  return runSession({ kind: "load", url: opts.url, label: "load", outRoot: opts.outRoot, video: opts.video }, async (s) => {
    const c = caseBase("Page load", "How the page appears while loading and once it is ready");
    c.shots = [];
    s.resetEvidence(opts.url);
    s.live("Loading page", { case: c.name, caseIndex: 1, caseTotal: 1 });

    const t0 = Date.now();
    c.steps.push({ label: "Start loading", t: s.now() });
    let status = 0;
    const nav = s.page.goto(opts.url, { waitUntil: "load" }).then((r) => {
      status = r?.status() ?? 0;
    });
    let navDone = false;
    nav.finally(() => (navDone = true)).catch(() => {});

    const marks = [150, 600, 1500, 3000];
    const early: { file: string; at: number }[] = [];
    for (const m of marks) {
      const wait = m - (Date.now() - t0);
      if (wait > 0) await sleep(wait);
      if (navDone && m > 600) break;
      try {
        const file = await s.shot(`01-load-${String(m).padStart(4, "0")}ms.png`, { fullPage: false });
        early.push({ file, at: Date.now() - t0 });
        c.shots.push({ file, label: `${((Date.now() - t0) / 1000).toFixed(1)}s after navigation started` });
        c.steps.push({ label: `Frame at ${((Date.now() - t0) / 1000).toFixed(1)}s`, t: s.now(), screenshot: file });
      } catch {
        /* page mid-navigation */
      }
    }
    await nav.catch((e) => c.reasons.push(`Navigation failed: ${e.message.split("\n")[0]}`));
    const loadedAt = Date.now() - t0;
    await s.page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
    await s.page.waitForTimeout(400);

    const metrics = await s.page
      .evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        const fcp = performance.getEntriesByName("first-contentful-paint")[0];
        return {
          dcl: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
          load: nav ? Math.round(nav.loadEventEnd) : null,
          fcp: fcp ? Math.round(fcp.startTime) : null,
          textLength: document.body?.innerText.trim().length ?? 0,
          visuals: document.querySelectorAll("img,canvas,svg,video").length,
        };
      })
      .catch(() => null);

    const final = await s.shot("02-loaded.png", { fullPage: false });
    c.shots.push({ file: final, label: "Fully loaded" });
    c.steps.push({ label: "Fully loaded", t: s.now(), screenshot: final });

    const ev = { ...s.evidence(), urlAfter: s.page.url() };
    c.evidence = ev;
    const reasons: string[] = [];
    let verdict: Verdict = "pass";
    const bump = (v: Verdict) => {
      if (v === "fail" || (v === "warn" && verdict === "pass")) verdict = v;
    };

    c.notes = [
      `Load event after ${loadedAt} ms (limit ${maxLoad} ms)`,
      metrics?.fcp != null ? `First content painted at ${metrics.fcp} ms` : "First content paint not reported",
      metrics?.dcl != null ? `DOM ready at ${metrics.dcl} ms` : "",
      `Page text: ${metrics?.textLength ?? 0} characters, ${metrics?.visuals ?? 0} images/graphics`,
    ].filter(Boolean);

    if (status >= 400) { reasons.push(`The page returned HTTP ${status}`); bump("fail"); }
    const png = readPng(path.join(s.dir, final));
    const ratio = contentRatio(png);
    const blank = ratio < 0.003 && (metrics?.textLength ?? 0) < 5 && (metrics?.visuals ?? 0) === 0;
    if (blank) { reasons.push("The page looks blank after loading"); bump("fail"); }
    if (ev.pageErrors.length) { reasons.push(`Uncaught error while loading: ${ev.pageErrors[0]}`); bump("fail"); }
    if (ev.consoleErrors.length) { reasons.push(`Console error while loading: ${ev.consoleErrors[0]}`); bump("warn"); }
    if (ev.failedRequests.length) { reasons.push(`A request failed: ${ev.failedRequests[0]}`); bump("warn"); }
    if (ev.httpStatuses.length) { reasons.push(`Bad response: ${ev.httpStatuses[0]}`); bump("warn"); }
    if (loadedAt > maxLoad) { reasons.push(`Slow: loaded in ${loadedAt} ms (limit ${maxLoad} ms)`); bump("warn"); }

    // Splash or loading screen: an early frame that looks very different from the final one.
    if (early.length) {
      const a = readPng(path.join(s.dir, early[0].file));
      const w = Math.min(a.width, png.width), h = Math.min(a.height, png.height);
      const crop = (p: PNG) => { const o = new PNG({ width: w, height: h }); PNG.bitblt(p, o, 0, 0, w, h, 0, 0); return o; };
      const pa = crop(a), pb = crop(png);
      const changed = pixelmatch(pa.data, pb.data, undefined, w, h, { threshold: 0.1 }) / (w * h);
      const pct = Math.round(changed * 1000) / 10;
      if (changed > 0.2) c.notes.push(`A splash or loading screen was visible early on (${pct}% of pixels differ from the final page)`);
      else c.notes.push(`No splash or loading screen seen (early frame differs ${pct}% from final page)`);
    }

    c.reasons = reasons.length ? reasons : [`Loaded cleanly in ${loadedAt} ms with no errors`];
    c.verdict = verdict;
    c.screenshots = { filled: c.shots[0]?.file ?? final, result: final };
    return [c];
  });
}
