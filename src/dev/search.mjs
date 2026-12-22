import { label } from '../terminal.mjs';

// Only operator-configured endpoints may receive the query. The model cannot
// choose a destination, headers or credentials.
export function endpoint(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.hash ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    throw new Error('Use HTTPS or loopback HTTP without embedded credentials.');
  return url;
}

export async function readBody(response, max = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const part of response.body) {
    if ((size += part.length) > max) throw new Error('Response too large.');
    chunks.push(part);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function link(raw) {
  try {
    const u = new URL(raw);
    if (
      ['https:', 'http:'].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      u.href.length < 2000
    )
      return u.href;
  } catch {
    /* ignore malformed links */
  }
}

export async function webSearch({ query, count = 5 }, { env, request, confirm, lang }) {
  if (typeof query !== 'string' || !query.trim() || query.length > 400 || query !== label(query))
    throw new Error('Enter one plain-text query (1–400 characters).');
  if (!Number.isInteger(count) || count < 1 || count > 10) throw new Error('Choose 1–10 results.');
  const provider =
    env.BUMA_SEARCH_PROVIDER ||
    (env.BRAVE_SEARCH_API_KEY
      ? 'brave'
      : env.TAVILY_API_KEY
        ? 'tavily'
        : env.SEARXNG_URL
          ? 'searxng'
          : '');
  let url, body;
  const headers = { accept: 'application/json' };
  if (provider === 'brave' && env.BRAVE_SEARCH_API_KEY) {
    url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.search = new URLSearchParams({ q: query, count, text_decorations: 'false' });
    headers['X-Subscription-Token'] = env.BRAVE_SEARCH_API_KEY;
  } else if (provider === 'tavily' && env.TAVILY_API_KEY) {
    url = new URL('https://api.tavily.com/search');
    headers.Authorization = 'Bearer ' + env.TAVILY_API_KEY;
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ query, max_results: count, search_depth: 'basic' });
  } else if (provider === 'searxng' && env.SEARXNG_URL) {
    url = endpoint(env.SEARXNG_URL);
    if (url.pathname === '/') url.pathname = '/search';
    url.search = new URLSearchParams({ q: query, format: 'json' });
  } else {
    throw new Error(
      (lang === 'ms' ? 'Tetapkan ' : 'Configure ') +
        'BRAVE_SEARCH_API_KEY, TAVILY_API_KEY or SEARXNG_URL (BUMA_SEARCH_PROVIDER=brave|tavily|searxng).',
    );
  }
  if (
    !(await confirm(
      (lang === 'ms' ? 'Hantar carian ke ' : 'Send search to ') +
        url.origin +
        ' — ' +
        JSON.stringify(query),
    ))
  )
    throw new Error('Web search declined.');
  let data;
  try {
    const res = await request(url, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error('HTTP ' + res.status);
    }
    data = JSON.parse(await readBody(res));
  } catch (e) {
    throw new Error(
      provider +
        ' search failed' +
        (/^HTTP \d+$/.test(e.message) ? ' (' + e.message + ')' : '') +
        '.',
    );
  }
  const rows = provider === 'brave' ? data?.web?.results : data?.results;
  if (rows != null && !Array.isArray(rows)) throw new Error('Invalid search response.');
  const results = [];
  const seen = new Set();
  for (const item of rows || []) {
    const href = link(item?.url);
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const snippet = label(item.description || item.content || '').slice(0, 560);
    results.push(
      '[' +
        (results.length + 1) +
        '] ' +
        label(item.title).slice(0, 180) +
        '\n' +
        href +
        '\n' +
        snippet,
    );
    if (results.length >= count) break;
  }
  return results.length ? results.join('\n\n') : lang === 'ms' ? 'Tiada hasil.' : 'No results.';
}
