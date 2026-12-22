import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { stdin, stdout, stderr } from 'node:process';

export const clean = (value) =>
  stripVTControlCharacters(String(value ?? ''))
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');
export const label = (value) => clean(value).replace(/\s+/g, ' ').trim();

export function terminal(lang, opts) {
  const t = (en, ms) => (lang === 'ms' ? ms : en);
  const color =
    !!stdout.isTTY &&
    !opts['no-color'] &&
    !('NO_COLOR' in process.env) &&
    process.env.TERM !== 'dumb';
  const paint = (n, s) => (color ? '\x1b[' + n + 'm' + s + '\x1b[0m' : s);
  const ascii =
    opts.ascii ||
    process.env.TERM === 'dumb' ||
    (process.platform === 'win32' && !process.env.WT_SESSION && !process.env.TERM_PROGRAM);
  return {
    lang,
    t,
    color,
    cmd: 'buma ',
    ascii: !!ascii,
    paint,
    columns: stdout.columns || 80,
    out: (...args) => console.log(...args.map(clean)),
    note: (s) => console.error(paint(36, clean(s))),
    error: (e) => console.error(paint(31, 'Buma') + '  ' + clean(e.message)),
  };
}

// Never place credentials in argv or readline history. The muted output still
// uses readline's terminal editor, including erase and paste, on Windows.
export async function question(prompt, secret = false) {
  if (!stdin.isTTY || !stderr.isTTY)
    throw new Error('Use a terminal or pass --email and --password-stdin.');
  const sink = secret
    ? new Writable({
        write(chunk, encoding, done) {
          done();
        },
      })
    : stderr;
  const rl = createInterface({ input: stdin, output: sink, terminal: true, historySize: 0 });
  if (secret) stderr.write(prompt);
  const cancel = new AbortController();
  rl.once('close', () => cancel.abort());
  rl.once('SIGINT', () => cancel.abort());
  try {
    return await rl.question(secret ? '' : prompt, { signal: cancel.signal });
  } catch (err) {
    if (cancel.signal.aborted) throw new Error('Cancelled.');
    throw err;
  } finally {
    rl.close();
    if (secret) stderr.write('\n');
  }
}

export async function piped(max) {
  if (stdin.isTTY) throw new Error('Pipe input on stdin.');
  let result = '';
  stdin.setEncoding('utf8');
  for await (const part of stdin) {
    result += part;
    if (result.length > max + 2) throw new Error('Input too long.');
  }
  return result;
}

export function browserCommand(url, platform = process.platform) {
  switch (platform) {
    case 'darwin':
      return ['open', [url]];
    case 'win32':
      return ['rundll32.exe', ['url.dll,FileProtocolHandler', url]];
    default:
      return ['xdg-open', [url]];
  }
}

export async function launch(url) {
  const [command, args] = browserCommand(url);
  await new Promise((resolve, reject) => {
    const proc = spawn(command, args, { shell: false, stdio: 'ignore', windowsHide: true });
    const fail = () => reject(new Error('Open the printed Studio URL in your browser.'));
    proc.once('error', fail);
    proc.once('exit', (code) => (code === 0 ? resolve() : fail()));
  });
}

export function clearScreen(output = stdout) {
  // Clear the visible terminal and home the cursor. Leave scrollback and pipes alone.
  if (output.isTTY && process.env.TERM !== 'dumb') output.write('\x1b[2J\x1b[H');
}

