import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import type { CaseResult, RunResult, Verdict } from "./runner.js";
import { slug } from "./runner.js";
import { caseBase, runSession, VIEWPORTS, type ViewportName } from "./session.js";

export async function runVisualCheck(opts: {
  url: string;
  name: string;
  outRoot: string;
  baselineRoot: string;
  viewports?: ViewportName[];
  threshold?: number;
  update?: boolean;
  waitMs?: number;
  selector?: string;
}): Promise<RunResult> {
  const threshold = opts.threshold ?? 0.5;
  const vps = opts.viewports?.length ? opts.viewports : (["desktop"] as ViewportName[]);
  fs.mkdirSync(opts.baselineRoot, { recursive: true });

  return runSession({ kind: "visual", url: opts.url, label: `visual-${opts.name}`, outRoot: opts.outRoot, video: false, viewport: VIEWPORTS[vps[0]] }, async (s) => {
    const out: CaseResult[] = [];
    for (const vp of vps) {
      const c = caseBase(`${opts.name} (${vp})`, `Appearance at ${VIEWPORTS[vp].width}x${VIEWPORTS[vp].height}`);
      c.shots = [];
      s.resetEvidence(opts.url);
      s.live(`Capturing ${vp}`, { case: c.name, caseIndex: out.length + 1, caseTotal: vps.length });
      await s.page.setViewportSize(VIEWPORTS[vp]);
      await s.page.goto(opts.url, { waitUntil: "load" });
      await s.page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
      await s.page.waitForTimeout(opts.waitMs ?? 600);

      const tag = slug(`${opts.name}-${vp}`);
      const after = await s.shot(`${tag}-after.png`, { selector: opts.selector });
      const baseFile = path.join(opts.baselineRoot, `${tag}.png`);
      const reasons: string[] = [];
      let verdict: Verdict = "pass";
      c.notes = [`Viewport ${VIEWPORTS[vp].width}x${VIEWPORTS[vp].height}`, `Baseline: ${path.join(path.basename(path.dirname(opts.baselineRoot)), path.basename(opts.baselineRoot), `${tag}.png`)}`];

      // Basic aesthetic checks that need no baseline.
      const layout = await s.page.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        brokenImages: Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src.slice(0, 80)),
      }));
      if (layout.overflowX > 1) { reasons.push(`Page scrolls sideways by ${layout.overflowX}px (content wider than the screen)`); verdict = "warn"; }
      if (layout.brokenImages.length) { reasons.push(`${layout.brokenImages.length} broken image(s), e.g. ${layout.brokenImages[0]}`); verdict = "warn"; }
      const ev = s.evidence();
      if (ev.pageErrors.length) { reasons.push(`Uncaught error: ${ev.pageErrors[0]}`); verdict = "warn"; }

      if (!fs.existsSync(baseFile) || opts.update) {
        fs.copyFileSync(path.join(s.dir, after), baseFile);
        reasons.unshift(opts.update ? "Baseline updated to the current look" : "No baseline existed, so this look was saved as the baseline");
        if (verdict === "pass") verdict = "info";
        c.shots.push({ file: after, label: "Saved as baseline" });
      } else {
        const before = `${tag}-before.png`;
        fs.copyFileSync(baseFile, path.join(s.dir, before));
        const a = PNG.sync.read(fs.readFileSync(baseFile));
        const b = PNG.sync.read(fs.readFileSync(path.join(s.dir, after)));
        const w = Math.max(a.width, b.width), h = Math.max(a.height, b.height);
        const pad = (p: PNG) => { const o = new PNG({ width: w, height: h }); o.data.fill(255); PNG.bitblt(p, o, 0, 0, p.width, p.height, 0, 0); return o; };
        const A = pad(a), B = pad(b), D = new PNG({ width: w, height: h });
        const changed = pixelmatch(A.data, B.data, D.data, w, h, { threshold: 0.1, diffColor: [255, 60, 60] });
        const pct = Math.round((changed / (w * h)) * 1000) / 10;
        const diffFile = `${tag}-diff.png`;
        fs.writeFileSync(path.join(s.dir, diffFile), PNG.sync.write(D));
        c.diffPercent = pct;
        c.shots.push({ file: before, label: "Before (baseline)" }, { file: after, label: "After (now)" }, { file: diffFile, label: `Changed pixels: ${pct}%` });
        if (a.width !== b.width || a.height !== b.height) reasons.push(`Page size changed from ${a.width}x${a.height} to ${b.width}x${b.height}`);
        if (pct > threshold) { reasons.unshift(`Looks different from the baseline: ${pct}% of pixels changed (limit ${threshold}%)`); verdict = "fail"; }
        else reasons.unshift(`Matches the baseline (${pct}% changed, limit ${threshold}%)`);
      }
      c.reasons = reasons;
      c.verdict = verdict;
      c.evidence = { ...ev, urlAfter: s.page.url() };
      c.steps.push({ label: `Captured ${vp}`, t: s.now(), screenshot: after });
      c.screenshots = { filled: c.shots[0].file, result: after };
      out.push(c);
    }
    return out;
  });
}
