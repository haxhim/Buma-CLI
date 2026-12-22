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

export function help({ t }) {
  const lines = [
    [
      'link [URL]',
      'Sign in to local Studio or paste a project URL',
      'Log masuk ke Studio tempatan atau tampal URL projek',
    ],
    [
      'link --guest',
      'Start a separate CLI guest workspace',
      'Mulakan ruang tetamu CLI yang berasingan',
    ],
    [
      'status / projects',
      'See the account, model and saved projects',
      'Lihat akaun, model dan senarai projek',
    ],
    ['use <name|id|URL>', 'Select a saved project', 'Pilih projek sedia ada'],
    ['new <name> [--template shop]', 'Create a project', 'Cipta projek'],
    [
      'open [preview|connections]',
      'Launch Studio. Add --print for URL only',
      'Buka Studio. Guna --print untuk URL sahaja',
    ],
    [
      'connections [id]',
      'List connections or change the Studio default',
      'Lihat atau tukar sambungan lalai Studio',
    ],
    ['ask <text>', 'Ask about the saved project', 'Tanya tentang projek tersimpan'],
    [
      'plan / review / build <text>',
      'Plan, review or propose edits',
      'Rancang, semak atau cadangkan suntingan',
    ],
    [
      'history / diff [path]',
      'Read messages or inspect pending edits',
      'Lihat mesej atau semak cadangan',
    ],
    [
      'approve <run> [path ...]',
      'Apply all or selected proposed files',
      'Terima semua atau sebahagian fail',
    ],
    [
      'discard / stop / undo <run>',
      'Reject, stop or reverse a run by ID',
      'Tolak, hentikan atau undur mengikut ID',
    ],
    [
      'files / read <path> / check',
      'Inspect saved source and diagnostics',
      'Semak kod dan diagnostik projek',
    ],
    [
      'save <path> --revision N',
      'Replace one text file from stdin',
      'Ganti satu fail teks dari stdin',
    ],
    ['export <file.zip>', 'Download a source archive', 'Muat turun arkib kod sumber'],
    [
      'logout [--local]',
      'Revoke this session or forget it locally',
      'Tamatkan sesi ini atau padam salinan setempat',
    ],
  ];
  return [
    t(
      'Run buma <command> or use /commands in the interactive shell.',
      'Guna buma <arahan> atau /arahan dalam terminal interaktif.',
    ),
    ...lines.map(([cmd, en, ms]) => '  ' + cmd.padEnd(31) + t(en, ms)),
    '',
    t(
      'Plain text asks a question. /exit quits.',
      'Teks biasa dihantar sebagai soalan. /exit untuk keluar.',
    ),
    t(
      'AI requests send saved project context through Studio and may use credits.',
      'Permintaan AI menghantar konteks projek melalui Studio dan mungkin menggunakan kredit.',
    ),
    '  --lang ms|en    --ascii    --no-color    --version    --help',
  ].join('\n');
}
