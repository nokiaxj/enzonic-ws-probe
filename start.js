const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORK_DIR = __dirname;
const BIN_PATH = path.join(WORK_DIR, 'xr');
const TEMPLATE_PATH = path.join(WORK_DIR, 'config.template.json');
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

  return 8080;
}

const port = resolvePort();
const host = process.env.HOST || '0.0.0.0';

function ensureExecutable(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Binary not found at ${filePath}`);
  }
  fs.chmodSync(filePath, 0o755);
  try {
    execSync(`chmod +x "${filePath}"`, { stdio: 'ignore' });
  } catch (_) {}
}

function prepareConfig() {
  if (!fs.existsSync(TEMPLATE_PATH)) {
    if (!fs.existsSync(CONFIG_PATH)) {
      throw new Error(`Missing both ${TEMPLATE_PATH} and ${CONFIG_PATH}`);
    }
    return CONFIG_PATH;
  }

  let raw = fs.readFileSync(TEMPLATE_PATH, 'utf8');

  const replacements = {
    __PORT__: String(port),
    __HOST__: String(host),
    __UUID__: String(process.env.APP_UUID || ''),
    __PATH__: String(process.env.APP_PATH || '/')
  };

  for (const [key, val] of Object.entries(replacements)) {
    raw = raw.split(key).join(val);
  }

  JSON.parse(raw);
  fs.writeFileSync(CONFIG_PATH, raw, 'utf8');
  return CONFIG_PATH;
}

function main() {
  try {
    console.log(
      `[boot] Resolved port=${port} (PORT=${process.env.PORT || 'unset'}), host=${host}`
    );
    ensureExecutable(BIN_PATH);
    const activeConfig = prepareConfig();

    const child = spawn(BIN_PATH, ['run', '-c', activeConfig], {
      cwd: WORK_DIR,
      stdio: 'inherit',
      env: {
        ...process.env,
        PORT: String(port)
      }
    });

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