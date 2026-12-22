import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { clearScreen } from '../src/terminal.mjs';
import { sandbox } from '../support/cli.mjs';

const bin = fileURLToPath(new URL('../bin/buma.mjs', import.meta.url));

// Let readline use its terminal editor on test pipes, including on Windows.
const tty =
  'data:text/javascript,process.stdin.isTTY=process.stdout.isTTY=process.stderr.isTTY=true';

async function session(home, answers, lang = 'en') {
  const proc = spawn(
    process.execPath,
    ['--import', tty, bin, 'studio', '--ascii', ...(lang ? ['--lang', lang] : [])],
    {
      cwd: home,
      env: { ...process.env, BUMA_HOME: home, TERM: 'xterm-256color', NO_COLOR: '1' },
      timeout: 6000,
    },
  );
  const done = once(proc, 'close');
  let output = '';
  let errors = '';
  let prompts = '';
  let index = 0;
  proc.stdout.setEncoding('utf8').on('data', (text) => (output += text));
  proc.stderr.setEncoding('utf8').on('data', (text) => {
    errors += text;
    prompts += text;
    const prompt =
      index === 0
        ? /\[y\/[NT]\] /
        : /(?:\[ouo\]\/  |Number(?: \[1\])?  |Project name  |What would you like to change\?  )/;
    if (prompt.test(stripVTControlCharacters(prompts))) {
      prompts = '';
      proc.stdin.write((answers[index++] ?? '/exit') + '\r');
    }
  });
  const [code] = await done;
  assert.equal(code, 0, output + prompts);
  assert.equal(index, answers.length, output + prompts);
  return output + stripVTControlCharacters(errors);
}

test('empty and negative answers cancel before opening the profile or showing a banner', async (t) => {
  const { home, cli } = await sandbox(t);
  await writeFile(join(home, 'session.json'), 'invalid', { mode: 0o600 });
  for (const answer of ['', 'n', 'no', 'not sure']) {
    const text = await session(home, [answer]);
    assert.match(text, /Session cancelled\./);
    assert.doesNotMatch(text, /Buma CLI|JSON|invalid|Unexpected|session\.json/i);
  }
  assert.match(await cli([], 'yes\n'), /Type buma and pick a mode/);
  assert.doesNotMatch(await cli(['--help']), /Allow this session/);
});

test('an unlinked user gets a sign-in choice on launch and when trying to chat', async (t) => {
  const { home } = await sandbox(t);
  const text = await session(home, ['Ya', 'Apa khabar?', '/exit'], 'ms');
  assert.match(text, /Buma CLI[\s\S]*Belum dipautkan[\s\S]*1 +Log masuk ke Studio/);
  assert.match(text, /Pilih 1 untuk log masuk/);
  assert.doesNotMatch(text, /\/build/);
});

