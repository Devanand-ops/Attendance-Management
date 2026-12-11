import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { getPool } from "./db.js";

const port = Number(process.env.PORT || process.env.API_PORT || 3001);
const distDir = fileURLToPath(new URL("../frontend/dist", import.meta.url));
const serveFrontend = existsSync(join(distDir, "index.html"));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".map": "application/json", ".woff2": "font/woff2" };

async function serveStatic(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  let file = normalize(join(distDir, pathname));
  if (!file.startsWith(distDir)) { res.writeHead(403).end(); return; }
  try { if (!(await stat(file)).isFile()) throw new Error("not a file"); } catch { file = join(distDir, "index.html"); }
  const headers = { "Content-Type": types[extname(file)] || "application/octet-stream" };
  if (file.includes(`${join(distDir, "assets")}`)) headers["Cache-Control"] = "public, max-age=31536000, immutable";
  res.writeHead(200, headers).end(await readFile(file));
}

// Create tables on startup (schema uses IF NOT EXISTS, so it is safe to repeat).
async function applySchema() {
  const sql = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  for (const statement of sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean)) await getPool().query(statement);
}

// Schema must exist before the API module loads (it verifies tables on import).
if (process.env.DB_HOST) {
  try { await applySchema(); console.log("Database schema ready"); } catch (e) { console.error("Schema setup failed:", e.message); process.exit(1); }
}
const { handleApiRequest } = await import("./api-app.js");

createServer((req, res) => {
  if (serveFrontend && !req.url.startsWith("/api/") && (req.method === "GET" || req.method === "HEAD")) {
    serveStatic(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  } else handleApiRequest(req, res);
}).listen(port, "0.0.0.0", () => console.log(`Daymark listening on port ${port}${serveFrontend ? " (serving frontend)" : ""}`));
