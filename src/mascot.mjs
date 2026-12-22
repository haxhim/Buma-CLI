import { stripVTControlCharacters } from 'node:util';

// Gold and midnight blue from Buma's pixel art.
const gold = '38;2;247;184;62';
const navy = '48;2;15;24;44';
const paint = (color, code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);

export function mark({ color = false, ascii = false, blink = false } = {}) {
  if (ascii) return paint(color, gold, blink ? '[-u-]/' : '[ouo]/');
  const face = blink ? '˘ᴗ˘' : '•ᴗ•';
  const smile = color ? `\x1b[${navy};7m${face}\x1b[27;49m` : face;
  return paint(color, gold, `▟${smile}▛`);
}

// Two pixel rows per cell. Only the face needs a background on light terminals.
function mascot(ascii, color) {
  if (ascii)
    return [
      "         __##'",
      '  .##########.',
      '  ############',
      '  ## o     o # ##',
      "  ### \\__/ #####'",
      "##############''",
      '  ############',
      '   ###    ###',
    ];

  const face = (pixels) => (color ? `\x1b[${navy}m${pixels}\x1b[49m` : pixels);
  return [
    '         ▄▄█▀▀',
    '  ▄▄████████▄▄',
    `  ███${face('▀█████▀')}██`,
    `  ███${face('▄█████▄')}██ ██`,
    `  ████${face('▄▀▀▄')}██████▀`,
    '██████████████▀▀',
    '  ████████████',
    '   ███    ███',
  ];
}

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const wide =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\u3000-\u303f\uff01-\uff60\ufe0f]/u;

// Clip before styling so a truncation never splits a grapheme or an ANSI sequence.
function fit(text, limit, ascii) {
  const suffix = ascii ? '...'.slice(0, limit) : '…';
  let result = '',
    prefix = '',
    cells = 0;
  for (const { segment } of graphemes.segment(text)) {
    const glyph = ascii && /[^ -~]/.test(segment) ? '?' : segment;
    cells += wide.test(glyph) ? 2 : 1;
    if (cells > limit) return prefix.trimEnd() + suffix;
    result += glyph;
    if (cells <= limit - suffix.length) prefix = result;
  }
  return result;
}

export function banner({
  columns = 80,
  color = false,
  ascii = false,
  lang = 'ms',
  mode = 'studio',
  version = '',
  project = '',
  connection = '',
} = {}) {
  const width = Number.isFinite(columns) && columns >= 1 ? Math.floor(columns) : 80;
  const en = lang === 'en';
  const fields =
    mode === 'dev'
      ? [
          ['Folder', project],
          ['AI', connection],
        ]
      : [
          [en ? 'Project' : 'Projek', project || (en ? 'Not selected' : 'Belum dipilih')],
          [en ? 'Connection' : 'Sambungan', connection || (en ? 'Not linked' : 'Belum dipautkan')],
        ];
  const commands =
    mode === 'dev'
      ? ['/model', '/tools', '/help']
      : [...(!connection ? ['/link'] : []), ...(project ? ['/ask'] : []), '/projects', '/help'];

  const muted = (text) => paint(color, '2', text);
  const accent = (text) => paint(color, gold, text);
  const title = paint(color, '1', 'Buma CLI'.slice(0, width));
  const release = version && `v${version.replace(/^v/i, '')}`;
  const brand = muted(
    mode === 'dev' ? (en ? 'Developer Mode' : 'Mod Pembangun') : 'BuatanMalaysia AI',
  );

  function status(room) {
    const indent = Math.max(...fields.map(([label]) => label.length)) + 2;
    const space = room - indent;
    // Keep both values together under their labels if a narrow column cuts one short.
    if (
      space < 15 &&
      (space < 1 || fields.some(([, value]) => fit(value, space, false) !== value))
    ) {
      const inset = ' '.repeat(Math.min(2, room - 1));
      return fields.flatMap(([label, value]) => [
        muted(label.slice(0, room)),
        inset + fit(value, room - inset.length, ascii),
      ]);
    }
    return fields.map(([label, value]) => muted(label.padEnd(indent)) + fit(value, space, ascii));
  }

  if (width < 30) {
    const icon = mark({ color, ascii });
    const heading = `${icon}  ${title}`;
    const remaining = width - stripVTControlCharacters(heading).length;
    const lines = remaining >= 0 ? [heading] : [title];
    if (release && remaining >= release.length + 2) lines[0] += '  ' + muted(release);
    else if (release) lines.push(muted(fit(release, width, ascii)));
    lines.push(...status(width));
    let row = '';
    for (const command of commands) {
      if (row && row.length + 2 + command.length > width) {
        lines.push(accent(row));
        row = '';
      }
      row += (row ? '  ' : '') + command.slice(0, width);
    }
    return [...lines, accent(row)].join('\n');
  }

  // The sprite occupies 17 columns, with one left margin and a three-cell gap.
  const room = width - 21;
  const side = [];
  const below = [];
  if (width >= 50) {
    const heading = release ? `${title}  ${muted(fit(release, room - 10, ascii))}` : title;
    side.push(heading, brand, '', ...status(room), '', accent(commands.join('  ')));
  } else {
    side.push(title);
    if (release) side.push(muted(fit(release, room, ascii)));
    if (room >= 17) side.push(brand);
    side.push('', ...commands.map(accent));
    if (side.length <= 6) side.unshift('');
    below.push(...status(width - 1).map((line) => ' ' + line));
  }

  const rows = mascot(ascii, color).map((pixels, i) => {
    const art = ' ' + accent(pixels);
    if (!side[i]) return art;
    const length = stripVTControlCharacters(pixels).length;
    return art + ' '.repeat(20 - length) + side[i];
  });
  return [...rows, ...below].join('\n');
}
