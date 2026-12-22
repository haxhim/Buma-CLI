// Exercise the actual npm shims, including buma.cmd on Windows.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import pkg from '../package.json' with { type: 'json' };

const folder = mkdtempSync(join(tmpdir(), 'Buma package '));
try {
  const npm = (...args) =>
    execFileSync(
      process.execPath,
      [process.env.npm_execpath, ...args, '--cache', join(folder, 'npm-cache')],
      { encoding: 'utf8' },
    );
  const [{ filename }] = JSON.parse(
    npm('pack', '--json', '--offline', '--ignore-scripts', '--pack-destination', folder),
  );
  npm(
    'install',
    '--offline',
    '--no-audit',
    '--no-fund',
    '--ignore-scripts',
    '--prefix',
    folder,
    resolve(folder, filename),
  );
  const windows = process.platform === 'win32';
  const bin = windows ? 'node_modules\\.bin\\buma.cmd' : './node_modules/.bin/buma';
  const run = (...args) =>
    execFileSync(windows ? 'cmd.exe' : bin, windows ? ['/d', '/c', bin, ...args] : args, {
      cwd: folder,
      encoding: 'utf8',
    });
  assert.equal(run('--version').trim(), pkg.version);
  assert.match(run('--help', '--lang', 'ms', '--ascii'), /Buma CLI[\s\S]*Pilih nombor/);
  assert.match(run('--help', '--lang', 'en'), /Pick a number/);
  assert.match(run('dev', '--help'), /mini[\s\S]*mcp/);
  assert.match(run('dev', '--lang', 'ms', '--help'), /penyedia/);
  assert.match(run('studio', '--help'), /Studio/);
  console.log(
    'Installed buma ' + pkg.version + ' passed on ' + process.platform + ' ' + process.arch,
  );
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
