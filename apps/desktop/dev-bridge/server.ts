/**
 * Browser dev bridge: serves the UI through Vite and exposes a vault folder over HTTP, so the
 * app can be developed and tested in an ordinary browser. The desktop app uses the Rust backend instead.
 *
 *   node dev-bridge/server.ts [vault folder] [port]      (defaults: examples/Erathis, 1421)
 */
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createVite } from "vite";
import { NodeFileService } from "@worldbuilder/core/node";

const here = dirname(fileURLToPath(import.meta.url));
const vaultRoot = resolve(process.argv[2] ?? resolve(here, "../../../examples/Erathis"));
const port = Number(process.argv[3] ?? process.env.PORT ?? 1421);
const fs = new NodeFileService(vaultRoot);

const clients = new Set<ServerResponse>();
fs.watch((paths) => { for (const c of clients) c.write(`data: ${JSON.stringify(paths)}\n\n`); });

const body = (req: IncomingMessage) => new Promise<any>((res, rej) => {
  let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { res(JSON.parse(d || "{}")); } catch (e) { rej(e); } });
});
const json = (res: ServerResponse, v: unknown, code = 200) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(v));
const mime: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".gif": "image/gif" };

async function api(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url!, "http://x");
  if (!url.pathname.startsWith("/api/")) return false;
  // the bridge is for local development only: refuse anything not from this machine
  if (req.socket.remoteAddress && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) { res.writeHead(403).end(); return true; }
  try {
    switch (url.pathname) {
      case "/api/vault": return json(res, { root: vaultRoot, name: vaultRoot.split(/[\\/]/).pop() }), true;
      case "/api/list": return json(res, await fs.list()), true;
      case "/api/read": return json(res, await fs.read(url.searchParams.get("path")!)), true;
      case "/api/read-many": return json(res, await fs.readMany((await body(req)).paths)), true;
      case "/api/write": {
        const b = await body(req);
        return json(res, await fs.write(b.path, b.text, b.check ? (b.expectHash ?? null) : undefined)), true;
      }
      case "/api/write-binary": {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        return json(res, await fs.writeBinary(url.searchParams.get("path")!, Buffer.concat(chunks))), true;
      }
      case "/api/trash": { const b = await body(req); return json(res, await fs.trash(b.path, b.expectHash ?? undefined)), true; }
      case "/api/events":
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(": connected\n\n");
        clients.add(res);
        req.on("close", () => clients.delete(res));
        return true;
      case "/api/asset": {
        const p = url.searchParams.get("path")!;
        const data = await readFile(fs.abs(p));
        res.writeHead(200, { "content-type": mime[extname(p).toLowerCase()] ?? "application/octet-stream" }).end(data);
        return true;
      }
    }
    res.writeHead(404).end();
  } catch (e: any) {
    json(res, { error: String(e?.message ?? e) }, 500);
  }
  return true;
}

// Vite's hot reload shares this server's port, so several bridges can run side by side
let vite: Awaited<ReturnType<typeof createVite>>;
const server = createHttp(async (req, res) => {
  if (await api(req, res)) return;
  vite.middlewares(req, res);
});
vite = await createVite({ root: resolve(here, ".."), server: { middlewareMode: true, hmr: { server } }, appType: "spa" });
server.listen(port, "127.0.0.1", () => console.log(`Worldbuilder dev bridge: http://localhost:${port}  (vault: ${vaultRoot})`));
