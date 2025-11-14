import http from "http";
import { createReadStream, existsSync, statSync } from "fs";
import { join, extname } from "path";

const dataDir = join(process.cwd(), "data");
const port = Number(process.env.MAP_PORT || 8088);

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bin": "application/octet-stream",
};

const server = http.createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];
  const path = url === "/" ? "/worldmap.html" : url;
  const filePath = join(dataDir, path);

  if (!filePath.startsWith(dataDir) || !existsSync(filePath)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  const ct = mime[extname(filePath)] || "application/octet-stream";
  const size = statSync(filePath).size;
  res.writeHead(200, {
    "Content-Type": ct,
    "Content-Length": size,
    // Basic CSP to reduce external loads; extensions may still inject
    "Content-Security-Policy": "default-src 'self' data: blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' blob: data:;",
  });
  createReadStream(filePath).pipe(res);
});

server.listen(port, () => {
  console.log(`Serving data/ on http://localhost:${port}`);
  console.log(`Open: http://localhost:${port}/worldmap.html`);
  console.log(`Full: http://localhost:${port}/worldmap_full.html`);
});