export function help({ t, cmd }, all = false) {
  if (!all)
    return [
      t('Type buma and pick a mode.', 'Taip buma dan pilih mod.'),
      t('1. buma studio   Work with Studio projects.', '1. buma studio   Projek di Studio.'),
      t(
        '2. buma dev      Work in the current folder.',
        '2. buma dev      Bekerja dalam folder ini.',
      ),
      t(
        'Pick a number and approve the session to begin.',
        'Pilih nombor dan benarkan sesi untuk bermula.',
      ),
      '',
      t(
        'Ask a question, like "What does this app do?"',
        'Terus tanya, contohnya "Apa fungsi aplikasi ini?"',
      ),
      t('For local code, see buma dev --help.', 'Untuk kod tempatan, lihat buma dev --help.'),
      '',
      t(
        'Type clear in Buma to return to the start screen.',
        'Taip clear dalam Buma untuk kembali ke paparan asal.',
      ),
      t('All commands', 'Semua arahan') + '    buma help all',
    ].join('\n');
  const groups = [
    [
      t('Get started', 'Mula'),
      [
        ['link', 'Sign in to Studio', 'Log masuk ke Studio'],
        ['link --guest', 'Try a separate guest workspace', 'Cuba ruang tetamu berasingan'],
        ['status', 'Check your account and current project', 'Semak akaun dan projek semasa'],
        ['connections', 'See your AI models', 'Lihat model AI'],
        ['open connections', 'Set up AI in Studio', 'Sambungkan AI di Studio'],
        ['logout', 'Sign out', 'Log keluar'],
      ],
    ],
    [
      t('Projects', 'Projek'),
      [
        ['templates', 'List project templates', 'Lihat templat projek'],
        ['preview', 'Open project preview', 'Buka pratonton projek'],
        ['deploy', 'Publish a saved revision after approval', 'Terbitkan versi selepas kelulusan'],
        ['projects', 'List your projects', 'Senaraikan projek'],
        ['use "Kedai Kopi"', 'Choose a project by name', 'Pilih projek mengikut nama'],
        ['new "Kedai Kopi"', 'Create a project', 'Cipta projek'],
        ['open', 'Open your project in Studio', 'Buka projek di Studio'],
        ['open preview', 'Preview the app', 'Lihat pratonton'],
        ['export kedai.zip', 'Download the source code', 'Muat turun kod projek'],
      ],
    ],
    [
      t('Ask AI', 'Tanya AI'),
      [
        ['ask', 'Ask about this project', 'Tanya tentang projek'],
        ['plan', 'Plan a change', 'Rancang perubahan'],
        ['review', 'Check the code with AI', 'Semak kod dengan AI'],
        ['build', 'Suggest an edit', 'Cadangkan suntingan'],
        ['history', 'Read past messages', 'Baca mesej lepas'],
      ],
    ],
    [
      t('Review edits', 'Semak perubahan'),
      [
        ['diff', 'Compare proposed changes', 'Bandingkan perubahan'],
        ['approve ID', 'Apply suggested changes', 'Terima perubahan'],
        ['discard ID', 'Reject a proposal', 'Tolak cadangan'],
        ['stop ID', 'Stop a request', 'Hentikan permintaan'],
        ['undo ID', 'Undo the last edit', 'Undur suntingan terakhir'],
      ],
    ],
    [
      t('Files', 'Fail'),
      [
        ['files', 'List files and revision', 'Lihat fail dan versi'],
        ['read app.js', 'Read one file', 'Baca satu fail'],
        ['check', 'Check for errors', 'Cari ralat'],
        [
          'save app.js --revision 3',
          'Replace a file from standard input',
          'Ganti fail menggunakan input standard',
        ],
      ],
    ],
  ];
  const result = [];
  for (const [title, entries] of groups) {
    result.push(title);
    for (const [command, en, ms] of entries) {
      const prefix = command.startsWith('save ') ? 'buma ' : cmd;
      result.push('  ' + (prefix + command).padEnd(27) + '  ' + t(en, ms));
    }
    result.push('');
  }
  result.push(
    t(
      'Add your message after ask, plan, review or build.',
      'Tulis permintaan selepas ask, plan, review atau build.',
    ),
    t(
      'In the menu, choose a number instead of copying an ID.',
      'Dalam menu, pilih nombor tanpa menyalin ID.',
    ),
    t(
      'clear returns to the start screen. 0 exits.',
      'clear kembali ke paparan asal. 0 untuk keluar.',
    ),
    '--lang ms|en    --ascii    --no-color    --version    --help',
  );
  return result.join('\n');
}
