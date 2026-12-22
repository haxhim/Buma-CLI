import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { display, limited } from './safety.mjs';

const valid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

async function checked(path, directory) {
  try {
    const info = await lstat(path);
    if (
      directory
        ? !info.isDirectory()
        : !info.isFile() ||
          info.nlink !== 1 ||
          info.size > 512000 ||
          (process.platform !== 'win32' && info.mode & 0o077)
    )
      throw new Error('Unsafe Developer Mode session path.');
    return info;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

// Only redacted user questions and final answers are resumable. No keys, images,
// raw tool returns, system messages or auto-executable instructions are persisted.
export function sessions(cwd, redact, home = process.env.BUMA_HOME || join(homedir(), '.buma')) {
  const scope = createHash('sha256').update(cwd).digest('hex');
  const paths = [resolve(home), resolve(home, 'sessions'), resolve(home, 'sessions', scope)];
  const folder = paths.at(-1);
  async function ready(create = false) {
    for (const dir of paths) {
      if (await checked(dir, true)) continue;
      if (!create) return false;
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await checked(dir, true);
    }
    return true;
  }
  function safe(messages) {
    if (!Array.isArray(messages) || messages.length % 2 !== 0) throw new Error('Invalid session.');
    return messages.slice(-16).map((m, i) => {
      if (!m || m.role !== (i % 2 ? 'assistant' : 'user') || typeof m.content !== 'string')
        throw new Error('Invalid session turn.');
      return { role: m.role, content: limited(display(redact(m.content)), 4000) };
    });
  }
  async function list() {
    if (!(await ready())) return [];
    const entries = [];
    for (const name of await readdir(folder)) {
      if (!name.endsWith('.json') || !valid.test(name.slice(0, -5))) continue;
      const stat = await checked(join(folder, name), false);
      if (stat) entries.push({ id: name.slice(0, -5), time: stat.mtime });
    }
    return entries.sort((a, b) => b.time - a.time);
  }
  async function resume(requested) {
    const id = requested || (await list())[0]?.id;
    if (!id || !valid.test(id) || !(await ready()))
      throw new Error('No matching session in this workspace.');
    const path = join(folder, id + '.json');
    if (!(await checked(path, false))) throw new Error('Unknown session.');
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      let data;
      try {
        data = JSON.parse(await handle.readFile('utf8'));
      } catch {
        throw new Error('Invalid session file.');
      }
      if (data?.scope !== scope) throw new Error('Session workspace mismatch.');
      return { id, messages: safe(data.messages) };
    } finally {
      await handle.close();
    }
  }
  async function save(history) {
    const { id } = history;
    if (!valid.test(id)) throw new Error('Invalid session ID.');
    const messages = safe(history.messages);
    await ready(true);
    const path = join(folder, id + '.json');
    await checked(path, false);
    const temp = join(folder, randomUUID() + '.tmp');
    const handle = await open(temp, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify({ scope, messages }));
      } finally {
        await handle.close();
      }
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => {});
    }
  }
  return { list, save, resume, fresh: () => ({ id: randomUUID(), messages: [] }) };
}
