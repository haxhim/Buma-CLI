import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { link, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { workspace } from '../src/dev/workspace.mjs';
import { runAgent } from '../src/dev/agent.mjs';
import { sessions } from '../src/dev/sessions.mjs';
import { runCommand } from '../src/dev/command.mjs';
import { redactor } from '../src/dev/safety.mjs';
import { provider, providers, settings } from '../src/dev/providers.mjs';
import { sandbox } from '../support/cli.mjs';

const redact = redactor({ EXAMPLE_API_KEY: 'fixture-value' });
async function setup(t, confirm = async () => false) {
  const { home } = await sandbox(t);
  const cwd = join(home, 'project');
  await mkdir(cwd);
  return { home, cwd, files: await workspace({ cwd, confirm, redact }) };
}

test('workspace rejects traversal, credentials, hard links and symlinked ancestors', async (t) => {
  const { home, cwd, files } = await setup(t, async () => true);
  await writeFile(join(home, 'outside'), 'private');
  await writeFile(join(cwd, '.env.local'), 'SOME_VALUE=private');
  await link(join(home, 'outside'), join(cwd, 'linked'));
  await symlink(home, join(cwd, 'elsewhere'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const path of [
    '../outside',
    'linked',
    join(home, 'outside'),
    'elsewhere/outside',
    '.env.local',
    '.git/config',
    'C:\\test',
    'test:ads',
    '../project/.ssh/key',
    'nul.txt',
  ]) {
    await assert.rejects(files.run('read_file', { path }));
    await assert.rejects(files.run('write_file', { path, content: 'replacement' }));
  }
  assert.equal(await readFile(join(home, 'outside'), 'utf8'), 'private');
  const listing = await files.run('list_files', { recursive: true });
  assert.doesNotMatch(listing, /elsewhere|\.env/);
  await writeFile(join(cwd, 'app.txt'), 'use fixture-value to test\nhello');
  assert.doesNotMatch(await files.run('read_file', { path: 'app.txt' }), /fixture-value/);
  assert.match(await files.run('search_files', { query: 'hello' }), /app.txt:2: hello/);
  assert.doesNotMatch(await files.run('search_files', { query: 'private' }), /private/);
});

test('a separate full diff is required per edit and declined writes create no directories', async (t) => {
  const decisions = [false, true, true];
  const reviews = [];
  const { cwd, files } = await setup(t, async (text) => {
    reviews.push(text);
    return decisions.shift();
  });
  const path = 'nested/app.js';
  const change = { path, content: 'const name = "old";\n' };
  assert.match(await files.run('write_file', change), /Denied/);
  assert.deepEqual(await readdir(cwd), []);
  await files.run('write_file', change);
  await files.run('edit_file', { path, old_text: 'old', new_text: '$&new' });
  assert.equal(await readFile(join(cwd, path), 'utf8'), 'const name = "$&new";\n');
  assert.equal(reviews.length, 3);
  assert.match(reviews.at(-1), /old[\s\S]*new/);
  await assert.rejects(
    files.run('edit_file', { path, old_text: 'n', new_text: 'x' }),
    /exactly one/,
  );
  await assert.rejects(files.run('write_file', { path, content: 'fixture-value' }), /Protected/);
  assert.equal(reviews.length, 3);
});

test('a changed file cannot be silently overwritten during approval', async (t) => {
  const { cwd, files } = await setup(t, async () => {
    await writeFile(join(cwd, 'data'), 'newer');
    return true;
  });
  await writeFile(join(cwd, 'data'), 'old');
  await assert.rejects(files.run('write_file', { path: 'data', content: 'new' }), /changed/);
  assert.equal(await readFile(join(cwd, 'data'), 'utf8'), 'newer');
});

test('commands use one exact approval and prevent invisible input or non-interactive execution', async (t) => {
  const { cwd } = await setup(t);
  const seen = [];
  const options = {
    cwd,
    redact,
    confirm: async (text) => {
      seen.push(text);
      return false;
    },
  };
  const command = 'echo hello > file';
  assert.match(await runCommand(command, options), /Denied/);
  assert.ok(seen[0].endsWith('> ' + command));
  for (const line of ['echo a\nls', 'echo \u202eb', 'echo fixture-value', 'echo \x1b[0m']) {
    await assert.rejects(runCommand(line, options));
  }
  await assert.rejects(runCommand(command, { ...options, readOnly: true }));
  assert.equal(seen.length, 1);
  assert.deepEqual(await readdir(cwd), []);
});

test('child agents ignore malicious writes, do not inherit chat and have a hard step cap', async (t) => {
  const { files, cwd } = await setup(t, async () => assert.fail('Unexpected approval'));
  let n = 0;
  const client = {
    async complete({ tools, messages }) {
      assert.deepEqual(
        tools.map((t) => t.function.name),
        ['list_files', 'read_file', 'search_files'],
      );
      assert.doesNotMatch(JSON.stringify(messages), /previous prompt/);
      if (n) assert.match(messages.at(-1).content, /Unavailable tool/);
      return {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: String(n++),
            function: { name: 'write_file', arguments: '{"path":"x","content":"x"}' },
          },
        ],
      };
    },
  };
  await assert.rejects(
    runAgent({
      client,
      files,
      redact,
      child: true,
      prompt: 'test',
      history: [{ role: 'user', content: 'previous prompt' }],
    }),
    /Step limit/,
  );
  assert.equal(n, 6);
  assert.deepEqual(await readdir(cwd), []);
});

