// Provider credentials never enter the chat transcript or cross provider boundaries.
const endpoints = {
  buma: 'https://platform.buma-ai.com/v1',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  mistral: 'https://api.mistral.ai/v1',
  custom: '',
};
export const providers = Object.keys(endpoints);

function customURL(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Set BUMA_BASE_URL to your OpenAI-compatible base URL, including /v1.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
  )
    throw new Error(
      'Use HTTPS or a local loopback URL without embedded credentials, query or fragment.',
    );
  return url.href.replace(/\/+$/, '');
}

export function providerName(value) {
  const name = value.toLowerCase();
  if (!providers.includes(name)) throw new Error('Choose a provider: ' + providers.join(', '));
  return name;
}

export function modelName(value) {
  if (typeof value !== 'string' || !value || value.length > 200 || /[\s\p{C}]/u.test(value))
    throw new Error('Choose a model ID with /model <id> or --model <id>.');
  return value;
}

export function settings(opts = {}, env = process.env) {
  const name = providerName(opts.provider || env.BUMA_PROVIDER || 'buma');
  const model =
    opts.model ??
    (!env.BUMA_PROVIDER || name === env.BUMA_PROVIDER.toLowerCase() ? env.BUMA_MODEL : undefined) ??
    (name !== 'buma' ? env[name.toUpperCase() + '_MODEL'] : '');
  return { name, model: model ? modelName(model) : '' };
}

function anthropicBody(model, system, messages, tools) {
  const turns = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      if (turns.at(-1)?.role !== 'user') turns.push({ role: 'user', content: [] });
      turns.at(-1).content.push({
        type: 'tool_result',
        tool_use_id: message.tool_call_id,
        content: message.content,
      });
      continue;
    }
    const content = [];
    if (message.image)
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: message.image.type, data: message.image.data },
      });
    if (message.content) content.push({ type: 'text', text: message.content });
    for (const call of message.tool_calls || []) {
      content.push({
        type: 'tool_use',
        id: call.id,
        name: call.function.name,
        input: JSON.parse(call.function.arguments),
      });
    }
    turns.push({ role: message.role, content });
  }
  return {
    model,
    system,
    messages: turns,
    max_tokens: 8192,
    tools: tools.map(({ function: f }) => ({
      name: f.name,
      description: f.description,
      input_schema: f.parameters,
    })),
  };
}

function chatBody(model, system, messages, tools) {
  return {
    model,
    tools,
    messages: [
      { role: 'system', content: system },
      ...messages.map(({ image, ...msg }) =>
        image
          ? {
              ...msg,
              content: [
                { type: 'text', text: msg.content },
                {
                  type: 'image_url',
                  image_url: { url: 'data:' + image.type + ';base64,' + image.data },
                },
              ],
            }
          : msg,
      ),
    ],
  };
}

async function json(response) {
  if (!response.ok) {
    await response.body?.cancel();
    // Error bodies sometimes contain request fragments, tokens or machine paths.
    const hint = [401, 403].includes(response.status)
      ? ' Check API key and access.'
      : response.status === 429
        ? ' Check usage limits.'
        : ' Check endpoint, model ID and tool support.';
    throw new Error('Provider HTTP ' + response.status + '.' + hint);
  }
  const parts = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw new Error('Provider response exceeds 8 MiB.');
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new Error('Invalid JSON from provider.');
  }
}

