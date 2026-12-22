import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { display, redactor, tool } from './safety.mjs';

const id = { type: 'integer', minimum: 1 };
export const serverTools = [
  tool(
    'start_server',
    'Start a foreground development server for the rest of this interactive session after approval. Use an executable and argument array without a shell. Bind to loopback unless the user asks otherwise. On Windows run npm through cmd.exe.',
    {
      command: { type: 'string' },
      args: { type: 'array', items: { type: 'string' }, maxItems: 64 },
    },
    ['command', 'args'],
  ),
  tool(
    'server_status',
    'Get the process state and latest log output of a server started in this session.',
    { id },
    ['id'],
  ),
  tool('stop_server', 'Stop one server started by this session.', { id }, ['id']),
];

export function servers({ env, cwd, confirm, lang }) {
  const running = new Map();
  const redact = redactor(env);
  const windows = process.platform === 'win32';
  const allowed =
    /^(?:path|home|user|userprofile|lang|lc_all|term|tmp|temp|tmpdir|systemroot|comspec|pathext|windir|appdata|localappdata)$/i;
  const childEnv = Object.fromEntries(Object.entries(env).filter(([name]) => allowed.test(name)));
  let serial = 0;

  function stop(item) {
    if (item.done || item.stopping || !item.child.pid) return;
    item.stopping = true;
    if (windows) {
      const result = spawnSync(
        join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/pid', String(item.child.pid), '/t', '/f'],
        {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 3500,
          env: childEnv,
        },
      );
      if (result.status !== 0) item.child.kill();
    } else {
      try {
        process.kill(-item.child.pid, 'SIGKILL');
      } catch {
        item.child.kill();
      }
    }
    item.child.stdout.destroy();
    item.child.stderr.destroy();
  }
  function stopAll() {
    for (const item of running.values()) stop(item);
  }
  async function start({ command, args }) {
    for (const [key, item] of running) if (item.done) running.delete(key);
    if (running.size >= 3) throw new Error('Stop a server first (3 running).');
    if (
      typeof command !== 'string' ||
      !command.trim() ||
      !Array.isArray(args) ||
      args.length > 64 ||
      [command, ...args].some((s) => typeof s !== 'string' || /[\p{C}\u2028\u2029]/u.test(s))
    )
      throw new Error('Expected a visible executable and arguments.');
    const line = JSON.stringify([command, ...args]);
    if (line.length > 3000 || line !== redact(line)) throw new Error('Invalid server command.');
    const warning =
      lang === 'ms'
        ? 'Jalankan pelayan dengan hak pengguna sehingga sesi tamat? Ia boleh mengakses fail di luar projek.'
        : 'Run a server as your user until the session ends? It can access files outside this project.';
    if (!(await confirm(warning + '\n' + JSON.stringify(cwd) + '\n' + line)))
      throw new Error('Server declined.');
    const child = spawn(command, args, {
      cwd,
      env: { ...childEnv, NO_COLOR: '1' },
      shell: false,
      windowsHide: true,
      detached: !windows,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const item = { child, done: false, log: '', status: 'running' };
    const index = ++serial;
    const collect = (part) => {
      item.log = (item.log + part).slice(-24000);
    };
    for (const pipe of [child.stdout, child.stderr]) pipe.setEncoding('utf8').on('data', collect);
    child.once('close', (code, signal) => {
      item.done = true;
      item.status = 'exited ' + (code ?? signal);
    });
    child.on('error', () => {
      item.status = 'process error';
    });
    await once(child, 'spawn');
    if (!process.listeners('exit').includes(stopAll)) process.once('exit', stopAll);
    running.set(index, item);
    return (
      'Started server ' + index + '. Use server_status for logs. Readiness has not been verified.'
    );
  }
  return {
    async run(name, args) {
      if (name === 'start_server') return start(args);
      const item = running.get(args.id);
      if (!item) throw new Error('Unknown server ID in this session.');
      if (name === 'stop_server') {
        if (
          !item.done &&
          !(await confirm((lang === 'ms' ? 'Hentikan pelayan ' : 'Stop server ') + args.id + '?'))
        )
          throw new Error('Stop declined.');
        stop(item);
        return 'Server ' + args.id + (item.done ? ' already stopped.' : ' stopping.');
      }
      return (
        'Server ' + args.id + ' ' + item.status + '\n' + display(redact(item.log)).slice(-12000)
      );
    },
    close() {
      stopAll();
      process.removeListener('exit', stopAll);
      running.clear();
    },
  };
}
