import { clean } from '../terminal.mjs';

export function redactor(env = process.env) {
  const values = [
    ...new Set(
      Object.entries(env)
        .filter(
          ([name, value]) =>
            /(?:key|secret|password|passwd|token|credential|cookie|authorization|private|connection_string|database_url)/i.test(
              name,
            ) && value?.length >= 4,
        )
        .map(([, value]) => value),
    ),
  ].sort((a, b) => b.length - a.length);
  return function redact(value) {
    let text = String(value);
    for (const secret of values) text = text.replaceAll(secret, '[redacted]');
    return text
      .replace(
        /-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g,
        '[redacted private key]',
      )
      .replace(/(https?:\/\/)[^\s/]+:[^\s/]+@/gi, '$1[redacted]@')
      .replace(
        /\b(?:sk-[\w-]{10,}|gh[pousr]_[\w-]{16,}|github_pat_[\w-]+|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]+)/g,
        '[redacted]',
      )
      .replace(/(\b(?:bearer|basic)[ \t]+)[\w./+=-]{8,}/gi, '$1[redacted]')
      .replace(
        /((?:api[_-]?key|access[_-]?key|password|passwd|token|secret|authorization)["']?[ \t]*[:=][ \t]*)(["'][^"'\r\n]*["']|[^\s,;}]+)/gi,
        '$1[redacted]',
      );
  };
}

export function display(value) {
  return clean(value).replace(/[\u200b-\u200f\u2028\u2029\u2060-\u206f\ufeff]/g, '');
}

export function limited(text, limit = 24000) {
  return text.length <= limit ? text : text.slice(0, limit) + '\n[truncated]';
}

export function tool(name, description, properties, required = []) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
    },
  };
}
