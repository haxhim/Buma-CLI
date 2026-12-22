import { spawn } from 'node:child_process';
import { endpoint, readBody } from './search.mjs';
import { clean, label } from '../terminal.mjs';
import pkg from '../../package.json' with { type: 'json' };

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const maxBytes = 1024 * 1024;
const record = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const denied = () => new Error('MCP permission declined.');
const validName = (s) => typeof s === 'string' && /^[\w.-]{1,128}$/.test(s);
const envName = (s) => typeof s === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s);
const invalid = () => new Error('Invalid MCP configuration. Check mcp.json.');
const preview = (o) => {
  const text = JSON.stringify(o);
  if (text.length > 8192 || text !== clean(text))
    throw new Error('Invalid or oversized MCP input.');
  return text;
};

function response(msg, id) {
  if (msg?.jsonrpc !== '2.0' || msg.id !== id || !record(msg.result) || msg.error)
    throw new Error(
      'MCP request failed' +
        (Number.isInteger(msg?.error?.code) ? ' (' + msg.error.code + ')' : '') +
        '.',
    );
  return msg.result;
}

function stdio(config, { env, cwd, timeout }) {
  const pass = [
    'PATH',
    'HOME',
    'USERPROFILE',
    'TMP',
    'TEMP',
    'TMPDIR',
    'SystemRoot',
    'SYSTEMROOT',
    'COMSPEC',
    'PATHEXT',
    'LOCALAPPDATA',
    'APPDATA',
    'WINDIR',
    'LANG',
    ...(config.env || []),
  ];
  const child = spawn(config.command, config.args || [], {
    shell: false,
    windowsHide: true,
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: Object.fromEntries(pass.filter((k) => env[k] != null).map((k) => [k, env[k]])),
  });
  let buffer = '',
    current,
    stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    current?.reject(new Error('MCP process ended, timed out or returned invalid data.'));
    child.stdin.destroy();
    child.stdout.destroy();
    if (child.pid && child.exitCode === null) {
      child.kill();
      setTimeout(() => {
        if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
      }, 600).unref();
    }
  };
  child.once('error', stop);
  child.once('exit', stop);
  child.stdin.on('error', stop);
  child.stdout.on('error', stop);
  const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > maxBytes) return stop();
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return stop();
      }
      if (msg?.jsonrpc !== '2.0') return stop();
      if (msg.method) {
        if (msg.id !== undefined)
          send({
            jsonrpc: '2.0',
            id: msg.id,
            ...(msg.method === 'ping'
              ? { result: {} }
              : { error: { code: -32601, message: 'Unsupported' } }),
          });
      } else if (current && current.id === msg.id) current.resolve(msg);
    }
  });
  return {
    async send(message) {
      if (stopped) throw new Error('MCP process is offline.');
      if (message.id === undefined) {
        send(message);
        return;
      }
      const timer = setTimeout(stop, timeout);
      try {
        return await new Promise((resolve, reject) => {
          current = { id: message.id, resolve, reject };
          send(message);
        });
      } finally {
        clearTimeout(timer);
        current = null;
      }
    },
    close: stop,
  };
}

// Streamable HTTP can return an event stream that stays open after our reply.
// Return immediately on the matching JSON-RPC id and cancel the response reader.
async function eventResult(body, id) {
  let data = '',
    size = 0;
  const decoder = new TextDecoder();
  for await (const chunk of body) {
    if ((size += chunk.length) > maxBytes) break;
    data += decoder.decode(chunk, { stream: true });
    const entries = data.split(/\r?\n\r?\n/);
    data = entries.pop();
    for (const entry of entries) {
      const payload = entry
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5))
        .join('\n');
      if (!payload.trim()) continue;
      const msg = JSON.parse(payload);
      if (msg?.id === id && !msg.method) return msg;
    }
  }
  throw new Error('Missing MCP reply.');
}

function http(config, { env, request, timeout }) {
  const url = endpoint(config.url);
  const headers = {
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
  };
  if (config.bearerEnv) {
    if (!env[config.bearerEnv]) throw new Error('Missing MCP token in ' + config.bearerEnv);
    headers.authorization = 'Bearer ' + env[config.bearerEnv];
  }
  return {
    async send(message) {
      try {
        const res = await request(url, {
          method: 'POST',
          headers: { ...headers },
          redirect: 'error',
          signal: AbortSignal.timeout(timeout),
          body: JSON.stringify(message),
        });
        if (res.status === 404) delete headers['mcp-session-id'];
        if (!res.ok || message.id === undefined) {
          await res.body?.cancel();
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return;
        }
        const msg = res.headers.get('content-type')?.includes('text/event-stream')
          ? await eventResult(res.body, message.id)
          : JSON.parse(await readBody(res));
        if (message.method === 'initialize') {
          const session = res.headers.get('mcp-session-id');
          if (session && /^[!-~]{1,1024}$/.test(session)) headers['mcp-session-id'] = session;
          if (versions.includes(msg?.result?.protocolVersion))
            headers['mcp-protocol-version'] = msg.result.protocolVersion;
        }
        return msg;
      } catch (e) {
        throw new Error(
          'MCP HTTP request failed' +
            (/^HTTP \d+$/.test(e.message) ? ' (' + e.message + ')' : '') +
            '.',
        );
      }
    },
    async close() {
      if (!headers['mcp-session-id']) return;
      try {
        const res = await request(url, {
          method: 'DELETE',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(2500),
        });
        await res.body?.cancel();
      } catch {
        /* best effort on shutdown */
      }
    },
  };
}