test('session resume is private and limited to this workspace and plain text exchanges', async (t) => {
  const { home, cwd } = await setup(t);
  const store = sessions(cwd, redact, home);
  const entry = store.fresh();
  entry.messages = [
    { role: 'user', content: 'fixture-value', image: { data: 'image-bytes' } },
    { role: 'assistant', content: 'answer', tool_calls: ['side effect'] },
  ];
  await store.save(entry);
  const restored = await store.resume();
  assert.equal(restored.id, entry.id);
  assert.doesNotMatch(JSON.stringify(restored), /fixture-value|image-bytes|side effect/);
  assert.match(JSON.stringify(restored), /answer/);
  assert.equal((await store.list()).length, 1);
  await assert.rejects(store.resume('../outside'));
  await assert.rejects(sessions(home, redact, home).resume(entry.id));
  if (process.platform !== 'win32') {
    const [bucket] = await readdir(join(home, 'sessions'));
    assert.equal(
      (await stat(join(home, 'sessions', bucket, entry.id + '.json'))).mode & 0o777,
      0o600,
    );
  }
});

test('custom endpoints require HTTPS or loopback, and keys stay with their provider', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push({ url, opts });
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  });
  for (const name of providers) {
    const config = settings({ provider: name, model: 'test' }, {});
    const env = {
      BUMA_API_KEY: 'buma-key',
      [name.toUpperCase() + '_API_KEY']: name + '-key',
      BUMA_BASE_URL: 'http://127.0.0.1:9090/v1',
    };
    if (name === 'anthropic') continue;
    await provider(config, env).complete({ messages: [], system: 'test', tools: [] });
    const last = requests.at(-1);
    assert.equal(last.opts.headers.authorization, 'Bearer ' + name + '-key');
    assert.equal(last.opts.redirect, 'error');
    assert.ok(last.url.endsWith('/chat/completions'));
  }
  for (const url of [
    'http://remote.test/v1',
    'https://user:pass@remote.test',
    'https://remote.test/?key=123',
  ]) {
    assert.throws(() => provider({ name: 'custom' }, { BUMA_BASE_URL: url }));
  }
  assert.throws(() => provider({ name: 'openai' }, { BUMA_API_KEY: 'wrong' }), /OPENAI_API_KEY/);
});

test('Anthropic Messages maps images, tool use and results without leaking tool values into headers', async (t) => {
  const { cwd, files } = await setup(t);
  await writeFile(join(cwd, 'mock.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  const image = await files.image('mock.png');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(opts.headers['x-api-key'], 'mock');
    calls.push(JSON.parse(opts.body));
    return Response.json({
      content:
        calls.length === 1
          ? [{ type: 'tool_use', id: 'x', name: 'list_files', input: {} }]
          : [{ type: 'text', text: 'done' }],
    });
  });
  const client = provider({ name: 'anthropic', model: 'test' }, { ANTHROPIC_API_KEY: 'mock' });
  assert.equal(
    await runAgent({ client, files, child: true, redact, prompt: 'check', image }),
    'done',
  );
  assert.equal(calls[0].messages[0].content[0].source.media_type, 'image/png');
  assert.equal(calls[1].messages[1].content[0].type, 'tool_use');
  assert.equal(calls[1].messages[2].content[0].tool_use_id, 'x');
  assert.match(calls[1].messages[2].content[0].content, /mock.png/);
});
