import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile, readFile, readdir, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { sandbox } from '../support/cli.mjs';

const bin = fileURLToPath(new URL('../bin/buma.mjs', import.meta.url));
const tty =
  'data:text/javascript,process.stdin.isTTY=process.stdout.isTTY=process.stderr.isTTY=true';

async function interactive(home, answers, args = [], env = {}) {
  const proc = spawn(process.execPath, ['--import', tty, bin, ...args, '--ascii', '--lang', 'en'], {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TERM: 'xterm-256color',
      NO_COLOR: '1',
      BUMA_HOME: join(home, 'profile'),
      ...env,
    },
    timeout: 10000,
  });
  const done = once(proc, 'close');
  let text = '',
    stderr = '',
    pending = '',
    index = 0;
  proc.stdout.setEncoding('utf8').on('data', (chunk) => {
    text += chunk;
  });
  proc.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
    pending += chunk;
    if (
      /Mode \/ Mod  |\[y\/N\] |\[ouo\]\/  |Number or Enter to cancel  /.test(
        stripVTControlCharacters(pending),
      )
    ) {
      pending = '';
      proc.stdin.write((answers[index++] ?? '/exit') + '\r');
    }
  });
  const [code] = await done;
  assert.equal(code, 0, text + stderr);
  assert.equal(index, answers.length, text + stderr);
  return text + stripVTControlCharacters(stderr);
}

test('choosing Studio prompts for consent before signing in and dev never needs Studio', async (t) => {
  const { home } = await sandbox(t);
  const studio = await interactive(home, ['1', 'yes', '0']);
  assert.match(studio, /Studio Mode[\s\S]*Developer Mode[\s\S]*Sign in to Studio/);
  await writeFile(join(home, 'BUMA.md'), 'Use ESM.');
  const dev = await interactive(home, [
    '2',
    'y',
    '/memory',
    '/tools',
    '/provider',
    '2',
    '/model test',
    '/clear',
    '/exit',
  ]);
  assert.match(dev, /Use ESM\./);
  assert.match(dev, /run_command[\s\S]*mini_sub_buma[\s\S]*web_search[\s\S]*mcp_list/);
  assert.match(dev, /openai \/ test/);
  assert.match(dev, /\x1b\[2J\x1b\[H/);
  assert.doesNotMatch(dev, /Sign in to Studio|saved session|\/projects/);
});

test('session consent never approves a shell command and read-only mode cannot run one', async (t) => {
  const { home } = await sandbox(t);
  const declined = await interactive(home, ['y', '/run echo denied > proof', 'n', '0'], ['dev']);
  assert.match(declined, /Denied/);
  assert.deepEqual(await readdir(home), []);
  const readOnly = await interactive(
    home,
    ['y', '/tools', '/run echo denied > proof', '0'],
    ['dev', '--read-only'],
  );
  assert.doesNotMatch(readOnly, /run_command|write_file|start_server|mcp_call/);
  assert.deepEqual(await readdir(home), []);
  const approved = await interactive(
    home,
    ['yes', '/run echo allowed > proof', 'ya', '0'],
    ['dev'],
  );
  assert.match(approved, /Exit 0/);
  assert.equal((await readFile(join(home, 'proof'), 'utf8')).trim(), 'allowed');
});

test('non-interactive developer entry points never assume consent', async (t) => {
  const { home, cli } = await sandbox(t);
  assert.match(await cli(['dev'], 'y\n/run echo testing\n'), /--read-only/);
  assert.match(await cli(['dev', '--help']), /--provider[\s\S]*\/mini/);
  assert.deepEqual(await readdir(home), []);
});

test('non-interactive prompts send read-only tools and ignore unauthorized calls from a provider', async (t) => {
  const { home } = await sandbox(t);
  const stub = encodeURIComponent(`
    globalThis.fetch=async(url,opts)=>{
      const body=JSON.parse(opts.body);
      const latest=body.messages.at(-1);
      if(body.model!=='fixture'||!url.endsWith('/chat/completions')||body.tools.length!==3)
        throw new Error('Invalid read-only request');
      const message=latest.role==='user'?{role:'assistant',tool_calls:[
        {id:'a',function:{name:'write_file',arguments:'{"path":"unauthorized","content":"bad"}'}},
        {id:'b',function:{name:'run_command',arguments:'{"command":"echo unsafe > proof"}'}},
      ]}:{content:body.messages.slice(-2).every(m=>m.content.includes('Unavailable tool'))?'blocked':'unsafe'};
      return Response.json({choices:[{message}]});
    };`);
  const child = spawn(
    process.execPath,
    ['--import', 'data:text/javascript,' + stub, bin, 'dev', '--provider', 'custom', 'review this'],
    {
      cwd: home,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        BUMA_HOME: join(home, 'profile'),
        BUMA_MODEL: 'fixture',
        BUMA_BASE_URL: 'http://127.0.0.1:1/v1',
      },
      timeout: 6000,
    },
  );
  const done = once(child, 'close');
  let text = '';
  child.stdout.on('data', (data) => (text += data));
  child.stderr.on('data', (data) => (text += data));
  child.stdin.end('y\ny\n');
  const [code] = await done;
  assert.equal(code, 0, text);
  assert.equal(text.trim(), 'blocked');
  assert.deepEqual(await readdir(home), []);
});

test('interactive /mini, /search and /mcp reach configured tools and separate read-only work', async (t) => {
  const { home } = await sandbox(t);
  const { createServer } = await import('node:http');
  const routes = [];
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const data = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {};
    const url = new URL(req.url, 'http://localhost');
    routes.push(url.pathname);
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/search') {
      assert.equal(url.searchParams.get('q'), 'Node test');
      res.end(
        JSON.stringify({ results: [{ title: 'Test runner', url: 'https://example.org/test' }] }),
      );
    } else if (url.pathname === '/mcp') {
      if (!data.id) {
        res.writeHead(202);
        res.end();
        return;
      }
      const result =
        data.method === 'initialize'
          ? { capabilities: { tools: {} }, protocolVersion: data.params.protocolVersion }
          : { tools: [{ name: 'docs_lookup', inputSchema: { type: 'object' } }] };
      res.end(JSON.stringify({ jsonrpc: '2.0', id: data.id, result }));
    } else {
      const tools = data.tools.map((v) => v.function.name);
      assert.deepEqual(tools.sort(), ['list_files', 'read_file', 'search_files']);
      res.end(
        JSON.stringify({
          choices: [{ message: { content: 'Report for ' + data.messages.at(-1).content } }],
        }),
      );
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  await mkdir(join(home, 'profile'));
  await writeFile(
    join(home, 'profile', 'mcp.json'),
    JSON.stringify({ mcpServers: { docs: { url: base + '/mcp' } } }),
  );
  const result = await interactive(
    home,
    [
      'y',
      '/mini api | checkout',
      'y',
      '/mcp docs',
      'y',
      '/search Node test',
      'y',
      '/plan demo',
      '/exit',
    ],
    ['dev', '--no-save'],
    {
      BUMA_PROVIDER: 'custom',
      BUMA_BASE_URL: base + '/v1',
      BUMA_MODEL: 'fixture',
      SEARXNG_URL: base,
    },
  );
  assert.match(result, /Report for api[\s\S]*Report for checkout/);
  assert.match(result, /docs_lookup/);
  assert.match(result, /https:\/\/example.org\/test/);
  assert.match(result, /Report for Inspect the project/);
  assert.equal(routes.length, 7);
});