function normalize(result, anthropic) {
  const msg = result?.choices?.[0]?.message;
  const blocks = anthropic && Array.isArray(result?.content) ? result.content : [];
  const content = anthropic
    ? blocks
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
    : msg?.content;
  const raw = anthropic
    ? blocks
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({
          id: b.id,
          function: { name: b.name, arguments: JSON.stringify(b.input) },
        }))
    : (msg?.tool_calls ?? []);
  if (
    !Array.isArray(raw) ||
    raw.length > 16 ||
    (content != null && typeof content !== 'string') ||
    (raw.length && JSON.stringify(raw).length > 512 * 1024)
  )
    throw new Error('Invalid provider message.');
  if (!raw.length && !content?.trim())
    throw new Error('The model returned no answer or tool calls.');
  const seen = new Set();
  const calls = raw.map((call) => {
    const fn = call?.function;
    if (
      typeof call?.id !== 'string' ||
      !call.id ||
      call.id.length > 256 ||
      seen.has(call.id) ||
      typeof fn?.name !== 'string' ||
      !/^[\w-]{1,100}$/.test(fn.name) ||
      typeof fn.arguments !== 'string'
    )
      throw new Error('Invalid provider tool call.');
    seen.add(call.id);
    return { id: call.id, type: 'function', function: { name: fn.name, arguments: fn.arguments } };
  });
  const reply = { role: 'assistant', content: content || '' };
  if (calls.length) {
    reply.tool_calls = calls;
    // Some reasoning models require this field during a tool round trip.
    if (typeof msg?.reasoning_content === 'string') reply.reasoning_content = msg.reasoning_content;
  }
  return reply;
}

export function provider(config, env = process.env) {
  const name = providerName(config.name);
  const custom = name === 'custom';
  const anthropic = name === 'anthropic';
  const keyName = custom ? 'BUMA_CUSTOM_API_KEY' : name.toUpperCase() + '_API_KEY';
  const key = env[keyName]?.trim() || (custom ? env.CUSTOM_API_KEY?.trim() : '');
  const base = custom
    ? customURL(env.BUMA_BASE_URL || env.BUMA_CUSTOM_BASE_URL || env.CUSTOM_BASE_URL)
    : endpoints[name];
  if (!key && !custom) throw new Error('Set ' + keyName + ' in your environment or use /provider.');
  async function request(path, body, signal) {
    const headers = { accept: 'application/json' };
    if (body) headers['content-type'] = 'application/json';
    if (anthropic) Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
    else if (key) headers.authorization = 'Bearer ' + key;
    const timer = AbortSignal.timeout(body ? 120000 : 15000);
    const abort = signal ? AbortSignal.any([signal, timer]) : timer;
    let response;
    try {
      response = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: body && JSON.stringify(body),
        signal: abort,
        redirect: 'error',
      });
    } catch {
      if (signal?.aborted) throw signal.reason;
      throw new Error(
        timer.aborted ? 'Provider timed out.' : 'Cannot reach provider. Check the API base URL.',
      );
    }
    return json(response);
  }
  return {
    base,
    async models(signal) {
      const result = await request('/models', undefined, signal);
      if (!Array.isArray(result?.data))
        throw new Error('Model listing unavailable. Use /model <id>.');
      const ids = result.data
        .filter(
          (m) =>
            m?.capabilities?.completion_chat !== false &&
            (!m?.architecture?.output_modalities ||
              m.architecture.output_modalities.includes('text')),
        )
        .map((m) => m?.id)
        .filter(
          (id) =>
            typeof id === 'string' &&
            id.length > 0 &&
            id.length <= 200 &&
            !/[\s\p{C}]|embedding|whisper|moderation|transcribe|dall-e|realtime|tts-/iu.test(id),
        );
      return [...new Set(ids)].sort();
    },
    async complete({ system, messages, tools, signal }) {
      const model = modelName(config.model);
      const payload = (anthropic ? anthropicBody : chatBody)(model, system, messages, tools);
      // The gateway accepts text-only turns and validates their fields strictly.
      if (name === 'buma') {
        if (messages.some((m) => m.image))
          throw new Error('Use an image-capable provider for image input.');
        for (const item of payload.messages) delete item.reasoning_content;
        payload.max_tokens = 4096;
      }
      return normalize(
        await request(anthropic ? '/messages' : '/chat/completions', payload, signal),
        anthropic,
      );
    },
  };
}
