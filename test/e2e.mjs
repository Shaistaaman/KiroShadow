// End-to-end check through the real MCP protocol. Needs Chrome. Run: node test/e2e.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const out = fs.mkdtempSync(path.join(os.tmpdir(), "polt-"));
const app = spawn("node", ["demo-app/serve.mjs"], { env: { ...process.env, PORT: "4180" } });
await new Promise((r) => setTimeout(r, 800));
const B = "http://localhost:4180";
const client = new Client({ name: "e2e", version: "1" });
await client.connect(new StdioClientTransport({ command: "node", args: ["dist/server.js"], env: { ...process.env, KIROSHADOW_OUT: path.join(out, "test-assets"), KIROSHADOW_BASELINES: path.join(out, "baselines") } }));
const text = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "-", e.message); } };

const tools = (await client.listTools()).tools.map((t) => t.name);
await check("tools registered", () => assert.deepEqual(tools.sort(), ["compare_runs", "list_runs", "load_check", "test_form", "test_page", "visual_check"]));

await check("test_form finds the planted bug", async () => {
  const r = await client.callTool({ name: "test_form", arguments: { url: B + "/" } });
  assert.match(text(r), /FAIL "edge"/);
});
await check("test_page passes a good scenario and fails a bad one", async () => {
  const good = await client.callTool({ name: "test_page", arguments: { url: B + "/", scenarios: [{ name: "welcome", steps: [{ action: "fill", selector: "#name", value: "Ada Lovelace" }, { action: "fill", selector: "#email", value: "ada@example.com" }, { action: "fill", selector: "#password", value: "Str0ng!Pass#1" }, { action: "fill", selector: "#age", value: "30" }, { action: "click", selector: "button[type=submit]" }, { action: "expect_text", text: "Account created" }] }] } });
  assert.match(text(good), /1 passed, 0 failed/);
  const bad = await client.callTool({ name: "test_page", arguments: { url: B + "/", scenarios: [{ name: "missing", steps: [{ action: "click", selector: "#does-not-exist" }] }] } });
  assert.match(text(bad), /FAIL "missing"/);
});
await check("load_check sees the splash and the broken image request", async () => {
  const r = await client.callTool({ name: "load_check", arguments: { url: B + "/splash" } });
  const t = text(r);
  assert.match(t, /load check/);
  const dirs = fs.readdirSync(path.join(out, "test-assets")).filter((d) => d.includes("load"));
  const res = JSON.parse(fs.readFileSync(path.join(out, "test-assets", dirs[0], "results.json"), "utf8"));
  assert.ok(res.cases[0].notes.some((n) => /splash or loading screen was visible/.test(n)), res.cases[0].notes.join(" | "));
});
await check("visual_check saves a baseline, then passes, then catches a change on mobile", async () => {
  const first = await client.callTool({ name: "visual_check", arguments: { url: B + "/splash", name: "home", viewports: ["desktop", "mobile"], waitMs: 1800 } });
  assert.match(text(first), /baseline/i);
  const second = await client.callTool({ name: "visual_check", arguments: { url: B + "/splash", name: "home", viewports: ["desktop", "mobile"], waitMs: 1800 } });
  assert.match(text(second), /Matches the baseline/);
  assert.match(text(second), /scrolls sideways/);
  const changed = await client.callTool({ name: "visual_check", arguments: { url: B + "/", name: "home", viewports: ["desktop"], waitMs: 300 } });
  assert.match(text(changed), /FAIL "home \(desktop\)"/);
});
await check("compare_runs works", async () => {
  const r = await client.callTool({ name: "compare_runs", arguments: {} });
  assert.match(text(r), /Run comparison/);
});

await check("projectDir routes recordings to the user's project, not the server's cwd", async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
  const c2 = new Client({ name: "e2e2", version: "1" });
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "elsewhere-"));
  await c2.connect(new StdioClientTransport({ command: "node", args: [path.resolve("dist/server.js")], cwd: elsewhere }));
  const r = await c2.callTool({ name: "test_page", arguments: { projectDir: proj, url: B + "/leaderboard", scenarios: [{ name: "ranking", steps: [
    { action: "fill", selector: "#player", value: "Ana" }, { action: "fill", selector: "#score", value: "9" },
    { action: "click", selector: "text=Add score" },
    { action: "expect_visible", selector: "tbody tr:nth-child(1):has-text('Zed')", label: "Highest score (Zed, 150) is ranked first" } ] }] } });
  await c2.close();
  assert.match(text(r), /FAIL "ranking"/, "the planted ranking bug should be caught");
  assert.ok(fs.readdirSync(path.join(proj, ".kiro", "test-assets")).some((d) => !d.startsWith(".")), "run saved in project");
  assert.deepEqual(fs.readdirSync(elsewhere), [], "nothing written in the server cwd");
});

await client.close(); app.kill();
console.log(failed ? `\n${failed} failed` : "\nall e2e checks passed");
process.exit(failed ? 1 : 0);
