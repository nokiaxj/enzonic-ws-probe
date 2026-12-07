
import http from "node:http";
import net from "node:net";
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { WebSocketServer, WebSocket, createWebSocketStream } from "ws";
import { pipeline } from "node:stream";

const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";

const WS_PATH = "/xws-6f2a91c8";
const XRAY_PORT = 10000;

const rootDir = process.cwd();
const xrayPath = path.join(rootDir, "bin", "xray");
const configPath = path.join(rootDir, "xray-config.json");

let shuttingDown = false;
let server;

// 检查 Xray 文件
if (!fs.existsSync(xrayPath)) {
  console.error("Xray binary not found:", xrayPath);
  process.exit(1);
}

if (!fs.existsSync(configPath)) {
  console.error("Xray config not found:", configPath);
  process.exit(1);
}

console.log("Xray binary found:", xrayPath);
console.log("Starting Xray Core...");

// 启动 Xray
const xray = spawn(
  xrayPath,
  ["run", "-c", configPath],
  {
    cwd: rootDir,
    stdio: ["ignore", "inherit", "inherit"]
  }
);

xray.on("error", (error) => {
  console.error("Xray failed to start:", error);
});

xray.on("exit", (code, signal) => {
  console.error("Xray exited:", { code, signal });

  if (!shuttingDown) {
    process.exitCode = 1;
    server?.close();
  }
});

// HTTP 服务
server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, {
      "content-type": "application/json"
    });

    res.end(JSON.stringify({
      status: "ok",
      service: "xray-vless-ws",
      xray: xray.exitCode === null ? "running" : "stopped"
    }));

    return;
  }

  res.writeHead(200, {
    "content-type": "text/plain; charset=utf-8"
  });

  res.end("Xray VLESS WebSocket service is running.");
});

// WebSocket 服务
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 0,
  perMessageDeflate: false
});

// WebSocket 升级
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

// 双向流式转发
wss.on("connection", (ws) => {
  console.log("New WebSocket connection");

  const tcp = net.createConnection({
    host: "127.0.0.1",
    port: XRAY_PORT
  });

  const wsStream = createWebSocketStream(ws, {
    encoding: null
  });

  let closed = false;

  function closeConnection() {
    if (closed) return;
    closed = true;

    if (!tcp.destroyed) {
      tcp.destroy();
    }

    if (!wsStream.destroyed) {
      wsStream.destroy();
    }

    if (ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
  }

  tcp.on("connect", () => {
    console.log("WebSocket connected to Xray");

    // WebSocket -> Xray TCP
    pipeline(wsStream, tcp, (error) => {
      if (error && !closed) {
        console.error("WebSocket to Xray pipeline error:", error.message);
        closeConnection();
      }
    });

    // Xray TCP -> WebSocket
    pipeline(tcp, wsStream, (error) => {
      if (error && !closed) {
        console.error("Xray to WebSocket pipeline error:", error.message);
        closeConnection();
      }
    });
  });

  tcp.on("error", (error) => {
    console.error("Xray TCP connection error:", error.message);
    closeConnection();
  });

  ws.on("error", (error) => {
    console.error("WebSocket error:", error.message);
    closeConnection();
  });

  ws.on("close", () => {
    closeConnection();
  });

  tcp.on("close", () => {
    if (!closed) {
      closeConnection();
    }
  });
});

// 优雅关闭
function shutdown() {
  if (shuttingDown) return;

  shuttingDown = true;
  console.log("Shutting down...");

  wss.close();

  server.close(() => {
    if (xray.exitCode === null) {
      xray.kill("SIGTERM");
    }
  });

  setTimeout(() => {
    if (xray.exitCode === null) {
      xray.kill("SIGKILL");
    }
  }, 5000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// 启动 HTTP 服务
server.listen(PORT, HOST, () => {
  console.log(`HTTP server listening on ${HOST}:${PORT}`);
  console.log(`WebSocket path: ${WS_PATH}`);
});
