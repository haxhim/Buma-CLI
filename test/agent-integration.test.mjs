import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runAgent } from '../src/dev/agent.mjs';
import { createCapabilities } from '../src/dev/capabilities.mjs';
import { workspace } from '../src/dev/workspace.mjs';
import { redactor } from '../src/dev/safety.mjs';
import { provider } from '../src/dev/providers.mjs';

function call(id, name, params) {
  return {
    role: 'assistant',
    content: '',
    tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(params) } }],
  };
}

async function run(t, complete) {
  const folder = await mkdtemp(join(tmpdir(), 'Buma dev '));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 4 }));
  await writeFile(join(folder, 'BUMA.md'), 'Use node:test.');
  await writeFile(join(folder, 'app.mjs'), 'export const price = 11;\n');
  await writeFile(
    join(folder, 'shop.test.mjs'),
    "import {price} from './app.mjs'; import assert from 'node:assert/strict'; assert.equal(price,12);",
  );
  const server = createServer(async (req, res) => {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const json = JSON.parse(Buffer.concat(body).toString());
    try {
      assert.equal(req.url, '/v1/chat/completions');
      assert.equal(json.model, 'fake-model');
      const message = await complete(json);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message }] }));
    } catch (e) {
      res.writeHead(500);
      res.end();
      throw e;
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const env = {
    BUMA_HOME: join(folder, '.buma'),
    BUMA_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/v1',
  };
  const client = provider({ name: 'custom', model: 'fake-model' }, env);
  const redact = redactor(env);
  const approvals = [];
  const confirm = async (text) => {
    approvals.push(text);
    return true;
  };
  const files = await workspace({ cwd: folder, confirm, redact });
  const caps = await createCapabilities({
    env,
    confirm,
    cwd: folder,
    delegate: (task) =>
      runAgent({ prompt: task, files, child: true, readOnly: true, client, redact }),
  });
  t.after(() => caps.close());
  const answer = await runAgent({
    client,
    files,
    caps,
    redact,
    confirm,
    prompt: 'Check the shop.',
  });
  return { answer, approvals, source: await readFile(join(folder, 'app.mjs'), 'utf8') };
}

test('OpenAI-compatible provider delegates real independent Mini Sub Buma conversations', async (t) => {
  const checks = [];
  const result = await run(t, async ({ messages, tools }) => {
    const names = tools.map((s) => s.function.name);
    const latest = messages.at(-1);
    if (names.includes('mini_sub_buma')) {
      if (latest.role === 'user')
        return call('a', 'mini_sub_buma', { tasks: ['find price', 'find test'] });
      assert.match(
        latest.content,
        /Mini Sub Buma 1\nprice is 11[\s\S]*Mini Sub Buma 2\nfile is shop.test.mjs/,
      );
      return { role: 'assistant', content: 'Two reports received.' };
    }
    assert.deepEqual(names.sort(), ['list_files', 'read_file', 'search_files']);
    assert.match(messages[0].content, /Mini Sub Buma/);
    assert.equal(messages.filter((m) => m.role === 'user').length, 1);
    const question = messages[1].content;
    if (latest.role === 'user') {
      checks.push(question);
      return question === 'find price'
        ? call('p', 'read_file', { path: 'app.mjs' })
        : call('q', 'list_files', {});
    }
    if (question === 'find price') {
      assert.match(latest.content, /price = 11/);
      return { role: 'assistant', content: 'price is 11' };
    }
    assert.match(latest.content, /shop.test.mjs/);
    return { role: 'assistant', content: 'file is shop.test.mjs' };
  });
  assert.equal(result.answer, 'Two reports received.');
  assert.deepEqual(checks.sort(), ['find price', 'find test']);
  assert.equal(result.approvals.length, 1);
});

test('agent runs a failing test, applies a reviewed edit, and verifies the test again', async (t) => {
  let turn = 0;
  const result = await run(t, async ({ messages }) => {
    const latest = messages.at(-1);
    assert.match(messages[0].content, /Use node:test/);
    const command = 'node --test shop.test.mjs';
    switch (++turn) {
      case 1:
        return call('check', 'run_command', { command });
      case 2:
        assert.match(latest.content, /Exit 1/);
        return call('read', 'read_file', { path: 'app.mjs' });
      case 3:
        assert.match(latest.content, /price = 11/);
        return call('fix', 'edit_file', {
          path: 'app.mjs',
          old_text: 'price = 11',
          new_text: 'price = 12',
        });
      case 4:
        assert.match(latest.content, /Saved/);
        return call('verify', 'run_command', { command });
      case 5:
        assert.match(latest.content, /Exit 0/);
        return { role: 'assistant', content: 'Tests pass.' };
      default:
        assert.fail('Unexpected request');
    }
  });
  assert.equal(result.answer, 'Tests pass.');
  assert.equal(result.source, 'export const price = 12;\n');
  assert.equal(result.approvals.length, 3);
  assert.match(result.approvals[1], /price = 11[\s\S]*price = 12/);
});

test('undo needs approval, restores previous contents and leaves concurrent edits alone', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'Buma undo '));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 4 }));
  let allowed = true;
  const files = await workspace({ cwd: folder, confirm: async () => allowed });
  const path = 'hello.txt';
  const target = join(folder, path);
  const save = (content) => files.run('write_file', { path, content });
  await save('first');
  await save('second');
  allowed = false;
  assert.match(await files.undo(), /Denied/);
  assert.equal(await readFile(target, 'utf8'), 'second');
  allowed = true;
  await files.undo();
  assert.equal(await readFile(target, 'utf8'), 'first');
  await files.undo();
  await assert.rejects(readFile(target), { code: 'ENOENT' });
  await save('new file');
  await writeFile(target, 'someone else');
  await assert.rejects(files.undo(), /File changed/);
  assert.equal(await readFile(target, 'utf8'), 'someone else');
});

test('Buma gateway sees text tool histories with strict fields and rejects unsupported images locally', async (t) => {
  const client = provider({ name: 'buma', model: 'bm-balanced' }, { BUMA_API_KEY: 'fixture' });
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    count++;
    assert.equal(url, 'https://platform.buma-ai.com/v1/chat/completions');
    const payload = JSON.parse(opts.body);
    assert.equal(payload.max_tokens, 4096);
    assert.ok(!JSON.stringify(payload).includes('reasoning_content'));
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  });
  const request = {
    system: 'test',
    messages: [
      { role: 'user', content: 'question' },
      { ...call('a', 'list_files', {}), reasoning_content: 'internal' },
      { role: 'tool', tool_call_id: 'a', content: 'file' },
    ],
    tools: [],
  };
  assert.equal((await client.complete(request)).content, 'ok');
  await assert.rejects(
    client.complete({
      ...request,
      messages: [{ role: 'user', content: 'test', image: { type: 'image/png', data: 'test' } }],
    }),
    /image-capable/,
  );
  assert.equal(count, 1);
});
