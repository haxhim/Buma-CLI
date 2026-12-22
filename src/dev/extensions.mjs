import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { clean } from '../terminal.mjs';

async function optional(path) {
  try {
    return await lstat(path);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

async function file(path, limit = 64000) {
  const stat = await optional(path);
  if (!stat) return;
  if (!stat.isFile() || stat.size > limit || stat.nlink !== 1)
    throw new Error('Invalid Buma config file ' + path);
  return await readFile(path, 'utf8');
}

async function config(path) {
  const text = await file(path);
  if (text == null) return {};
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    /* never echo invalid JSON, which might contain secrets */
  }
  throw new Error('Invalid Buma JSON in ' + path);
}

const safe = /^[\w-]{1,56}$/;
async function directories(path) {
  const stat = await optional(path);
  if (!stat) return [];
  if (!stat.isDirectory()) throw new Error('Expected a directory at ' + path);
  return (await readdir(path, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && safe.test(d.name))
    .map((d) => d.name)
    .sort()
    .slice(0, 64);
}

// Extensions are loaded only from the user's Buma profile. A cloned repository
// cannot silently register an MCP server, a plugin or an executable hook.
export async function extensions({ env, cwd, confirm, lang, log }) {
  const home = env.BUMA_HOME || join(homedir(), '.buma');
  if (!isAbsolute(home)) throw new Error('BUMA_HOME must be absolute.');
  const servers = Object.create(null);
  const skills = new Map();
  const hooks = [];
  async function add(path, prefix) {
    const { mcpServers = {} } = await config(join(path, 'mcp.json'));
    if (typeof mcpServers !== 'object' || !mcpServers || Array.isArray(mcpServers))
      throw new Error('Invalid mcpServers in mcp.json');
    for (const [name, value] of Object.entries(mcpServers)) {
      if (Object.hasOwn(servers, prefix + name)) throw new Error('Duplicate MCP server.');
      servers[prefix + name] = value;
    }
    const root = join(path, 'skills');
    for (const name of await directories(root)) {
      const skill = join(root, name, 'SKILL.md');
      if ((await optional(skill))?.isFile()) skills.set(prefix + name, skill);
    }
    const rules = await config(join(path, 'hooks.json'));
    for (const event of ['beforeTool', 'afterTool']) {
      if (!Array.isArray(rules[event] ?? [])) throw new Error('Invalid hooks.json');
      for (const rule of rules[event] || []) {
        if (
          !rule ||
          typeof rule.command !== 'string' ||
          !isAbsolute(rule.command) ||
          !Array.isArray(rule.args ?? []) ||
          !(rule.args ?? []).every((s) => typeof s === 'string') ||
          (rule.tool && !safe.test(rule.tool))
        )
          throw new Error('Invalid hook. Use an absolute executable path.');
        hooks.push({ ...rule, event });
      }
    }
  }
  await add(home, '');
  const plugins = join(home, 'plugins');
  for (const name of await directories(plugins)) await add(join(plugins, name), name + '.');

  return {
    servers,
    names: [...skills.keys()],
    async read(name) {
      const path = skills.get(name);
      if (!path) throw new Error('Unknown skill.');
      if (
        !(await confirm(
          (lang === 'ms' ? 'Kongsi kemahiran dengan model ' : 'Share skill with model ') + name,
        ))
      )
        throw new Error('Skill declined.');
      const text = await file(path, 24000);
      if (!text) throw new Error('Empty or missing SKILL.md.');
      return clean(text);
    },
    async notify(event, tool, status) {
      for (const rule of hooks.filter((h) => h.event === event && (!h.tool || h.tool === tool))) {
        const cmd = JSON.stringify([rule.command, ...(rule.args || [])]);
        if (cmd !== clean(cmd) || cmd.length > 2048) throw new Error('Invalid hook command.');
        const ok = await confirm(event + ' ' + tool + ' — ' + cmd);
        if (!ok) {
          if (event === 'beforeTool') throw new Error('Hook declined, tool blocked.');
          log('Skipped afterTool hook.');
          continue;
        }
        const success = await new Promise((resolve) => {
          const proc = spawn(rule.command, rule.args || [], {
            cwd,
            shell: false,
            windowsHide: true,
            stdio: 'ignore',
            timeout: 12000,
            killSignal: 'SIGKILL',
            env: {
              PATH: env.PATH,
              SystemRoot: env.SystemRoot,
              BUMA_EVENT: event,
              BUMA_TOOL: tool,
              BUMA_STATUS: status,
            },
          });
          proc.once('error', () => resolve(false));
          proc.once('close', (n) => resolve(n === 0));
        });
        if (!success) {
          if (event === 'beforeTool') throw new Error('beforeTool hook blocked this tool.');
          log('afterTool hook failed.');
        }
      }
    },
  };
}
