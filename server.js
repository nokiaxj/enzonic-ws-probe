import http from 'node:http';
import { createHash } from 'node:crypto';

const PORT = Number(process.env.PORT || 8080);
const HOST = '0.0.0.0';
const MAX_PAYLOAD = 64 * 1024;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const clients = new Set();

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Enzonic WebSocket probe</title>
  <style>
    body{font:16px/1.5 system-ui,sans-serif;max-width:760px;margin:48px auto;padding:0 20px;color:#222}
    code,pre{background:#f2f3f5;border-radius:6px;padding:3px 6px}
    button{padding:9px 14px;margin:8px 0;cursor:pointer}
    #status{font-weight:600}
    pre{padding:12px;white-space:pre-wrap;min-height:110px}
  </style>
</head>
<body>
  <h1>Enzonic WebSocket probe</h1>
  <p>This test checks whether the deployment accepts an HTTPS WebSocket upgrade.</p>
  <p>HTTP health: <a href="/health">/health</a></p>
  <p>Status: <span id="status">Not tested</span></p>
  <button id="connect">Connect and send test message</button>
  <pre id="log">Waiting for test…</pre>
  <script>
    const statusEl = document.getElementById('status');
    const logEl = document.getElementById('log');
    const button = document.getElementById('connect');
    const log = (s) => { logEl.textContent += '\\n' + new Date().toISOString() + '  ' + s; };
    button.addEventListener('click', () => {
      logEl.textContent = 'Starting WebSocket test…';
      statusEl.textContent = 'Connecting';
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(scheme + '//' + location.host + '/ws');
      const timeout = setTimeout(() => { log('Timed out waiting for echo'); ws.close(); statusEl.textContent = 'Timed out'; }, 10000);
      ws.addEventListener('open', () => {
        log('WebSocket handshake succeeded');
        ws.send('enzonic-ws-probe');
      });
      ws.addEventListener('message', (event) => {
        clearTimeout(timeout);
        log('Received: ' + event.data);
        statusEl.textContent = event.data === 'echo:enzonic-ws-probe' ? 'PASS' : 'Connected; unexpected reply';
        ws.close();
      });
      ws.addEventListener('error', () => { clearTimeout(timeout); log('WebSocket error'); statusEl.textContent = 'FAILED'; });
      ws.addEventListener('close', (event) => { log('Closed (code ' + event.code + ')'); });
    });
  </script>
</body>
</html>`;

function makeFrame(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let header;
  if (data.length < 126) {
    header = Buffer.from([0x80 | opcode, data.length]);
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  }
  return Buffer.concat([header, data]);
}

function closeWithCode(socket, code, reason = '') {
  if (socket.destroyed) return;
  const reasonBytes = Buffer.from(reason);
  const body = Buffer.alloc(2 + Math.min(reasonBytes.length, 120));
  body.writeUInt16BE(code, 0);
  reasonBytes.copy(body, 2, 0, body.length - 2);
  socket.end(makeFrame(0x8, body));
}

function handleWebSocket(socket) {
  clients.add(socket);
  socket.setNoDelay(true);
  socket.wsBuffer = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    socket.wsBuffer = Buffer.concat([socket.wsBuffer, chunk]);
    while (socket.wsBuffer.length >= 2 && !socket.destroyed) {
      const b0 = socket.wsBuffer[0];
      const b1 = socket.wsBuffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let length = b1 & 0x7f;
      let offset = 2;

      if (length === 126) {
        if (socket.wsBuffer.length < 4) return;
        length = socket.wsBuffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (socket.wsBuffer.length < 10) return;
        const largeLength = socket.wsBuffer.readBigUInt64BE(2);
        if (largeLength > BigInt(MAX_PAYLOAD)) {
          closeWithCode(socket, 1009, 'Message too large');
          return;
        }
        length = Number(largeLength);
        offset = 10;
      }

      if (!masked) {
        closeWithCode(socket, 1002, 'Client frames must be masked');
        return;
      }
      if (length > MAX_PAYLOAD) {
        closeWithCode(socket, 1009, 'Message too large');
        return;
      }
      if (socket.wsBuffer.length < offset + 4 + length) return;

      const mask = socket.wsBuffer.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.from(socket.wsBuffer.subarray(offset, offset + length));
      socket.wsBuffer = socket.wsBuffer.subarray(offset + length);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];

      if (!fin) {
        closeWithCode(socket, 1003, 'Fragmented frames are not supported by this test');
        return;
      }

      if (opcode === 0x1) {
        if (!socket.destroyed) socket.write(makeFrame(0x1, Buffer.from('echo:' + payload.toString('utf8'))));
      } else if (opcode === 0x8) {
        if (!socket.destroyed) socket.end(makeFrame(0x8, payload));
        return;
      } else if (opcode === 0x9) {
        if (!socket.destroyed) socket.write(makeFrame(0xA, payload));
      } else if (opcode !== 0xA) {
        closeWithCode(socket, 1003, 'Only text messages are supported');
        return;
      }
    }
  });

  socket.on('close', () => clients.delete(socket));
  socket.on('error', () => clients.delete(socket));
}

const server = http.createServer((req, res) => {
  const path = new URL(req.url || '/', 'http://localhost').pathname;
  if (req.method === 'GET' && path === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ status: 'ok', service: 'enzonic-ws-probe' }));
    return;
  }
  if (req.method === 'GET' && path === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.on('upgrade', (req, socket) => {
  const path = new URL(req.url || '/', 'http://localhost').pathname;
  const key = req.headers['sec-websocket-key'];
  const upgrade = String(req.headers.upgrade || '').toLowerCase();
  const connection = String(req.headers.connection || '').toLowerCase();

  if (path !== '/ws' || upgrade !== 'websocket' || !connection.includes('upgrade') || !key || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return;
  }
  const decodedKey = Buffer.from(key, 'base64');
  if (decodedKey.length !== 16) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return;
  }

  const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  handleWebSocket(socket);
});

const heartbeat = setInterval(() => {
  for (const socket of clients) {
    if (!socket.destroyed) socket.write(makeFrame(0x9, Buffer.from('ping')));
  }
}, 25000);

server.listen(PORT, HOST, () => {
  console.log(`WebSocket probe listening on ${HOST}:${PORT}`);
});

function shutdown() {
  clearInterval(heartbeat);
  for (const socket of clients) closeWithCode(socket, 1001, 'Server shutting down');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
