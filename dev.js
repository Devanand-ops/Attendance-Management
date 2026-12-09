import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const frontendRoot = join(root, "frontend");
const backendRoot = join(root, "backend");
let server;
let vite;
let shuttingDown = false;

function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  server?.kill();
  vite?.kill();
  process.exitCode = code;
}

function startVite() {
  vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js")], { cwd: frontendRoot, stdio: "inherit" });
  vite.on("error", (error) => { console.error("Could not start Vite:", error); stop(1); });
  vite.on("exit", (code) => { if (!shuttingDown) stop(code || 0); });
}

async function start() {
  let apiPort = Number(process.env.API_PORT || 3001);
  let apiVersion;
  let apiReachable = false;
  try {
    const response = await fetch(`http://localhost:${apiPort}/api/health`, { signal: AbortSignal.timeout(1000) });
    if (response.ok) {
      apiReachable = true;
      apiVersion = (await response.json()).version;
    }
  } catch {
    // Start a local API when nothing is listening on port 3001.
  }

  if (apiVersion === 16) {
    console.log(`Using the current Node.js API on http://localhost:${apiPort}`);
  } else {
    if (apiReachable) {
      console.log(`An older API is running on port ${apiPort}; starting the updated API on another port.`);
      apiPort += 1;
      while (apiPort < 3100) {
        try {
          await fetch(`http://localhost:${apiPort}/api/health`, { signal: AbortSignal.timeout(300) });
          apiPort += 1;
        } catch { break; }
      }
    }
    const childEnv = { ...process.env, API_PORT: String(apiPort) };
    server = spawn(process.execPath, [join(backendRoot, "server.js")], { cwd: backendRoot, stdio: "inherit", env: childEnv });
    server.on("error", (error) => { console.error("Could not start the Node.js API:", error); stop(1); });
    server.on("exit", (code) => { if (!shuttingDown) stop(code || 0); });
  }
  process.env.API_PORT = String(apiPort);
  startVite();
}

process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
start().catch((error) => { console.error("Could not start the development app:", error); stop(1); });
