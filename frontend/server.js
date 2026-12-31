import { createReadStream, existsSync, statSync } from "node:fs";
import { request as httpRequest, createServer } from "node:http";
import { request as httpsRequest } from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "dist");
const port = Number(process.env.PORT || 4173);

const rawApiTarget =
  process.env.API_URL ||
  (process.env.RAILWAY_SERVICE_DAYMARK_ATTENDANCE_BACKEND_URL
    ? `https://${process.env.RAILWAY_SERVICE_DAYMARK_ATTENDANCE_BACKEND_URL}`
    : `http://localhost:${process.env.API_PORT || 3001}`);
const apiTarget = new URL(rawApiTarget.startsWith("http") ? rawApiTarget : `https://${rawApiTarget}`);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function proxyApi(req, res, requestUrl) {
  const upstreamPath = `${apiTarget.pathname.replace(/\/$/, "")}${requestUrl.pathname}${requestUrl.search}`;
  const isHttps = apiTarget.protocol === "https:";
  const headers = { ...req.headers, host: apiTarget.host };
  delete headers.connection;
  if (!headers["x-forwarded-proto"]) {
    headers["x-forwarded-proto"] = req.socket.encrypted ? "https" : "http";
  }

  const upstreamReq = (isHttps ? httpsRequest : httpRequest)(
    {
      protocol: apiTarget.protocol,
      hostname: apiTarget.hostname,
      port: apiTarget.port || (isHttps ? 443 : 80),
      method: req.method,
      path: upstreamPath,
      headers,
    },
    (upstreamRes) => {
      const responseHeaders = { ...upstreamRes.headers };
      delete responseHeaders["transfer-encoding"];
      delete responseHeaders.connection;
      if (!res.headersSent) {
        res.writeHead(upstreamRes.statusCode || 502, responseHeaders);
      }
      upstreamRes.on("error", (error) => {
        console.error("API upstream response error:", error.message);
        if (!res.writableEnded) res.end();
      });
      upstreamRes.pipe(res);
    },
  );

  upstreamReq.on("error", (error) => {
    console.error("API proxy error:", error.message);
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    }
    if (!res.writableEnded) {
      res.end(JSON.stringify({ error: "Upstream API is unavailable." }));
    }
  });

  req.on("error", () => {
    upstreamReq.destroy();
  });

  res.on("close", () => {
    if (!res.writableEnded) upstreamReq.destroy();
  });

  req.pipe(upstreamReq);
}

function sendFile(res, filePath, method, cacheControl) {
  const ext = path.extname(filePath).toLowerCase();
  const stat = statSync(filePath);
  res.writeHead(200, {
    "Content-Type": mimeTypes[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": cacheControl,
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(filePath);
  stream.on("error", (error) => {
    console.error("Static file read error:", error.message);
    if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
}

const server = createServer((req, res) => {
  try {
    const requestUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (requestUrl.pathname === "/api" || requestUrl.pathname.startsWith("/api/")) {
      proxyApi(req, res, requestUrl);
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, "");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }

    const candidate = path.resolve(distDir, decodedPath || "index.html");
    if ((candidate === distDir || candidate.startsWith(`${distDir}${path.sep}`)) && existsSync(candidate) && statSync(candidate).isFile()) {
      const cache = decodedPath.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache";
      sendFile(res, candidate, req.method, cache);
      return;
    }

    const indexPath = path.join(distDir, "index.html");
    if (!existsSync(indexPath)) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Frontend build not found. Run npm run build first.");
      return;
    }
    sendFile(res, indexPath, req.method, "no-cache");
  } catch (error) {
    console.error("Frontend server error:", error.message);
    if (!res.headersSent) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    }
    if (!res.writableEnded) res.end("Bad Request");
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Daymark frontend listening on port ${port} (API -> ${apiTarget.origin})`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
