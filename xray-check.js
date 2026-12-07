
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';

const VERSION = 'v26.11.9';
const URL =
  `https://github.com/XTLS/Xray-core/releases/download/${VERSION}/Xray-linux-64.zip`;

const EXPECTED_SHA256 =
  'b651f7e1d9966ee2c1b1ee1bf8b52c72771824d3065dce96bbc8bcc19ed95f82';

let result;

try {
  console.log('Downloading Xray:', VERSION);

  const response = await fetch(URL, {
    signal: AbortSignal.timeout(120000),
    headers: {
      'User-Agent': 'Enzonic-Xray-Compatibility-Test'
    }
  });

  if (!response.ok) {
    throw new Error(`Download failed: HTTP ${response.status}`);
  }

  const archive = Buffer.from(await response.arrayBuffer());

  if (archive.length > 50 * 1024 * 1024) {
    throw new Error('Archive is unexpectedly large');
  }

  console.log('Downloaded bytes:', archive.length);

  const sha256 = createHash('sha256')
    .update(archive)
    .digest('hex');

  if (sha256 !== EXPECTED_SHA256) {
    throw new Error(
      `SHA256 mismatch: ${sha256}`
    );
  }

  console.log('SHA256 verification: OK');

  const files = unzipSync(new Uint8Array(archive));

  const binaryName = Object.keys(files).find(
    name => name === 'xray' || name.endsWith('/xray')
  );

  if (!binaryName) {
    throw new Error(
      'Could not find xray executable in ZIP archive'
    );
  }

  const directory = join(os.tmpdir(), 'enzonic-xray-check');

  mkdirSync(directory, { recursive: true });

  const binaryPath = join(directory, 'xray');

  writeFileSync(binaryPath, files[binaryName]);
  chmodSync(binaryPath, 0o755);

  console.log('Xray executable extracted:', binaryPath);

  const execution = spawnSync(
    binaryPath,
    ['version'],
    {
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 1024 * 1024
    }
  );

  if (execution.error) {
    throw new Error(
      'Xray execution error: ' + execution.error.message
    );
  }

  if (execution.status !== 0) {
    throw new Error(
      'Xray exited with code ' + execution.status +
      '\n' + (execution.stderr || execution.stdout || '')
    );
  }

  result = {
    status: 'success',
    version: VERSION,
    architecture: process.arch,
    platform: process.platform,
    download_bytes: archive.length,
    sha256_verified: true,
    executable_path: binaryPath,
    exit_code: execution.status,
    xray_output: (execution.stdout || execution.stderr || '').trim()
  };

} catch (error) {
  result = {
    status: 'error',
    version: VERSION,
    architecture: process.arch,
    platform: process.platform,
    error: error.message,
    details: error.stack || ''
  };
}

globalThis.xrayCheckResult = result;

console.log('Xray check result:', JSON.stringify(result, null, 2));

// 无论测试成功还是失败，都启动原来的 HTTP 服务
await import('./server.js');
