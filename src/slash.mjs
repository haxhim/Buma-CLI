import { mark } from './mascot.mjs';
import { emitKeypressEvents } from 'node:readline';
import { PassThrough } from 'node:stream';

export function studioGroups(t) {
  return [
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
}

const common = [
  ['clear', 'Clear the screen', 'Bersihkan skrin'],
  ['exit', 'Exit Buma', 'Keluar dari Buma'],
];
const help = ['help', 'Show help', 'Lihat bantuan'];
const developer = [
  help,
  ['provider', 'Choose an AI provider', 'Pilih penyedia AI'],
  ['model', 'Show or set the model ID', 'Lihat atau tetapkan ID model'],
  ['models', 'Choose an available model', 'Pilih model yang tersedia'],
  ['mini', 'Run Mini Sub Buma tasks in parallel', 'Jalankan tugas Mini Sub Buma serentak'],
  ['search', 'Search the web', 'Cari di web'],
  ['mcp', 'List MCP servers or their tools', 'Lihat pelayan atau alat MCP'],
  ['tools', 'List available tools', 'Lihat alat yang tersedia'],
  ['plan', 'Plan a change without editing', 'Rancang perubahan tanpa suntingan'],
  ['review', 'Review the code', 'Semak kod'],
  ['run', 'Review and run a command', 'Semak dan jalankan arahan'],
  ['undo', 'Undo the last file edit', 'Undur suntingan fail terakhir'],
  ['image', 'Ask about an image', 'Tanya tentang imej'],
  ['memory', 'Read BUMA.md', 'Baca BUMA.md'],
  ['skills', 'List installed skills', 'Lihat kemahiran dipasang'],
  ['sessions', 'List saved sessions', 'Lihat sesi tersimpan'],
  ['resume', 'Resume a session', 'Sambung sesi'],
  ['new', 'Start a new conversation', 'Mulakan perbualan baharu'],
];

export function choices({ ui, mode, readOnly }) {
  const { t } = ui;
  let commands;
  if (mode === 'start') {
    commands = [
      ['studio', 'Open Studio Mode', 'Buka Mod Studio'],
      ['dev', 'Open Developer Mode', 'Buka Mod Pembangun'],
    ];
  } else if (mode === 'studio') {
    commands = [
      ['menu', 'Show the main menu', 'Lihat menu utama'],
      help,
      ['commands', 'List all commands', 'Lihat semua arahan'],
      ['guest', 'Try a separate guest workspace', 'Cuba ruang tetamu berasingan'],
      ...studioGroups(t).flatMap(([, items]) => items),
    ];
  } else {
    const unavailable = readOnly ? ['run', 'undo', 'mini', 'search'] : [];
    commands = developer.filter(([name]) => !unavailable.includes(name));
  }
  // Reuse the Studio help catalogue, dropping one-shot and example arguments.
  const result = new Map();
  for (const [usage, en, ms] of [...commands, ...common]) {
    const name = usage.split(' ')[0];
    if (name === 'save' || result.has(name)) continue;
    result.set(name, { name: '/' + name, description: t(en, ms) });
  }
  return [...result.values()];
}

export function suggestionRows(ui, items, index, width, height) {
  if (!items.length || width < 12 || height < 3) return [];
  const count = Math.min(items.length, 6, height - 2);
  const start = Math.min(Math.max(0, index - count + 1), items.length - count);
  const lines = items.slice(start, start + count).map(({ name, description }, i) => {
    const active = i + start === index;
    const pointer = active ? (ui.ascii ? '> ' : '› ') : '  ';
    const title = pointer + name;
    const space = width - 1 - 16;
    const detail =
      space >= 10
        ? description.length <= space
          ? description
          : description.slice(0, space - 3).trimEnd() + '...'
        : '';
    const row = (detail ? title.padEnd(16) + detail : title).slice(0, width - 1);
    return active ? ui.paint('1;38;2;247;184;62', row) : row;
  });
  const keys = ui.ascii ? 'Up/Down' : '↑↓';
  const hint = keys + ui.t(' select   Tab fill   Esc hide', ' pilih   Tab isi   Esc tutup');
  const position = index + 1 + '/' + items.length;
  lines.push(
    ui.paint(
      2,
      ('  ' + position + (width >= hint.length + position.length + 7 ? '   ' + hint : '')).slice(
        0,
        width - 1,
      ),
    ),
  );
  return lines;
}

// Route decoded keystrokes to readline's regular editor. Only intercept menu
// navigation when the entire line is a slash command without arguments.
export function slashInput(source, output, options) {
  const input = new PassThrough();
  const all = choices(options);
  const raw = !!source.isRaw;
  let rl,
    index = 0,
    matches = [],
    visible = false,
    finished = false,
    pending = false;

  // A short blink welcomes the next action, without holding up typing.
  let blinkTimer;
  function wake() {
    if (!blinkTimer) return;
    clearTimeout(blinkTimer);
    blinkTimer = null;
    output.write('\r' + mark(options.ui) + '  ');
  }

  function draw(lines) {
    if (!visible && !lines.length) return;
    const { cols } = rl.getCursorPos();
    // Printing real newlines makes space even at the bottom of a terminal.
    const down = Math.max(1, lines.length);
    output.write(
      '\r\n\x1b[J' +
        lines.join('\r\n') +
        '\x1b[' +
        down +
        'A\r' +
        (cols ? '\x1b[' + cols + 'C' : ''),
    );
    visible = lines.length > 0;
  }

  function render() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (!finished)
        draw(suggestionRows(options.ui, matches, index, output.columns || 80, output.rows || 24));
    });
  }

  function dismiss() {
    matches = [];
    index = 0;
    draw([]);
  }

  function press(text, key = {}) {
    if (finished) return;
    wake();
    const name = key.name;
    if (matches.length && name === 'escape') return dismiss();
    if (matches.length && !key.ctrl && !key.meta) {
      if (name === 'up' || name === 'down') {
        index = (index + (name === 'up' ? -1 : 1) + matches.length) % matches.length;
        return render();
      }
      const selected = matches[index].name;
      const enter = name === 'return' || name === 'enter';
      if (name === 'tab' || (enter && selected !== rl.line)) {
        dismiss();
        const tail = selected.slice(rl.line.length);
        rl.write(tail + ' ');
        return;
      }
    }
    dismiss();
    if (name === 'return' || name === 'enter') finished = true;
    rl.write(text, key);
    if (!finished && !rl.closed && rl.cursor === rl.line.length && /^\/[a-z]*$/.test(rl.line)) {
      matches = all.filter((item) => item.name.startsWith(rl.line));
      const exact = matches.findIndex((item) => item.name === rl.line);
      if (exact > 0) matches.unshift(...matches.splice(exact, 1));
      render();
    }
  }

  function end() {
    rl.close();
  }
  return {
    input,
    blink() {
      if (!options.ui.motion || options.mode === 'start' || (output.columns || 80) < 12) return;
      output.write('\r' + mark({ ...options.ui, blink: true }) + '  ');
      blinkTimer = setTimeout(wake, 125);
      blinkTimer.unref();
    },
    start(editor) {
      rl = editor;
      emitKeypressEvents(source);
      source.setRawMode?.(true);
      source.on('keypress', press);
      source.once('end', end);
      output.on('resize', render);
      source.resume();
    },
    stop() {
      clearTimeout(blinkTimer);
      finished = true;
      dismiss();
      source.off('keypress', press);
      source.off('end', end);
      output.off('resize', render);
      source.pause();
      source.setRawMode?.(raw);
      input.destroy();
    },
  };
}
