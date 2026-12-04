import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import type { CaseResult } from "./runner.js";

/** Compare each case's result screenshot with the first case and write a highlighted diff image. */
export async function diffAgainstBaseline(dir: string, cases: CaseResult[]) {
  if (cases.length < 2) return;
  const base = PNG.sync.read(fs.readFileSync(path.join(dir, cases[0].screenshots.result)));
  for (let i = 1; i < cases.length; i++) {
    const cur = PNG.sync.read(fs.readFileSync(path.join(dir, cases[i].screenshots.result)));
    const w = Math.min(base.width, cur.width);
    const h = Math.min(base.height, cur.height);
    const a = crop(base, w, h);
    const b = crop(cur, w, h);
    const out = new PNG({ width: w, height: h });
    const changed = pixelmatch(a.data, b.data, out.data, w, h, { threshold: 0.1, diffColor: [255, 90, 40] });
    const file = `${String(i + 1).padStart(2, "0")}-diff-vs-${cases[0].name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`;
    fs.writeFileSync(path.join(dir, file), PNG.sync.write(out));
    cases[i].screenshots.diff = file;
    cases[i].diffPercent = Math.round((changed / (w * h)) * 1000) / 10;
  }
}

function crop(src: PNG, w: number, h: number): PNG {
  if (src.width === w && src.height === h) return src;
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(src, out, 0, 0, w, h, 0, 0);
  return out;
}