test('each session requires consent and an expired login goes back to linking', async (t) => {
  const { home } = await sandbox(t);
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    assert.equal(req.url, '/api/overview');
    res.writeHead(calls <= 2 ? 200 : 401, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        user: { id: 'me' },
        projects: [{ id: 'p', name: 'Kedai' }],
        enabled: true,
        personalAI: true,
        configured: calls === 1,
        models: ['test'],
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const data = { origin, session: 'a'.repeat(64), owner: 'me', project: 'p' };
  await writeFile(join(home, 'session.json'), JSON.stringify(data), { mode: 0o600 });
  await session(home, ['N']);
  assert.equal(calls, 0);
  const linked = await session(home, ['YES', 'clear', '/clear', 'CLS', '/exit']);
  assert.match(linked, /Kedai[\s\S]*Edit project with AI/);
  assert.doesNotMatch(linked, /\/link/);
  const screens = linked.split('\x1b[2J\x1b[H');
  assert.equal(screens.length, 4);
  for (const screen of screens)
    assert.match(screen, /Buma CLI[\s\S]*Kedai[\s\S]*Edit project with AI/);
  assert.equal(linked.match(/Allow this session/g)?.length, 1);
  assert.deepEqual(JSON.parse(await readFile(join(home, 'session.json'), 'utf8')), data);
  await session(home, ['']);
  assert.equal(calls, 1);
  const noModel = await session(home, ['yes', '/exit']);
  assert.match(noModel, /Connect AI in Studio/);
  assert.doesNotMatch(noModel, /\/link/);
  assert.match(await session(home, ['y', '/exit']), /1 +Sign in to Studio/);
  assert.equal(calls, 3);
});

test('short help keeps technical syntax out of the way and supports both languages', async (t) => {
  const { cli } = await sandbox(t);
  for (const args of [['--help'], ['help'], []]) {
    const text = await cli(args);
    assert.match(text, /Pick a number/);
    assert.match(text, /clear/);
    assert.match(text, /buma help all/);
    assert.doesNotMatch(text, /--revision|<command>|<run>|buma approve|buma save/);
  }
  const advanced = await cli(['help', 'all']);
  assert.match(advanced, /buma approve ID/);
  assert.match(advanced, /--revision/);
  const redirected = await cli(['clear']);
  assert.doesNotMatch(redirected, /\x1b/);
  clearScreen({
    isTTY: false,
    write() {
      assert.fail('unexpected terminal codes on a pipe');
    },
  });
});

test('clear on the login screen returns to the same menu, never to the question prompt', async (t) => {
  const { home } = await sandbox(t);
  const text = await session(home, ['ya', '/help', 'clear', '/clear', 'cls', '0'], null);
  const screens = text.split('\x1b[2J\x1b[H');
  assert.equal(screens.length, 4);
  for (const screen of screens) assert.match(screen, /Buma CLI[\s\S]*1 +Log masuk ke Studio/);
  assert.doesNotMatch(text, /--revision|Pilih 1 untuk log masuk/);
});

test('numbered project selection, creating a project and reviewing a proposal need no IDs', async (t) => {
  const { home } = await sandbox(t);
  const projects = [{ name: 'Existing', id: 'old', revision: 1 }];
  const calls = [];
  let run;
  const server = createServer(async (req, res) => {
    const path = req.url.replace('/api/', '');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (req.method !== 'GET') calls.push({ path, body });
    const send = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (path === 'overview')
      return send({
        user: { id: 'me', role: 'student' },
        projects,
        enabled: true,
        personalAI: true,
        configured: true,
        models: ['Demo'],
      });
    if (path === 'projects') {
      const created = { name: body.name, id: 'new-project-id', revision: 1 };
      projects.push(created);
      return send(created, 201);
    }
    const project = projects[1];
    const route = 'projects/new-project-id';
    if (path === route)
      return send({
        project: { ...project, modes: ['learning', 'developer'], files: { 'app.js': '// old\n' } },
        runs: run ? [run] : [],
      });
    if (path === route + '/runs') {
      run = {
        id: 'run-for-approval',
        state: 'queued',
        revision: 1,
        changes: { 'app.js': '// new\n' },
      };
      return send(run, 201);
    }
    if (path === route + '/runs/run-for-approval/execute') {
      run.state = 'approval';
      run.message = 'Updated title';
      return send({ ok: true });
    }
    if (path === route + '/runs/run-for-approval/approve') {
      run.state = 'completed';
      return send({ ok: true });
    }
    send({ error: 'unexpected ' + path }, 400);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const file = join(home, 'session.json');
  await writeFile(
    file,
    JSON.stringify({ origin, session: 'a'.repeat(64), owner: 'me', project: null }),
    { mode: 0o600 },
  );
  const text = await session(home, [
    'y',
    '1',
    '1', // pick Existing
    '4',
    'My Shop',
    '2', // create from the shop template
    '1',
    'Change the title',
    'clear', // leave the pending proposal untouched
    '5',
    '0', // view it again, then back out
    '/clear',
    '0',
  ]);
  assert.deepEqual(
    calls.map((c) => c.path),
    [
      'projects',
      'projects/new-project-id/runs',
      'projects/new-project-id/runs/run-for-approval/execute',
    ],
  );
  assert.deepEqual(calls[0].body, { name: 'My Shop', template: 'shop' });
  assert.equal(calls[1].body.prompt, 'Change the title');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).project, 'new-project-id');
  assert.equal(run.state, 'approval');
  assert.match(text, /Existing[\s\S]*My Shop[\s\S]*Updated title/);
  assert.match(text, /\+ \/\/ new/);
  assert.doesNotMatch(text, /new-project-id|run-for-approval/);
  for (const page of text.split('\x1b[2J\x1b[H').slice(1))
    assert.match(page, /Buma CLI[\s\S]*My Shop/);
  const saved = await session(home, ['yes', '5', '1', '0']);
  assert.match(saved, /Changes saved/);
  assert.equal(calls.at(-1).path, 'projects/new-project-id/runs/run-for-approval/approve');
  assert.equal(run.state, 'completed');
});
