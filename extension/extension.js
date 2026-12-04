const vscode = require("vscode");
const fs = require("fs");
const path = require("path");

const IMG = /\.(png|jpe?g|gif|webp)$/i;
const VID = /\.(webm|mp4)$/i;

function workspaceRoot() {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}
function assetsDir() {
  const root = workspaceRoot();
  if (!root) return undefined;
  const rel = vscode.workspace.getConfiguration("kiroshadow").get("assetsPath") || ".kiro/test-assets";
  return path.isAbsolute(rel) ? rel : path.join(root, rel);
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; }
}
function runIds() {
  const dir = assetsDir();
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name).sort().reverse();
}

class AssetsProvider {
  constructor(kind) {
    this.kind = kind; // "image" | "video"
    this._em = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._em.event;
  }
  refresh() { this._em.fire(); }
  getTreeItem(el) { return el; }
  getChildren(el) {
    const dir = assetsDir();
    if (!dir) return [];
    if (!el) {
      return runIds().flatMap((id) => {
        const files = fs.readdirSync(path.join(dir, id)).filter((f) => (this.kind === "image" ? IMG : VID).test(f));
        if (!files.length) return [];
        const res = readJson(path.join(dir, id, "results.json"));
        const item = new vscode.TreeItem(id, vscode.TreeItemCollapsibleState.Collapsed);
        item.contextValue = "run";
        item.runId = id;
        if (res) {
          const s = res.summary;
          const kind = { form: "form", steps: "steps", load: "load", visual: "visual" }[res.kind || "form"];
          item.description = `${kind} · ` + (s.fail ? `${s.pass} passed · ${s.fail} failed` : s.warn ? `${s.pass} passed · ${s.warn} to check` : s.info && !s.pass ? `${s.info} saved` : `${s.pass}/${s.total} passed`);
          item.iconPath = new vscode.ThemeIcon(s.fail ? "error" : s.warn ? "warning" : "pass",
            new vscode.ThemeColor(s.fail ? "testing.iconFailed" : s.warn ? "testing.iconQueued" : "testing.iconPassed"));
          item.tooltip = `${res.url}\n${res.startedAt}`;
        } else {
          item.iconPath = new vscode.ThemeIcon("folder");
        }
        return [item];
      });
    }
    const runDir = path.join(dir, el.runId);
    const res = readJson(path.join(runDir, "results.json"));
    return fs.readdirSync(runDir).filter((f) => (this.kind === "image" ? IMG : VID).test(f)).sort().map((f) => {
      const uri = vscode.Uri.file(path.join(runDir, f));
      const item = new vscode.TreeItem(f, vscode.TreeItemCollapsibleState.None);
      item.resourceUri = uri;
      item.contextValue = "file";
      if (this.kind === "image") {
        item.iconPath = uri; // thumbnail
        const c = res?.cases.find((x) => (x.shots || []).some((sh) => sh.file === f) || [x.screenshots?.filled, x.screenshots?.result, x.screenshots?.diff].includes(f));
        if (c) item.description = `${c.verdict === "pass" ? "✅" : c.verdict === "fail" ? "💀" : c.verdict === "warn" ? "👻" : "🔍"} ${c.name}`;
        item.command = { command: "vscode.open", title: "Open", arguments: [uri] };
      } else {
        item.iconPath = new vscode.ThemeIcon("play-circle");
        item.command = { command: "kiroshadow.playVideo", title: "Play", arguments: [uri] };
      }
      return item;
    });
  }
}

function webviewFor(title, roots) {
  return vscode.window.createWebviewPanel("kiroshadow.panel", title, vscode.ViewColumn.Beside,
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: roots });
}

