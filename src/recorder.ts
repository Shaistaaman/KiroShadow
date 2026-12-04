import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import type { CDPSession, Page } from "playwright";
import { writeLiveFrame } from "./live.js";

const require = createRequire(import.meta.url);

function ffmpegPath(): string | null {
  try {
    return require("ffmpeg-static") as string;
  } catch {
    return null;
  }
}

/**
 * Records the page by streaming CDP screencast frames and encoding them to WebM with ffmpeg.
 * Playwright's own recordVideo needs a separate ffmpeg download that is unavailable on some systems.
 */
export class Recorder {
  private cdp?: CDPSession;
  private frames: { file: string; ts: number }[] = [];
  private framesDir: string;
  firstTs = 0;

  constructor(private page: Page, private dir: string, private liveRoot?: string) {
    this.framesDir = path.join(dir, ".frames-tmp");
  }

  async start() {
    fs.mkdirSync(this.framesDir, { recursive: true });
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on("Page.screencastFrame", (f: any) => {
      const file = path.join(this.framesDir, `f${String(this.frames.length).padStart(6, "0")}.jpg`);
      const jpeg = Buffer.from(f.data, "base64");
      fs.writeFileSync(file, jpeg);
      if (this.liveRoot) writeLiveFrame(this.liveRoot, jpeg);
      this.frames.push({ file, ts: f.metadata.timestamp });
      if (!this.firstTs) this.firstTs = f.metadata.timestamp;
      this.cdp!.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: 75, everyNthFrame: 1 });
  }

  /** Returns the video file name, or undefined if encoding was not possible. */
  async stop(): Promise<string | undefined> {
    try {
      await this.cdp?.send("Page.stopScreencast");
    } catch {
      /* page may be closed */
    }
    const bin = ffmpegPath();
    let out: string | undefined;
    if (bin && this.frames.length > 1) {
      const list: string[] = [];
      this.frames.forEach((f, i) => {
        const next = this.frames[i + 1];
        const dur = next ? Math.max(0.02, next.ts - f.ts) : 1.2;
        list.push(`file '${f.file.replace(/'/g, "'\\''")}'`, `duration ${dur.toFixed(3)}`);
      });
      list.push(`file '${this.frames[this.frames.length - 1].file.replace(/'/g, "'\\''")}'`);
      const listFile = path.join(this.framesDir, "list.txt");
      fs.writeFileSync(listFile, list.join("\n"));
      const target = path.join(this.dir, "video.webm");
      const ok = await new Promise<boolean>((resolve) => {
        const p = spawn(bin, [
          "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile,
          "-vf", "fps=15,scale=trunc(iw/2)*2:trunc(ih/2)*2",
          "-c:v", "libvpx", "-b:v", "1500k", "-crf", "10", "-pix_fmt", "yuv420p", "-an", target,
        ]);
        p.on("error", () => resolve(false));
        p.on("close", (code) => resolve(code === 0));
      });
      if (ok) out = "video.webm";
    }
    fs.rmSync(this.framesDir, { recursive: true, force: true });
    return out;
  }
}
