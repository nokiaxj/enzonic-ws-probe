
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { WebSocketServer, WebSocket } from "ws";

const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";
const WS_PATH = "/xws-6f2a91c8";
const XRAY_PORT = 10000;

const rootDir = process.cwd();
const xrayPath = path.join(rootDir, "bin", "xray");
const configPath = path.join(rootDir, "xray-config.json");

if (!fs.existsSync(xrayPath)) {
  console.error("Xray binary not found:", xrayPath);
  process.exit(1);
}

if (!fs.existsSync(configPath)) {
  console.error("Xray config not found:", configPath);
  process.exit(1);
}

try {
  fs.chmodSync(xrayPath, 0o755);
} catch (error) {
  console.error("Cannot set Xray executable permission:", error);
  process.exit(1);
}

console.log("Starting Xray Core...");

const xray = spawn(xrayPath, ["run", "-c", configPath], {
  cwd: rootDir,
  stdio: ["ignore", "inherit", "inherit"]
});

xray.on("error", (error) => {
  console.error("Xray failed to start:", error);
});

xray.on("exit", (code, signal) => {
  console.error("Xray exited:", { code, signal });
  if (!shuttingDown) {
    process.exitCode = 1;
    server.close();
  }
});

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      status: "ok",
      service: "xray-vless-ws",
      xray: xray.exitCode === null ? "running" : "stopped"
    }));
    return;
  }

  res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  res.end("Xray VLESS WebSocket service is running.");
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 0
});

server.on("upgrade", (req, socket, head) => {
  let pathname;

  try {
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    socket.destroy();
    return;
  }

  if (pathname !== WS_PATH) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws) => {
  const tcp = net.createConnection({
    host: "127.0.0.1",
    port: XRAY_PORT
  });

  tcp.on("connect", () => {
    console.log("WebSocket connected to Xray");
  });

  ws.on("message", (data, isBinary) => {
    if (!isBinary) {
      ws.close(1003, "Binary frames only");
      tcp.destroy();
      return;
    }

    if (!tcp.destroyed) {
      tcp.write(data);
    }
  });

  tcp.on("data", (data) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data, { binary: true });
    }
  });

  tcp.on("error", (error) => {
    console.error("Xray TCP connection error:", error.message);
    if (ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
  });

  tcp.on("end", () => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
  });

  ws.on("close", () => {
    tcp.end();
  });

  ws.on("error", (error) => {
    console.error("WebSocket error:", error.message);
    tcp.destroy();
  });
});

let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log("Shutting down...");

  wss.close();
  server.close(() => {
    xray.kill("SIGTERM");
  });

  setTimeout(() => {
    if (!xray.killed) xray.kill("SIGKILL");
  }, 5000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(PORT, HOST, () => {
  console.log(`HTTP server listening on ${HOST}:${PORT}`);
  console.log(`WebSocket path: ${WS_PATH}`);
});