let livePanel;
function openLive(context) {
  if (livePanel) { livePanel.reveal(undefined, true); return; }
  const dir = assetsDir();
  if (!dir) { vscode.window.showWarningMessage("Open a folder first."); return; }
  const liveDir = path.join(dir, ".live");
  fs.mkdirSync(liveDir, { recursive: true });
  const panel = webviewFor("👻 Live Browser", [vscode.Uri.file(liveDir)]);
  livePanel = panel;
  panel.webview.html = `<!doctype html><body style="margin:0;background:#0e0b16;color:#ece7ff;font:14px system-ui">
  <div id="bar" style="padding:8px 12px;background:#17122a;border-bottom:1px solid #2b2347"><b id="state">Idle</b> <span id="info" style="color:#9a90c4"></span></div>
  <div id="empty" style="padding:40px;text-align:center;color:#9a90c4">Waiting for a test. Ask Kiro to test a form.</div>
  <img id="f" style="width:100%;display:none"><script>
  const f=document.getElementById('f'),s=document.getElementById('state'),i=document.getElementById('info'),e=document.getElementById('empty');
  addEventListener('message',({data})=>{
    if(data.status){const t=data.status;s.textContent=t.state==='running'?'🔴 Live':t.state==='done'?'✅ Finished':t.state==='error'?'💀 Error':'Idle';
      i.textContent=[t.url,t.case&&('case '+t.caseIndex+'/'+t.caseTotal+': '+t.case),t.step,t.message].filter(Boolean).join(' · ');}
    if(data.frame){f.src=data.frame;f.style.display='block';e.style.display='none'}
  });</script></body>`;
  let lastMtime = 0;
  const timer = setInterval(() => {
    const status = readJson(path.join(liveDir, "status.json"));
    if (status) panel.webview.postMessage({ status });
    try {
      const frame = path.join(liveDir, "frame.jpg");
      const m = fs.statSync(frame).mtimeMs;
      if (m !== lastMtime) {
        lastMtime = m;
        panel.webview.postMessage({ frame: "data:image/jpeg;base64," + fs.readFileSync(frame).toString("base64") });
      }
    } catch { /* no frame yet */ }
  }, 250);
  panel.onDidDispose(() => { clearInterval(timer); livePanel = undefined; });
}

function activate(context) {
  const shots = new AssetsProvider("image");
  const vids = new AssetsProvider("video");
  const refresh = () => { shots.refresh(); vids.refresh(); };
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("kiroshadow.screenshots", shots),
    vscode.window.registerTreeDataProvider("kiroshadow.videos", vids),
    vscode.commands.registerCommand("kiroshadow.refresh", refresh),
    vscode.commands.registerCommand("kiroshadow.openLive", () => openLive(context)),
    vscode.commands.registerCommand("kiroshadow.playVideo", (uri) => {
      const panel = webviewFor(path.basename(uri.fsPath), [vscode.Uri.file(path.dirname(uri.fsPath))]);
      const src = panel.webview.asWebviewUri(uri);
      panel.webview.html = `<body style="margin:0;background:#000"><video src="${src}" controls autoplay style="width:100%;max-height:100vh"></video></body>`;
    }),
    vscode.commands.registerCommand("kiroshadow.openReport", (item) => {
      const dir = assetsDir();
      if (!item?.runId || !dir) return;
      const runDir = path.join(dir, item.runId);
      const file = path.join(runDir, "report.html");
      if (!fs.existsSync(file)) { vscode.window.showWarningMessage("This run has no report.html."); return; }
      const panel = webviewFor(`Report ${item.runId}`, [vscode.Uri.file(runDir)]);
      const base = panel.webview.asWebviewUri(vscode.Uri.file(runDir)).toString() + "/";
      panel.webview.html = fs.readFileSync(file, "utf8").replace("<head>", `<head><base href="${base}">`);
    }),
    vscode.commands.registerCommand("kiroshadow.reveal", (item) => {
      const dir = assetsDir();
      if (item?.runId && dir) vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path.join(dir, item.runId)));
    }),
    vscode.commands.registerCommand("kiroshadow.deleteRun", async (item) => {
      const dir = assetsDir();
      if (!item?.runId || !dir) return;
      const ok = await vscode.window.showWarningMessage(`Delete test run ${item.runId}?`, { modal: true }, "Delete");
      if (ok === "Delete") { fs.rmSync(path.join(dir, item.runId), { recursive: true, force: true }); refresh(); }
    }),
  );

  // Refresh when files change, and pop the live view open when a test starts.
  const root = workspaceRoot();
  if (root) {
    let t;
    const debounced = () => { clearTimeout(t); t = setTimeout(refresh, 400); };
    const rel = vscode.workspace.getConfiguration("kiroshadow").get("assetsPath") || ".kiro/test-assets";
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, `${rel}/**/*`));
    watcher.onDidCreate(debounced); watcher.onDidDelete(debounced);
    context.subscriptions.push(watcher);
    let wasRunning = false;
    const poll = setInterval(() => {
      const dir = assetsDir();
      const st = dir && readJson(path.join(dir, ".live", "status.json"));
      const running = st?.state === "running" && Date.now() - st.ts < 15000;
      if (running && !wasRunning && !livePanel) openLive(context);
      wasRunning = running;
    }, 700);
    context.subscriptions.push({ dispose: () => clearInterval(poll) });
  }
}

function deactivate() {}
module.exports = { activate, deactivate };
