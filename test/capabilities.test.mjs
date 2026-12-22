import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createCapabilities } from '../src/dev/capabilities.mjs';

async function fixture(t, { servers = {}, env = {}, allow = true, setup, ...options } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'Mini Buma '));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const save = (path, data) => writeFile(join(home, path), JSON.stringify(data));
  await save('mcp.json', { mcpServers: servers });
  await setup?.(home, save);
  const asked = [];
  const caps = await createCapabilities({
    cwd: home,
    env: { BUMA_HOME: home, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
    confirm: async (message) => {
      asked.push(message);
      return typeof allow === 'function' ? allow(message) : allow;
    },
    ...options,
  });
  t.after(() => caps.close());
  return { caps, asked };
}

test('Mini Sub Buma runs in parallel, preserves task order and keeps partial results', async (t) => {
  let peak = 0,
    busy = 0;
  const { caps, asked } = await fixture(t, {
    delegate: async (task) => {
      peak = Math.max(peak, ++busy);
      await new Promise((resolve) => setImmediate(resolve));
      busy--;
      if (task === 'broken') throw new Error('internal details');
      return task + ' done';
    },
  });
  const out = await caps.run('mini_sub_buma', { tasks: ['ui', 'broken', 'api'] });
  assert.equal(peak, 3);
  assert.equal(asked.length, 1);
  assert.match(out, /Mini Sub Buma 1\nui done[\s\S]*2\nFailed[\s\S]*3\napi done/);
  assert.doesNotMatch(out, /internal details/);
  await assert.rejects(caps.run('mini_sub_buma', { tasks: Array(5).fill('x') }), /1–4/);
  await caps.close();
  await assert.rejects(caps.run('mcp_list'), /closed/);
});

test('denied actions never launch, hand off to AI, or issue a network request', async (t) => {
  let count = 0;
  const { caps, asked } = await fixture(t, {
    allow: false,
    env: { TAVILY_API_KEY: 'private-key' },
    servers: { example: { url: 'https://example.org/mcp' } },
    request: () => count++,
    delegate: () => count++,
  });
  await assert.rejects(caps.run('mini_sub_buma', { tasks: ['a'] }), /declined/);
  await assert.rejects(caps.run('web_search', { query: 'source code' }), /declined/);
  await assert.rejects(caps.run('mcp_list', { server: 'example' }), /declined/);
  await assert.rejects(caps.run('web_search', { query: 'private-key' }), /credentials/);
  assert.equal(asked.length, 3);
  assert.equal(count, 0);
});

test('MCP stdio negotiates, paginates, strips environment and invokes only discovered tools', async (t) => {
  const source = [
    "const rl = require('node:readline').createInterface({input:process.stdin});",
    'let ready = false;',
    "rl.on('line', line=>{",
    'const {method,params,id}=JSON.parse(line);',
    "if (method==='notifications/initialized') {ready=true;return;}",
    "const result = method==='initialize' ? {protocolVersion:params.protocolVersion,capabilities:{tools:{}}} :",
    "!ready ? {} : method==='tools/list' ? (params.cursor ? {tools:[{name:'echo',inputSchema:{type:'object'}}]} : {tools:[],nextCursor:'p2'}) :",
    "{content:[{type:'text',text:params.arguments.text+' '+process.env.DEMO+' '+(process.env.OPENAI_API_KEY||'clean')} ]};",
    "console.log(JSON.stringify({jsonrpc:'2.0', id, result}));",
    '});',
  ].join('\n');
  const { caps, asked } = await fixture(t, {
    servers: { local: { command: process.execPath, args: ['-e', source], env: ['DEMO'] } },
    env: { DEMO: 'allowed', OPENAI_API_KEY: 'private-value' },
  });
  assert.match(await caps.run('mcp_list'), /local/);
  assert.equal(asked.length, 0);
  assert.match(await caps.run('mcp_list', { server: 'local' }), /echo/);
  const args = { server: 'local', tool: 'echo', arguments: { text: 'ok' } };
  assert.equal(await caps.run('mcp_call', args), 'ok allowed clean');
  assert.equal(asked.length, 2);
  assert.match(asked[1], /local\/echo.*ok/);
  await assert.rejects(caps.run('mcp_call', { ...args, tool: 'unknown' }), /List tools/);
});

