const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORK_DIR = __dirname;
const BIN_PATH = path.join(WORK_DIR, 'xr');
const CONFIG_PATH = path.join(WORK_DIR, 'config.json');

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

function validateFiles() {
  if (!fs.existsSync(BIN_PATH)) {
    throw new Error(`Binary not found at ${BIN_PATH}`);
  }
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(`Config not found at ${CONFIG_PATH}`);
  }
  const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  JSON.parse(raw);
}

function main() {
  let child = null;

  try {
    console.log(
      `[boot] Resolved port=${port} (PORT=${process.env.PORT || 'unset'}), host=${host}, bin=${BIN_PATH}, cfg=${CONFIG_PATH}`
    );

    validateFiles();

    child = spawn(BIN_PATH, ['run', '-c', CONFIG_PATH], {
      cwd: WORK_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PORT: String(port),
        HOST: host
      }
    });

    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
    });

    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
    });

    const forwardSignal = (signal) => {
      if (child && !child.killed) {
        try {
          child.kill(signal);
        } catch (_) {}
      }
    };

    process.on('SIGTERM', () => forwardSignal('SIGTERM'));
    process.on('SIGINT', () => forwardSignal('SIGINT'));

    child.on('error', (err) => {
      console.error('[boot] Failed to spawn child process:', err.message);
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
