import assert from 'node:assert/strict';
import test from 'node:test';
import { stripVTControlCharacters as plain } from 'node:util';
import { banner, mark } from '../src/mascot.mjs';

test('Malay welcome shows Buma, version and empty Studio state', () => {
  const output = banner({ columns: 80, lang: 'ms', version: '0.1.0' });
  assert.equal(output.split('\n').length, 8);
  assert.match(output, /Buma CLI  v0\.1\.0/);
  assert.match(output, /BuatanMalaysia AI/);
  assert.match(output, /Projek +Belum dipilih/);
  assert.match(output, /Sambungan +Belum dipautkan/);
  assert.match(output, /███▀█████▀██/);
  assert.match(output, /███▄█████▄██ ██/);
  assert.match(output, /████▄▀▀▄██████▀/);
});

test('English status and shortcuts reflect project and connection independently', () => {
  for (const connection of ['', 'Studio']) {
    for (const project of ['', 'Kedai Buku']) {
      for (const columns of [20, 30, 38, 50, 80]) {
        const output = banner({ columns, lang: 'en', project, connection });
        const words = output.replace(/\s+/g, ' ');
        assert.ok(words.includes(`Project ${project || 'Not selected'}`));
        assert.ok(words.includes(`Connection ${connection || 'Not linked'}`));
        const expected = ['/help', '/projects'];
        if (!connection) expected.push('/link');
        if (project) expected.push('/ask');
        assert.deepEqual(output.match(/\/[a-z]+/g).sort(), expected.sort());
      }
    }
  }
});

test('colour adds only styling, including the gold sprite and navy facial details', () => {
  for (const columns of [22, 30, 49, 50, 100]) {
    const options = { columns, version: 'v0.1.0', project: 'Rumah' };
    const colored = banner({ ...options, color: true });
    assert.match(colored, /\x1b\[38;2;247;184;62m/);
    assert.match(colored, /\x1b\[48;2;15;24;44/);
    assert.equal(plain(colored), banner(options));
    assert.doesNotMatch(colored, /vv0/);
    for (const line of colored.split('\n')) {
      if (line.includes('\x1b')) assert.match(line, /\x1b\[0m[^\x1b]*$/);
    }
  }
});

test('ASCII fallback keeps the wave, smile and commands without Unicode', () => {
  const output = banner({
    columns: 60,
    ascii: true,
    project: 'Kopi ☕'.repeat(10),
    connection: 'Studio',
  });
  assert.match(output, /^[ -~\n]+$/);
  assert.ok(output.includes('o     o # ##'));
  assert.ok(output.includes('\\__/'));
  assert.ok(output.includes('...'));
  assert.ok(output.includes('/ask'));
  assert.ok(!output.includes('/link'));
});

test('layouts stay within the terminal, even at the transition widths', () => {
  for (const ascii of [false, true]) {
    for (const lang of ['ms', 'en']) {
      for (let columns = 9; columns <= 120; columns++) {
        const options = {
          columns,
          lang,
          ascii,
          version: '1'.repeat(140),
          project: 'x'.repeat(140),
        };
        const output = banner(options);
        assert.equal(output, plain(banner({ ...options, color: true })));
        assert.doesNotMatch(output, /[\x00-\x09\x0b-\x1f]| +\n|\s$/);
        assert.ok(output.includes('Buma CLI'));
        for (const command of ['/link', '/ask', '/projects', '/help'])
          assert.ok(output.includes(command));
        for (const line of output.split('\n')) {
          assert.ok(line.length <= columns, `Exceeded ${columns} columns: ${line}`);
        }
      }
    }
  }
});

test('long names fit in cells without splitting combining marks or emoji', () => {
  const output = banner({
    columns: 50,
    lang: 'en',
    connection: '茶'.repeat(20),
    project: 'Cafe\u0301 ' + '👩🏽‍💻'.repeat(12),
  });
  assert.ok(output.includes('茶'.repeat(8) + '…'));
  assert.ok(output.includes('Cafe\u0301 ' + '👩🏽‍💻'.repeat(5) + '…'));
  assert.ok(output.isWellFormed());
});

test('prompt mark is one small, self-contained icon in either mode', () => {
  for (const ascii of [false, true]) {
    const icon = mark({ ascii });
    assert.equal(icon, ascii ? '[ouo]/' : '▟•ᴗ•▛');
    const colored = mark({ ascii, color: true });
    assert.equal(plain(colored), icon);
    assert.ok(colored.endsWith('\x1b[0m'));
    assert.ok(banner({ columns: 20, ascii }).startsWith(icon));
  }
});
