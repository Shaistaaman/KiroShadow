import fs from "node:fs";
import path from "node:path";

/** Small file-based feed that the IDE extension polls to show the browser live. */
export function liveDir(outRoot: string) {
  const d = path.join(outRoot, ".live");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function setLiveStatus(outRoot: string, status: Record<string, unknown>) {
  try {
    fs.writeFileSync(path.join(liveDir(outRoot), "status.json"), JSON.stringify({ ...status, ts: Date.now() }));
  } catch {
    /* live view is best effort */
  }
}

export function writeLiveFrame(outRoot: string, jpeg: Buffer) {
  try {
    const d = liveDir(outRoot);
    const tmp = path.join(d, "frame.tmp");
    fs.writeFileSync(tmp, jpeg);
    fs.renameSync(tmp, path.join(d, "frame.jpg"));
  } catch {
    /* ignore */
  }
}
