import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline/promises';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { stripVTControlCharacters as plain } from 'node:util';
import { choices, slashInput, suggestionRows } from '../src/slash.mjs';
import { activity } from '../src/motion.mjs';
import { mark } from '../src/mascot.mjs';
import { terminal } from '../src/terminal.mjs';

function editor(t, mode = 'dev', lang = 'en', motion = false) {
  const input = new PassThrough();
  const output = new PassThrough();
  Object.assign(output, { columns: 80, rows: 24 });
  const ui = { ...terminal(lang, { ascii: true, 'no-color': true }), motion };
  let display = '';
  output.on('data', (chunk) => (display += chunk));
  const menu = slashInput(input, output, { ui, mode });
  const rl = createInterface({ input: menu.input, output, terminal: true, historySize: 0 });
  menu.start(rl);
  const answer = rl.question(mark(ui) + '  ');
  menu.blink();
  t.after(() => {
    menu.stop();
    rl.close();
    input.destroy();
    output.destroy();
  });
  return {
    answer,
    rl,
    output,
    input,
    async type(s) {
      display = '';
      input.write(s);
      await setImmediate();
      return plain(display);
    },
    screen: () => plain(display),
  };
}

test('a leading slash draws live suggestions immediately, narrows and expands with editing', async (t) => {
  const ed = editor(t);
  const initial = await ed.type('/');
  assert.match(initial, /> \/help.*Show help/);
  assert.match(initial, /\/mini.*Mini Sub Buma/);
  assert.doesNotMatch(initial, /\/projects/);
  const models = await ed.type('mo');
  assert.match(models, /> \/model +Show or set/);
  assert.match(models, /\/models +Choose/);
  assert.doesNotMatch(models, /\/mini/);
  assert.match(await ed.type('\x7f'), /\/mini/);
  assert.match(await ed.type('i'), /\/mini/);
  await ed.type('\t');
  assert.equal(ed.rl.line, '/mini ');
  assert.doesNotMatch(await ed.type('test /review'), /Mini Sub Buma/);
  await ed.type('\r');
  assert.equal(await ed.answer, '/mini test /review');
});

test('Studio has its own Malay menu, arrows wrap and accepting a partial name only fills it', async (t) => {
  const ed = editor(t, 'studio', 'ms');
  assert.match(await ed.type('/'), /Lihat menu utama/);
  assert.match(await ed.type('\x1b[A'), /> \/exit/);
  assert.match(await ed.type('\x1b[B'), /> \/menu/);
  assert.match(await ed.type('pr'), /\/projects +Senaraikan projek/);
  assert.match(await ed.type('\x1b[B'), /> \/projects/);
  await ed.type('\r');
  assert.equal(ed.rl.line, '/projects ');
  await ed.type('\r');
  assert.equal(await ed.answer, '/projects ');
});

test('Escape closes suggestions and a fully typed /model still submits without alteration', async (t) => {
  const ed = editor(t);
  await ed.type('/mo');
  ed.input.emit('keypress', undefined, { name: 'escape', meta: true, sequence: '\x1b' });
  assert.equal(ed.rl.line, '/mo');
  assert.doesNotMatch(ed.screen().slice(-5), /model/);
  assert.match(await ed.type('del'), /> \/model +Show/);
  await ed.type('\r');
  assert.equal(await ed.answer, '/model');
});

test('normal chat, paths and command arguments do not trigger the command list', async (t) => {
  const ed = editor(t);
  const text = 'look at src/a.js and /mo';
  assert.doesNotMatch(await ed.type(text), /\/models|Tab fill/);
  await ed.type('\r');
  assert.equal(await ed.answer, text);
});

test('mode picker, read-only mode and narrow terminals only show usable rows', () => {
  const ui = terminal('en', { 'no-color': true, ascii: true });
  assert.deepEqual(
    choices({ ui, mode: 'start' }).map((v) => v.name),
    ['/studio', '/dev', '/clear', '/exit'],
  );
  const items = choices({ ui, mode: 'dev', readOnly: true });
  assert.ok(!items.some((item) => ['/run', '/mini', '/search', '/undo'].includes(item.name)));
  assert.ok(items.some((item) => item.name === '/review'));
  const studio = choices({ ui, mode: 'studio' });
  assert.ok(!studio.some((item) => item.name === '/save'));
  assert.equal(new Set(studio.map((item) => item.name)).size, studio.length);
  for (const width of [12, 18, 32, 50, 80]) {
    const rows = suggestionRows(ui, studio, studio.length - 1, width, 5);
    assert.ok(rows.every((row) => row.length < width));
    assert.equal(rows.length, 4);
    assert.match(rows.join('\n'), /> \/exit/);
  }
});

test('typing during a blink cancels the animation and preserves prompt contents', async (t) => {
  const ed = editor(t, 'dev', 'ms', true);
  assert.match(ed.screen(), /\[-u-\]\//);
  assert.match(await ed.type('/mi'), /\[ouo\]\/.*\/mi/s);
  assert.equal(ed.rl.line, '/mi');
  await ed.type('\t');
  await ed.type('one | two\r');
  assert.equal(await ed.answer, '/mini one | two');
});

test('one status line animates during work, pauses for prompts and cleans up on failure', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const frames = [];
  const out = { columns: 45, write: (s) => frames.push(s) };
  const status = activity(out);
  const ui = { ...terminal('ms', { ascii: true, 'no-color': true }), motion: true };
  await assert.rejects(
    status.run(ui, 'ask', async () => {
      t.mock.timers.tick(110);
      assert.notEqual(frames[0], frames[1]);
      assert.match(frames[1], /Berfikir/);
      status.pause();
      const before = frames.length;
      t.mock.timers.tick(300);
      assert.equal(frames.length, before);
      status.resume();
      status.phase('web_search');
      t.mock.timers.tick(110);
      assert.match(frames.at(-1), /Mencari di web/);
      throw new Error('stopped');
    }),
    /stopped/,
  );
  assert.equal(frames.at(-1), '\r\x1b[2K');
  const done = frames.length;
  t.mock.timers.tick(500);
  assert.equal(frames.length, done);
  await status.run({ ...ui, motion: false }, 'ask', async () => t.mock.timers.tick(120));
  assert.equal(frames.length, done);
});
