import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const bin = fileURLToPath(new URL('../bin/buma.mjs', import.meta.url));

export async function sandbox(t) {
  const home = await mkdtemp(join(tmpdir(), 'Buma CLI '));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }));
  const cli = (args, input = '', expected = 0) =>
    new Promise((resolve, reject) => {
      const proc = execFile(
        process.execPath,
        [bin, '--lang', 'en', ...args],
        {
          cwd: home,
          env: { ...process.env, BUMA_HOME: home },
          timeout: 20_000,
        },
        (err, out, stderr) => {
          try {
            assert.equal(err?.code ?? 0, expected, args[0] + ' ' + out + ' ' + stderr);
            resolve(out + stderr);
          } catch (error) {
            reject(error);
          }
        },
      );
      proc.stdin.on('error', (err) => {
        if (err.code !== 'EPIPE') reject(err);
      });
      proc.stdin.end(input);
    });
  return { home, cli };
}
