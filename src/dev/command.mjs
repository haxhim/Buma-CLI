import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tool, display, limited, redactor } from './safety.mjs';

export const commandTool = tool(
  'run_command',
  'Run one exact shell command from the workspace after approval. Use for tests, starting or cloning a project, Git, gh, Docker and SSH. No stdin, no background jobs. Prefer file tools for edits.',
  { command: { type: 'string' } },
  ['command'],
);

export async function runCommand(
  command,
  { cwd, confirm, redact = redactor(), lang, signal, readOnly = false, timeout = 120000 },
) {
  if (readOnly || !confirm) throw new Error('Commands require interactive approval.');
  if (
    typeof command !== 'string' ||
    !command.trim() ||
    command.length > 3000 ||
    /[\p{C}\u2028\u2029]/u.test(command) ||
    command !== display(command) ||
    command !== redact(command)
  )
    throw new Error('Use a single visible command without credentials.');
  const windows = process.platform === 'win32';
  const shell = windows ? join(process.env.SystemRoot, 'System32', 'cmd.exe') : '/bin/sh';
  const prompt =
    lang === 'ms'
      ? 'Arahan ini berjalan dengan hak pengguna anda dan boleh mengakses fail di luar projek.'
      : 'This command runs as you and can access files outside this project.';
  signal?.throwIfAborted();
  if (
    (await confirm(prompt + '\n' + shell + '  ' + JSON.stringify(cwd) + '\n> ' + command)) !== true
  )
    return 'Denied by user. Do not retry this command.';
  signal?.throwIfAborted();
  const allow =
    /^(?:path|home|user|userprofile|lang|lc_all|term|tmp|temp|tmpdir|systemroot|comspec|pathext|windir|appdata|localappdata|ssh_auth_sock)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => allow.test(name)));
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1' });
  return new Promise((resolve, reject) => {
    const child = spawn(
      shell,
      windows ? ['/d', '/s', '/c', '"' + command + '"'] : ['-c', command],
      {
        cwd,
        env,
        windowsHide: true,
        windowsVerbatimArguments: windows,
        detached: !windows,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let size = 0;
    const chunks = [];
    function collect(chunk) {
      if (size < 128 * 1024) chunks.push(chunk.subarray(0, 128 * 1024 - size));
      size += chunk.length;
    }
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    let stopped = false;
    function stop() {
      stopped = true;
      if (!child.pid) return;
      if (windows) {
        const kill = spawn(
          join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'],
          { env, windowsHide: true, stdio: 'ignore', timeout: 3000 },
        );
        kill.on('error', () => child.kill());
        kill.on('exit', (code) => {
          if (code !== 0) child.kill();
        });
      } else {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill();
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
    }
    const timer = setTimeout(stop, timeout);
    signal?.addEventListener('abort', stop, { once: true });
    child.once('error', reject);
    child.once('close', (code, reason) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      const output = redact(display(Buffer.concat(chunks).toString()));
      const status = stopped ? 'Stopped or timed out' : 'Exit ' + (code ?? reason);
      resolve(status + '\n' + limited(output) + (size > 128 * 1024 ? '\n[output limit]' : ''));
    });
  });
}
