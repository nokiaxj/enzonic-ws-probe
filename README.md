# Enzonic WebSocket probe

A minimal Node.js HTTP + WebSocket echo service used only to test whether an Enzonic Deploy Server-mode project accepts HTTPS WebSocket upgrades.

## Routes

- `GET /` — browser test page
- `GET /health` — JSON health check
- `GET /ws` — WebSocket echo endpoint (`echo:<message>`)

## Runtime

- Node.js 20+
- `npm start`
- Listens on `0.0.0.0:$PORT` (defaults to 8080 if `PORT` is not provided)

This test service has no credentials, no third-party dependencies and no proxy functionality.