test('MCP HTTP handles SSE, session headers, tool approval and session close', async (t) => {
  const events = [];
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const p of req) parts.push(p);
    const { method, id } = parts.length
      ? JSON.parse(Buffer.concat(parts).toString())
      : { method: req.method };
    events.push([
      method,
      req.headers['mcp-session-id'],
      req.headers['mcp-protocol-version'],
      req.headers.authorization,
    ]);
    const reply = (result) => JSON.stringify({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'session-42' });
      res.end(reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} } }));
    } else if (method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': keepalive\r\n\r\ndata: ' + reply({ tools: [{ name: 'hello' }] }) + '\r\n\r\n');
    } else if (method === 'tools/call') {
      res.end(reply({ structuredContent: { greeting: 'hey' } }));
    } else {
      res.writeHead(202);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { caps, asked } = await fixture(t, {
    servers: {
      remote: { url: 'http://127.0.0.1:' + server.address().port + '/mcp', bearerEnv: 'MCP_TOKEN' },
    },
    env: { MCP_TOKEN: 'secret-value' },
  });
  assert.match(await caps.run('mcp_list', { server: 'remote' }), /hello/);
  assert.match(
    await caps.run('mcp_call', { server: 'remote', tool: 'hello', arguments: {} }),
    /hey/,
  );
  await caps.close();
  assert.deepEqual(
    events.map((e) => e[0]),
    ['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'DELETE'],
  );
  for (const entry of events.slice(1))
    assert.deepEqual(entry.slice(1), ['session-42', '2025-06-18', 'Bearer secret-value']);
  assert.doesNotMatch(asked.join(' '), /secret-value/);
});

test('MCP blocks cleartext remote hosts and unresponsive child processes time out', async (t) => {
  const { caps } = await fixture(t, {
    timeout: 200,
    servers: {
      remote: { url: 'http://example.org/' },
      slow: { command: process.execPath, args: ['-e', 'setInterval(()=>{},2000)'] },
    },
  });
  await assert.rejects(caps.run('mcp_list', { server: 'remote' }), /HTTPS/);
  await assert.rejects(caps.run('mcp_list', { server: 'slow' }), /timed out/);
});

test('web search supports Brave, Tavily and SearXNG without forwarding keys between them', async (t) => {
  for (const provider of ['brave', 'tavily', 'searxng']) {
    let seen;
    const { caps, asked } = await fixture(t, {
      env: {
        BUMA_SEARCH_PROVIDER: provider,
        BRAVE_SEARCH_API_KEY: 'brave-key',
        TAVILY_API_KEY: 'tavily-key',
        SEARXNG_URL: 'http://localhost:8888',
      },
      request: async (url, opts) => {
        seen = { url, opts };
        const data = {
          results: [
            { url: 'javascript:bad', title: 'invalid' },
            {
              url: 'https://example.org/docs',
              title: 'Valid',
              description: 'example',
              content: 'example',
            },
            { url: 'https://example.org/docs', title: 'duplicate' },
          ],
        };
        return Response.json(provider === 'brave' ? { web: data } : data);
      },
    });
    const out = await caps.run('web_search', { query: 'C++ docs' });
    assert.match(out, /Valid\nhttps:\/\/example.org\/docs\nexample/);
    assert.doesNotMatch(out, /invalid|duplicate/);
    assert.equal(seen.opts.redirect, 'error');
    assert.equal(
      seen.opts.headers.Authorization,
      provider === 'tavily' ? 'Bearer tavily-key' : undefined,
    );
    assert.equal(
      seen.opts.headers['X-Subscription-Token'],
      provider === 'brave' ? 'brave-key' : undefined,
    );
    assert.equal(
      provider === 'tavily' ? JSON.parse(seen.opts.body).query : seen.url.searchParams.get('q'),
      'C++ docs',
    );
    assert.doesNotMatch(asked[0], /-key/);
  }
});

test('plugin skills are opt-in, and a failed beforeTool hook stops the action', async (t) => {
  const { caps } = await fixture(t, {
    setup: async (home, save) => {
      const dir = join(home, 'plugins', 'qa', 'skills', 'review');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'SKILL.md'), 'Run targeted tests.');
      await save('hooks.json', {
        beforeTool: [
          { tool: 'web_search', command: process.execPath, args: ['-e', 'process.exit(5)'] },
        ],
      });
    },
  });
  assert.match(caps.instructions, /qa.review/);
  assert.equal(await caps.run('read_skill', { name: 'qa.review' }), 'Run targeted tests.');
  await assert.rejects(caps.run('web_search', { query: 'test' }), /hook blocked/);
});

test('development servers have a per-session ID, log, and stop permission', async (t) => {
  const { caps, asked } = await fixture(t, { env: { BUMA_API_KEY: 'sensitive-value' } });
  const args = ['-e', "console.log(process.env.BUMA_API_KEY || 'ready'); setInterval(()=>{},5000)"];
  assert.match(
    await caps.run('start_server', { command: process.execPath, args }),
    /Started server 1/,
  );
  async function until(match) {
    for (let n = 0; n < 100; n++) {
      const text = await caps.run('server_status', { id: 1 });
      assert.doesNotMatch(text, /sensitive-value/);
      if (match.test(text)) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail('Missing server state ' + match);
  }
  await until(/ready/);
  await assert.rejects(caps.run('stop_server', { id: 99 }), /Unknown server/);
  await caps.run('stop_server', { id: 1 });
  await until(/exited/);
  assert.equal(asked.length, 2);
});
