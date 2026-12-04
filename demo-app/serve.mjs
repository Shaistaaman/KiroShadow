import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 4173);
http
  .createServer((req, res) => {
    const file = req.url?.startsWith("/splash") ? "splash.html" : req.url?.startsWith("/leaderboard") ? "leaderboard.html" : req.url === "/" || req.url?.startsWith("/?") ? "index.html" : null;
    if (!file) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(fs.readFileSync(path.join(dir, file)));
  })
  .listen(port, () => console.log(`Demo app on http://localhost:${port}  (pages: /, /splash, /leaderboard)`));
