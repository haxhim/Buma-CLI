import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';

export const defaultOrigin = 'http://127.0.0.1:4173';
const cookie = /^[a-f0-9]{64}$/;
export const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
export function id(value) {
  if (!validId(value)) throw new Error('Invalid Studio ID.');
  return value;
}

// Studio only enables ChatGPT on the literal IPv4 loopback origin.
// Parse a pasted editor/preview link but never forward its query or fragment.
export function studioLink(value = defaultOrigin) {
  const match =
    /^(http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?)\/?(?:#\/(?:(?:project|preview)\/([a-zA-Z0-9_-]{1,100})|dashboard|connections))?$/i.exec(
      value,
    );
  if (!match) throw new Error('Use a local Studio URL, e.g. http://127.0.0.1:4173/');
  const url = new URL(match[1]);
  if (url.port === '0') throw new Error('Invalid Studio port.');
  return { origin: url.origin, project: match[2] || null };
}

const home = resolve(process.env.BUMA_HOME || join(homedir(), '.buma'));
const filename = join(home, 'session.json');

function validated(data) {
  if (
    studioLink(data.origin).origin !== data.origin ||
    typeof data.session !== 'string' ||
    !cookie.test(data.session) ||
    !validId(data.owner) ||
    (data.project !== null && !validId(data.project))
  ) {
    throw new Error('Invalid CLI session. Run buma logout --local and link again.');
  }
  return { origin: data.origin, session: data.session, owner: data.owner, project: data.project };
}

export async function readSession() {
  try {
    const info = await lstat(filename);
    if (!info.isFile() || (process.platform !== 'win32' && info.mode & 0o077)) {
      throw new Error('Keep session.json private to this user (mode 600).');
    }
    return validated(JSON.parse(await readFile(filename, 'utf8')));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function saveSession(data) {
  const record = validated(data);
  await mkdir(home, { recursive: true, mode: 0o700 });
  const tmp = join(home, randomUUID() + '.tmp');
  await writeFile(tmp, JSON.stringify(record) + '\n', { flag: 'wx', mode: 0o600 });
  try {
    await rename(tmp, filename);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

export async function forget() {
  try {
    await unlink(filename);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// Deliberately use a direct socket, without redirects, a proxy or a browser cookie jar.
export function studio({ origin, session }, lang) {
  if (studioLink(origin).origin !== origin || (session && !cookie.test(session))) {
    throw new Error('Invalid local session.');
  }
  async function call(path, { method = 'GET', data, zip = false, signal, login = false } = {}) {
    const body = data === undefined ? null : Buffer.from(JSON.stringify(data));
    const headers = {
      origin,
      'x-studio-request': '1',
      'x-studio-language': lang,
      accept: zip ? 'application/zip' : 'application/json',
    };
    if (session) headers.cookie = 'studio_session=' + session;
    if (body) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = body.length;
    }
    const url = new URL('/api/' + path, origin);
    const timeout = AbortSignal.timeout(path.endsWith('/execute') ? 360_000 : 30_000);
    const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res, bytes;
    try {
      res = await new Promise((resolve, reject) => {
        const req = request(
          url,
          {
            agent: false,
            method,
            headers,
            signal: abort,
            ...(url.hostname === 'localhost'
              ? { hostname: '127.0.0.1', headers: { ...headers, host: url.host } }
              : {}),
          },
          resolve,
        );
        req.on('error', reject);
        req.end(body);
      });
      const chunks = [];
      let size = 0;
      for await (const part of res) {
        size += part.length;
        if (size > 64 * 1024 * 1024) throw new RangeError('Studio response exceeds 64 MiB.');
        chunks.push(part);
      }
      bytes = Buffer.concat(chunks);
    } catch (err) {
      if (err instanceof RangeError) throw err;
      if (signal?.aborted) throw signal.reason;
      if (timeout.aborted) throw new Error('Studio timed out. Check buma history before retrying.');
      throw new Error(
        'Cannot reach Studio at ' + origin + '. Start the local app or check its port.',
      );
    }
    const { statusCode: status } = res;
    const type = res.headers['content-type'] || '';
    if (status >= 300 && status < 400)
      throw new Error('Studio redirect refused. Use the local app URL.');
    if (status === 401)
      throw Object.assign(new Error('Session expired. Run buma link again.'), { status });
    if (
      zip &&
      status === 200 &&
      type.startsWith('application/zip') &&
      bytes.length >= 4 &&
      bytes.readUInt32LE(0) === 0x04034b50
    )
      return bytes;
    if (!type.startsWith('application/json'))
      throw new Error(
        'Expected Studio at ' + origin + ' (HTTP ' + status + '). Check the port or resume Studio.',
      );
    const value = JSON.parse(bytes.toString('utf8'));
    if (status < 200 || status >= 300)
      throw Object.assign(new Error(value.error || 'Studio error ' + status), { status });
    if (zip) throw new Error('No ZIP received.');
    if (login) {
      const token = res.headers['set-cookie']
        ?.find((s) => s.startsWith('studio_session='))
        ?.match(/^studio_session=([a-f0-9]{64})(?:;|$)/)?.[1];
      if (!token) throw new Error('Studio did not issue a session.');
      return token;
    }
    return value;
  }
  return {
    get: (route, opts) => call(route, opts),
    post: (route, data = {}, opts) => call(route, { method: 'POST', data, ...opts }),
    patch: (route, data) => call(route, { method: 'PATCH', data }),
    put: (route, data) => call(route, { method: 'PUT', data }),
  };
}