function describe(config) {
  if (!record(config) || !!config.command === !!config.url) throw invalid();
  if (config.url) {
    if (typeof config.url !== 'string' || (config.bearerEnv && !envName(config.bearerEnv)))
      throw invalid();
    const url = endpoint(config.url);
    if (url.search) throw invalid();
    return url.href + (config.bearerEnv ? ' [' + config.bearerEnv + ']' : '');
  }
  const { command, args = [], env = [] } = config;
  if (
    typeof command !== 'string' ||
    !command.trim() ||
    !Array.isArray(args) ||
    !args.every((s) => typeof s === 'string') ||
    !Array.isArray(env) ||
    !env.every(envName)
  )
    throw invalid();
  return preview([command, ...args]) + (env.length ? ' env ' + env.join(', ') : '');
}

async function connect(name, config, ctx) {
  const info = describe(config);
  if (
    !(await ctx.confirm(
      (ctx.lang === 'ms' ? 'Sambung ke MCP ' : 'Connect to MCP ') + name + ' — ' + info,
    ))
  )
    throw denied();
  const transport = config.url ? http(config, ctx) : stdio(config, ctx);
  let id = 0;
  const rpc = async (method, params) => {
    const message = { jsonrpc: '2.0', id: ++id, method, params };
    return response(await transport.send(message), message.id);
  };
  try {
    const init = await rpc('initialize', {
      protocolVersion: versions[0],
      capabilities: {},
      clientInfo: { name: pkg.name, version: pkg.version },
    });
    if (!versions.includes(init.protocolVersion) || !record(init.capabilities?.tools))
      throw new Error('MCP server does not support a compatible tools protocol.');
    await transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return { rpc, close: transport.close };
  } catch (e) {
    await transport.close();
    throw e;
  }
}

export function mcpClient(servers, ctx) {
  if (!record(servers) || !Object.keys(servers).every(validName)) throw invalid();
  const sessions = new Map();
  async function run({ server, tool, arguments: args = {} }, call) {
    if (!server && !call) {
      const names = Object.keys(servers);
      if (!names.length)
        return 'No MCP servers configured. Add mcpServers to ~/.buma/mcp.json or $BUMA_HOME/mcp.json.';
      return (
        'MCP servers: ' +
        names.join(', ') +
        '. Use mcp_list with a server name to inspect its tools.'
      );
    }
    if (!validName(server) || !Object.hasOwn(servers, server))
      throw new Error('Unknown MCP server.');
    if (call && (!validName(tool) || !record(args)))
      throw new Error('Invalid MCP tool or arguments.');
    if (call) preview(args);
    let session = sessions.get(server);
    if (!session) {
      session = await connect(server, servers[server], ctx);
      sessions.set(server, session);
    }
    try {
      if (!call) {
        const tools = [];
        let cursor;
        for (let page = 0; page < 10; page++) {
          const res = await session.rpc('tools/list', cursor ? { cursor } : {});
          if (!Array.isArray(res.tools)) throw new Error('Invalid tool list.');
          for (const item of res.tools) {
            if (validName(item?.name))
              tools.push({
                name: item.name,
                description: label(item.description).slice(0, 600),
                inputSchema: item.inputSchema,
              });
          }
          cursor = res.nextCursor;
          if (!cursor || tools.length > 200) break;
        }
        session.names = new Set(tools.map((t) => t.name));
        return clean(JSON.stringify(tools)).slice(0, 28000);
      }
      if (!session.names?.has(tool))
        throw new Error('List tools with mcp_list for this server before calling a tool.');
      if (
        !(await ctx.confirm(
          (ctx.lang === 'ms' ? 'Jalankan MCP ' : 'Run MCP ') +
            server +
            '/' +
            tool +
            ' ' +
            preview(args),
        ))
      )
        throw denied();
      const res = await session.rpc('tools/call', { name: tool, arguments: args });
      const text = res.content
        ?.filter((x) => x.type === 'text')
        .map((x) => x.text)
        .join('\n');
      const structured = res.structuredContent ? JSON.stringify(res.structuredContent) : '';
      return clean(
        (res.isError ? 'MCP tool error\n' : '') + (text || structured || '[No text returned]'),
      ).slice(0, 24000);
    } catch (e) {
      sessions.delete(server);
      await session.close();
      throw e;
    }
  }
  let chain = Promise.resolve();
  return {
    run(args, call) {
      const job = chain.then(() => run(args, call));
      chain = job.catch(() => {});
      return job;
    },
    async close() {
      await chain;
      await Promise.all([...sessions.values()].map((s) => s.close()));
      sessions.clear();
    },
  };
}
