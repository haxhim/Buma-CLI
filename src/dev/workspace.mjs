import { constants } from 'node:fs';
import { lstat, open, opendir, realpath, rename, unlink, mkdir } from 'node:fs/promises';
import { isAbsolute, join, resolve, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { lineDiff } from '../line-diff.mjs';
import { limited, redactor, tool } from './safety.mjs';

const string = { type: 'string' };
const location = {
  type: 'string',
  description: 'Relative to the current workspace. Use forward slashes.',
};
export const inspectTools = [
  tool('list_files', 'List files and subdirectories, optionally recursive.', {
    path: location,
    recursive: { type: 'boolean' },
  }),
  tool(
    'read_file',
    'Read UTF-8 text. start_line is 1-based; use it to continue.',
    {
      path: location,
      start_line: { type: 'integer', minimum: 1 },
      lines: { type: 'integer', minimum: 1, maximum: 500 },
    },
    ['path'],
  ),
  tool(
    'search_files',
    'Find literal text in workspace files. Results include paths and line numbers.',
    { query: string, path: location },
    ['query'],
  ),
];
export const changeTools = [
  tool(
    'write_file',
    'Propose a new file or full replacement. One diff and confirmation per file.',
    { path: location, content: string },
    ['path', 'content'],
  ),
  tool(
    'edit_file',
    'Propose replacing one exact unique occurrence, preserving the rest of the file.',
    { path: location, old_text: string, new_text: string },
    ['path', 'old_text', 'new_text'],
  ),
];

const blocked =
  /^(?:\.git|\.svn|\.hg|node_modules|\.buma|\.claude\.json|\.cursor|\.python_history|\.npm|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.config|\.netrc|\.npmrc|\.pypirc|\.yarnrc(?:\.yml)?|\.env(?:[.-].*)?|.*\.env(?:\..*)?|id_(?:rsa|dsa|ed25519|ecdsa).*|.*\.(?:pem|pfx|crt|key|der|p12|jks|kdbx|keystore)|.*(?:credentials?|secrets?|private[_-]?key|service[_-]?account|access[_-]?token).*|session\.json|(?:aux|nul|con|prn|com\d|lpt\d)(?:\..*)?)$/i;
const fileLimit = 512 * 1024;
const noFollow = constants.O_NOFOLLOW || 0;
const privateNames =
  /^(?:\.codex|\.claude|\.envrc|\.gitconfig|\.bash_history|\.zsh_history|\.local|\.cache|\.password-store|auth\.json|kubeconfig|mcp\.json|hooks\.json|\.buma-.*\.tmp)$/i;

function segments(path) {
  if (
    typeof path !== 'string' ||
    !path ||
    path.length > 1024 ||
    isAbsolute(path) ||
    /[:\\\p{C}]/u.test(path)
  )
    throw new Error('Use a relative workspace path with forward slashes.');
  const parts = path.split('/').filter((x) => x !== '' && x !== '.');
  if (
    parts.some(
      (part) =>
        part === '..' ||
        blocked.test(part) ||
        privateNames.test(part) ||
        /[. ]$/.test(part) ||
        part.length > 255,
    )
  )
    throw new Error('Path is outside the workspace or protected.');
  return parts;
}

async function inspect(path) {
  try {
    return await lstat(path);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

async function bytes(file, max) {
  const handle = await open(file, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK || 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > max)
      throw new Error('Expected a single regular file within the size limit.');
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('File changed during read.');
    return data.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function preview(before, after) {
  const first = lineDiff(before, after);
  if (first.pages > 12) throw new Error('Diff is too large to review. Make a smaller edit.');
  const lines = ['+' + first.added + '  -' + first.removed];
  for (let page = 0; page < first.pages; page++) {
    const diff = page === 0 ? first : lineDiff(before, after, page);
    for (const row of diff.rows) {
      if (row.kind === 'gap') {
        lines.push('... ' + row.hidden + ' ...');
        continue;
      }
      // Display control characters and line endings literally, including a missing final newline.
      lines.push(
        { add: '+ ', remove: '- ', same: '  ' }[row.kind] +
          JSON.stringify(row.text).replace(
            /\p{Cf}|\u2028|\u2029/gu,
            (c) => '\\u{' + c.codePointAt(0).toString(16) + '}',
          ),
      );
    }
  }
  const text = lines.join('\n');
  if (text.length > 64000) throw new Error('Diff is too large to review. Make a smaller edit.');
  return text;
}

export async function workspace({
  cwd,
  confirm,
  redact = redactor(),
  readOnly = false,
  lang = 'en',
}) {
  const root = await realpath(cwd);
  const identity = await lstat(root);
  if (!identity.isDirectory()) throw new Error('Expected a workspace directory.');
  const profile = resolve(process.env.BUMA_HOME || join(homedir(), '.buma'));
  async function locate(path, parents = false) {
    const current = await lstat(root);
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino)
      throw new Error('Workspace changed. Restart Developer Mode.');
    const parts = segments(path);
    let file = root;
    for (const [i, part] of parts.entries()) {
      file = join(file, part);
      if (
        file === profile ||
        (root === profile && ['sessions', 'plugins', 'skills'].includes(parts[0]))
      )
        throw new Error('Protected CLI data.');
      let stat = await inspect(file);
      if (parents && !stat && i < parts.length - 1) {
        await mkdir(file, { mode: 0o700 });
        stat = await lstat(file);
      }
      if (
        stat?.isSymbolicLink() ||
        (stat && !stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))
      )
        throw new Error('Links and special files are not allowed.');
      if (stat && i < parts.length - 1 && !stat.isDirectory())
        throw new Error('Expected a directory.');
      if (stat) {
        const resolved = await realpath(file);
        segments(relative(root, resolved).split(sep).join('/'));
        if (resolved === profile) throw new Error('Protected CLI data.');
      }
    }
    return file;
  }

  async function read(path) {
    const data = await bytes(await locate(path), fileLimit);
    if (data.includes(0)) throw new Error('Binary file.');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  }

  async function walk(path, recursive, query) {
    const dir = await locate(path);
    if (!(await lstat(dir)).isDirectory()) throw new Error('Expected a directory.');
    const hits = [];
    let visited = 0,
      budget = 8 * 1024 * 1024;
    const stack = [dir];
    while (stack.length) {
      const folder = stack.pop();
      const rel = relative(root, folder).split(sep).join('/') || '.';
      for await (const item of await opendir(await locate(rel))) {
        if (++visited > 3000 || hits.length >= 300 || budget <= 0)
          return limited(hits.join('\n') + '\n[limit reached]');
        if (item.isSymbolicLink() || (!item.isDirectory() && !item.isFile())) continue;
        const name = rel === '.' ? item.name : rel + '/' + item.name;
        try {
          segments(name);
          if (
            resolve(folder, item.name) === profile ||
            (root === profile && name.split('/')[0] === 'sessions')
          )
            continue;
          if (item.isDirectory() && recursive) stack.push(join(folder, item.name));
          if (query === undefined) hits.push(name + (item.isDirectory() ? '/' : ''));
          else if (item.isFile()) {
            const text = redact(await read(name));
            budget -= Buffer.byteLength(text);
            const lines = text.split('\n');
            for (let n = 0; n < lines.length && hits.length < 300; n++) {
              const col = lines[n].indexOf(query);
              if (col >= 0)
                hits.push(
                  name + ':' + (n + 1) + ': ' + lines[n].slice(Math.max(col - 120, 0), col + 300),
                );
            }
          }
        } catch {
          /* Ignore protected, unreadable, binary and oversized files. */
        }
      }
    }
    return limited(hits.join('\n') || (query === undefined ? '[empty]' : '[no matches]'));
  }

  // Only direct file edits enter the in-memory stack. Never rewind commands,
  // MCP actions or a version somebody else changed after review.
  const changes = [];
  async function undo() {
    const item = changes.at(-1);
    if (readOnly || !item)
      throw new Error(
        lang === 'ms' ? 'Tiada suntingan untuk diundur.' : 'No saved edit to undo in this session.',
      );
    const path = item.path;
    const conflict = () => new Error('File changed since the edit. Undo cancelled.');
    if ((await read(path)) !== item.next) throw conflict();
    if (item.existed) {
      const result = await change('write_file', { path, content: item.before }, item);
      if (!result.startsWith('Saved ')) return result;
    } else {
      const warning = lang === 'ms' ? 'Padam fail baharu ' : 'Remove newly created file ';
      if ((await confirm(warning + JSON.stringify(path) + '\n' + preview(item.next, ''))) !== true)
        return 'Undo declined.';
      const file = await locate(path);
      if ((await read(path)) !== item.next) throw conflict();
      await unlink(file);
    }
    changes.pop();
    return (lang === 'ms' ? 'Diundur ' : 'Undid edit to ') + path;
  }

  async function change(name, args, restoring) {
    if (readOnly) throw new Error('Read-only session.');
    const file = await locate(args.path);
    const prior = await inspect(file);
    const old = prior ? await read(args.path) : '';
    if (restoring && (!prior || old !== restoring.next))
      throw new Error('File changed since the edit.');
    let next = args.content;
    if (name === 'edit_file') {
      const { old_text: from, new_text: to } = args;
      if (
        !prior ||
        typeof from !== 'string' ||
        !from ||
        typeof to !== 'string' ||
        !old.includes(from) ||
        old.indexOf(from) !== old.lastIndexOf(from)
      )
        throw new Error('Expected exactly one matching old_text in an existing file.');
      next = old.replace(from, () => to);
    }
    if (
      typeof next !== 'string' ||
      !next.isWellFormed() ||
      next.includes('\0') ||
      Buffer.byteLength(next) > fileLimit
    )
      throw new Error('Expected UTF-8 text up to 512 KiB.');
    if (next === old && prior) return 'No changes.';
    if (redact(old) !== old || redact(next) !== next)
      throw new Error('Protected content. Edit this file manually.');
    const action = lang === 'ms' ? (prior ? 'Kemas kini' : 'Cipta') : prior ? 'Update' : 'Create';
    if (
      (await confirm(action + ' ' + JSON.stringify(args.path) + '\n' + preview(old, next))) !== true
    )
      return 'Denied by user. Do not retry this write.';
    // Recheck the complete path and source after the human review pause.
    await locate(args.path, true);
    if (prior && old !== (await read(args.path)))
      throw new Error('File changed during review. Read it again.');
    if (!prior) {
      const dest = await open(file, 'wx', 0o600);
      try {
        await dest.writeFile(next);
      } finally {
        await dest.close();
      }
    } else {
      const temp = join(file, '..', '.buma-' + randomUUID() + '.tmp');
      const dest = await open(temp, 'wx', 0o600);
      try {
        try {
          await dest.writeFile(next);
          await dest.chmod(prior.mode & 0o777);
        } finally {
          await dest.close();
        }
        if (old !== (await read(args.path))) throw new Error('File changed during save.');
        await rename(temp, file);
      } finally {
        await unlink(temp).catch(() => {});
      }
    }
    if (!restoring) {
      changes.push({ path: args.path, before: old, next, existed: !!prior });
      if (changes.length > 12) changes.shift();
    }
    return 'Saved ' + args.path;
  }

  async function run(name, args) {
    if (name === 'list_files') return walk(args.path ?? '.', args.recursive === true);
    if (name === 'search_files') {
      if (typeof args.query !== 'string' || !args.query || args.query.length > 256)
        throw new Error('Use a short literal query.');
      return walk(args.path ?? '.', true, args.query);
    }
    if (name === 'read_file') {
      const { start_line: start = 1, lines = 300 } = args;
      if (
        !Number.isSafeInteger(start) ||
        start < 1 ||
        !Number.isInteger(lines) ||
        lines < 1 ||
        lines > 500
      )
        throw new Error('Invalid line range.');
      const all = redact(await read(args.path)).split('\n');
      const end = Math.min(all.length, start - 1 + lines);
      return (
        limited(all.slice(start - 1, end).join('\n')) +
        (end < all.length ? '\n[continue at line ' + (end + 1) + ']' : '')
      );
    }
    if (['write_file', 'edit_file'].includes(name)) return change(name, args);
    throw new Error('Unknown file tool.');
  }

  async function image(path) {
    const data = await bytes(await locate(path), 4 * 1024 * 1024);
    const hex = data.subarray(0, 12).toString('hex');
    const format = hex.startsWith('89504e470d0a1a0a')
      ? 'png'
      : hex.startsWith('ffd8ff')
        ? 'jpeg'
        : /^47494638(37|39)61/.test(hex)
          ? 'gif'
          : /^52494646.{8}57454250/.test(hex)
            ? 'webp'
            : '';
    if (!format) throw new Error('Use PNG, JPEG, WebP or GIF up to 4 MiB.');
    return { type: 'image/' + format, data: data.toString('base64') };
  }
  async function memory() {
    if (!(await inspect(join(root, 'BUMA.md')))) return '';
    return limited(redact(await read('BUMA.md')), 12000);
  }
  return { root, run, memory, image, undo };
}
