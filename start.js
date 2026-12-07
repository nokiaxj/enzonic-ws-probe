const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORK_DIR = __dirname;
const BIN_PATH = path.join(WORK_DIR, 'xr');
const TEMPLATE_PATH = path.join(WORK_DIR, 'config.template.json');
const CONFIG_PATH = path.join(WORK_DIR, 'config.json');

const RUNTIME_DIR = '/tmp';
const RUNTIME_CONFIG_PATH = path.join(RUNTIME_DIR, 'config.json');

function resolvePort() {
  const candidates = [
    process.env.PORT,
    process.env.SERVER_PORT,
    process.env.APP_PORT
  ];

  for (const val of candidates) {
    if (val !== undefined && val !== '') {
      const num = parseInt(String(val).trim(), 10);
      if (!Number.isNaN(num) && num > 0 && num <= 65535) {
        return num;
      }
    }
  }

  return 3000;
}

const port = resolvePort();
const host = process.env.HOST || '0.0.0.0';

function prepareConfig() {
  const srcTemplate = fs.existsSync(TEMPLATE_PATH) ? TEMPLATE_PATH : null;
  const srcConfig = fs.existsSync(CONFIG_PATH) ? CONFIG_PATH : null;
  const sourceFile = srcTemplate || srcConfig;

  if (!sourceFile) {
    throw new Error(`Missing both ${TEMPLATE_PATH} and ${CONFIG_PATH}`);
  }

  let raw = fs.readFileSync(sourceFile, 'utf8');
  raw = raw
    .split('__PORT__').join(String(port))
    .split('__HOST__').join(String(host))
    .split('__UUID__').join(String(process.env.APP_UUID || ''))
    .split('__PATH__').join(String(process.env.APP_PATH || '/'));

  JSON.parse(raw);
  fs.writeFileSync(RUNTIME_CONFIG_PATH, raw, 'utf8');
  return RUNTIME_CONFIG_PATH;
}

function main() {
  try {
    console.log(
      `[boot] Resolved port=${port} (PORT=${process.env.PORT || 'unset'}), host=${host}, bin=${BIN_PATH}`
    );

    if (!fs.existsSync(BIN_PATH)) {
      throw new Error(`Binary not found at ${BIN_PATH}`);
    }

    const activeConfig = prepareConfig();

    const child = spawn(BIN_PATH, ['run', '-c', activeConfig], {
      cwd: WORK_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PORT: String(port)
      }
    });

    child.stdout.on('data', (chunk) => process.stdout.write(chunk));
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));

    const forwardSignal = (signal) => {
      if (!child.killed) {
        child.kill(signal);
      }
    };

    process.on('SIGTERM', () => forwardSignal('SIGTERM'));
    process.on('SIGINT', () => forwardSignal('SIGINT'));

    child.on('error', (err) => {
      console.error('[boot] Failed to spawn child process:', err);
      process.exit(1);
    });

    child.on('exit', (code, signal) => {
      if (signal) {
        console.warn(`[boot] Process terminated by signal ${signal}`);
        process.exit(1);
      }
      console.warn(`[boot] Process exited with code ${code}`);
      process.exit(code === 0 ? 1 : (code || 1));
    });
  } catch (err) {
    console.error('[boot] Startup error:', err.message);
    process.exit(1);
  }
}

main();
