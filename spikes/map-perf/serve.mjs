// Tiny static server for the spike page: serves the spikes/ folder, page at /map-perf/
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png" };
const port = Number(process.env.PORT ?? 5177);
createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([\\/])+/, "");
  if (path.includes("..")) { res.writeHead(400).end(); return; }
  try {
    const file = !path ? "map-perf/index.html" : path.endsWith("\\") || path.endsWith("/") ? path + "index.html" : path;
    const body = await readFile(join(root, file));
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": "max-age=3600" }).end(body);
  } catch { res.writeHead(404).end("not found"); }
}).listen(port, "127.0.0.1", () => console.log(`spike server on http://127.0.0.1:${port}/map-perf/`));
