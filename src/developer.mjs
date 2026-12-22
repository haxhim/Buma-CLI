import { motion } from './motion.mjs';
import { realpath } from 'node:fs/promises';
import { basename } from 'node:path';
import { clearScreen, question } from './terminal.mjs';
import { mark, banner } from './mascot.mjs';
import { isClear } from './menu.mjs';
import { settings, providers, provider, modelName } from './dev/providers.mjs';
import { runAgent, availableTools } from './dev/agent.mjs';
import { workspace } from './dev/workspace.mjs';
import { sessions } from './dev/sessions.mjs';
import { display, redactor, limited } from './dev/safety.mjs';
import { runCommand } from './dev/command.mjs';
import { createCapabilities } from './dev/capabilities.mjs';

export function developerHelp({ t }) {
  return [
    'buma dev [prompt]  --provider NAME  --model ID  --image FILE',
    '                  --resume  --session ID  --read-only  --no-save',
    providers.join(' · '),
    t(
      'Set BUMA_PROVIDER, BUMA_MODEL and the provider API key in your environment.',
      'Tetapkan BUMA_PROVIDER, BUMA_MODEL dan kunci API penyedia dalam persekitaran.',
    ),
    t(
      'Custom uses BUMA_BASE_URL and optional BUMA_CUSTOM_API_KEY.',
      'Custom menggunakan BUMA_BASE_URL dan BUMA_CUSTOM_API_KEY jika perlu.',
    ),
    t(
      'Without a terminal, prompts are read-only. Use BUMA.md for project guidance.',
      'Tanpa terminal, permintaan hanya boleh membaca. Guna BUMA.md untuk panduan projek.',
    ),
    '',
    '/provider [name]   /models   /model <id>   /image "file" prompt',
    '/tools   /search <query>   /mini task 1 | task 2   /mcp [server]',
    '/plan <task>   /review <scope>   /undo   /skills',
    '/run <command>   /memory   /sessions   /resume [id]   /new',
    '/clear   /help   /exit',
  ].join('\n');
}

async function approved(ui, text) {
  const answer = await question(
    '\n' + text + '\n' + ui.t('Allow once? [y/N] ', 'Benarkan sekali? [y/T] '),
  );
  return /^(ya|yes|y)$/i.test(answer.trim());
}

export async function developer(ui, opts, args, version) {
  const { lang, t } = ui;
  const cwd = await realpath(process.cwd());
  const tty = !!(process.stdin.isTTY && process.stderr.isTTY && process.stdout.isTTY);
  const readOnly = !tty || !!opts['read-only'];
  const save = tty && !opts['no-save'] && !readOnly;
  let config = settings(opts);
  const redact = redactor();
  const safe = (text) => redact(display(text));
  const log = (text) => ui.note(safe(text));
  const out = (text) => ui.out(safe(text));
  const prompt = args.join(' ').trim();
  if (!tty && !prompt && !opts.image) return out(developerHelp(ui));

  if (tty) {
    const notice = [
      t('Developer Mode', 'Mod Pembangun') + ' · ' + config.name + ' · ' + safe(cwd),
      t(
        'Buma can read this folder and send project context to your AI provider. Usage may cost money.',
        'Buma boleh membaca folder ini dan menghantar konteks projek kepada penyedia AI anda. Caj mungkin dikenakan.',
      ),
      readOnly
        ? t('Read-only session.', 'Sesi baca sahaja.')
        : t(
            'Review each write and shell command before it runs.',
            'Semak setiap penulisan dan arahan shell sebelum dilaksanakan.',
          ),
      save
        ? t(
            'Recent questions and answers are saved locally.',
            'Soalan dan jawapan terkini disimpan secara tempatan.',
          )
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    if (!(await approved(ui, notice))) return ui.out(t('Session cancelled.', 'Sesi dibatalkan.'));
  }

  let signal;
  const confirm = async (message) => {
    if (
      readOnly ||
      signal?.aborted ||
      !message ||
      display(message) !== message ||
      redact(message) !== message
    )
      return false;
    return approved(ui, message);
  };
  const files = await workspace({ cwd, confirm, readOnly, redact, lang });
  const store = sessions(cwd, redact);
  let history = opts.session || opts.resume ? await store.resume(opts.session) : store.fresh();
  const delegate = async (task) =>
    runAgent({
      client: provider(config),
      files,
      redact,
      lang,
      log,
      signal,
      prompt: task,
      readOnly: true,
      child: true,
    });
  const caps = await createCapabilities({ cwd, lang, confirm, delegate, log });
  async function ask(text, path, inspectOnly = false) {
    const client = provider(config);
    if (!config.model)
      throw new Error(
        t(
          'Select a model with /models or --model <id>.',
          'Pilih model dengan /models atau --model <id>.',
        ),
      );
    const image = path ? await files.image(path) : undefined;
    const prompt = text || t('Explain this image.', 'Terangkan imej ini.');
    const answer = await runAgent({
      client,
      files,
      caps,
      redact,
      lang,
      log,
      confirm,
      signal,
      readOnly: readOnly || inspectOnly,
      prompt,
      image,
      history: history.messages,
      phase: motion.phase,
    });
    out(answer);
    history.messages.push(
      { role: 'user', content: limited(safe(prompt), 4000) },
      { role: 'assistant', content: limited(answer, 4000) },
    );
    history.messages = history.messages.slice(-16);
    if (save) {
      try {
        await store.save(history);
      } catch (err) {
        log(t('Session not saved. ', 'Sesi gagal disimpan. ') + err.message);
      }
    }
  }
  function home() {
    ui.raw(
      '\n' +
        banner({
          ...ui,
          columns: process.stdout.columns || ui.columns,
          version,
          mode: 'dev',
          project: safe(basename(cwd) || cwd),
          connection: config.name + (config.model ? ' / ' + safe(config.model) : ''),
        }) +
        '\n',
    );
    if (!config.model) {
      const key =
        config.name === 'custom' ? 'BUMA_BASE_URL' : config.name.toUpperCase() + '_API_KEY';
      if (!process.env[key])
        out(t('Set ', 'Tetapkan ') + key + t(' or choose /provider.', ' atau pilih /provider.'));
      out(
        t(
          'Choose a model with /models or /model <id>.',
          'Pilih model dengan /models atau /model <id>.',
        ),
      );
    }
    if (history.messages.length)
      out(
        t('Session ', 'Sesi ') + history.id + ' · ' + limited(history.messages.at(-1).content, 220),
      );
    out(
      t(
        'Type a task or / for commands. /exit to quit.',
        'Taip tugasan atau / untuk arahan. /exit untuk keluar.',
      ),
    );
  }

  async function pick(choices) {
    choices.forEach((id, i) => out('  ' + (i + 1) + '  ' + id));
    const choice = (
      await question(t('Number or Enter to cancel  ', 'Nombor atau Enter untuk batal  '))
    ).trim();
    if (!choice) return;
    if (!/^\d+$/.test(choice) || !choices[Number(choice) - 1])
      throw new Error(t('Unknown number.', 'Nombor tiada dalam senarai.'));
    return choices[Number(choice) - 1];
  }

  async function handle(line) {
    if (isClear(line)) {
      clearScreen();
      return home();
    }
    if (line === '?' || line === '/help') return out(developerHelp(ui));
    if (!line.startsWith('/')) return ask(line);
    const [, command, arg = ''] = line.match(/^\/(\S+)(?:\s+([\s\S]*))?$/) || [];
    switch (command) {
      case 'plan':
      case 'review': {
        const request =
          command === 'plan'
            ? 'Inspect the project and propose a concrete implementation plan. '
            : 'Review the project for bugs, risks and missing tests. Include paths and actionable findings. ';
        return ask(request + arg, undefined, true);
      }
      case 'undo':
        return out(await files.undo());
      case 'skills':
        return out(
          caps.skills.join(', ') || t('No skills configured.', 'Tiada kemahiran dikonfigurasi.'),
        );

      case 'provider': {
        const name = arg || (await pick(providers));
        if (!name || name === config.name) return;
        const next = settings(
          { provider: name },
          { ...process.env, BUMA_PROVIDER: process.env.BUMA_PROVIDER || 'buma' },
        );
        history = store.fresh();
        config = next;
        return home();
      }
      case 'models': {
        const choices = await provider(config).models(signal);
        if (!choices.length) throw new Error('No models found. Use /model <id>.');
        const choice = await pick(choices);
        if (!choice) return;
        config.model = choice;
        return out(config.name + ' · ' + config.model);
      }
      case 'model':
        if (arg) config.model = modelName(arg);
        return out(config.name + ' · ' + (config.model || '/models'));
      case 'new':
        history = store.fresh();
        return home();
      case 'sessions': {
        const list = await store.list();
        if (!list.length) return out(t('No sessions.', 'Tiada sesi.'));
        for (const entry of list.slice(0, 25)) out(entry.time.toISOString() + '  ' + entry.id);
        return;
      }
      case 'resume':
        history = await store.resume(arg);
        return home();
      case 'memory':
        return out((await files.memory()) || t('No BUMA.md.', 'Tiada BUMA.md.'));
      case 'tools':
        return out(
          availableTools(caps, readOnly)
            .map((tool) => tool.function.name)
            .join('\n'),
        );
      case 'search':
        return out(await caps.run('web_search', { query: arg }));
      case 'mini': {
        if (!config.model) throw new Error('Use /model <id> first.');
        provider(config);
        return out(await caps.run('mini_sub_buma', { tasks: arg.split('|').map((x) => x.trim()) }));
      }
      case 'mcp':
        return out(await caps.run('mcp_list', arg ? { server: arg } : {}));
      case 'run':
        return out(
          await caps.around('run_command', () =>
            runCommand(arg, { cwd, lang, readOnly, redact, confirm, signal }),
          ),
        );
      case 'image': {
        const match = arg.match(/^(?:"([^"]+)"|(\S+))(?:\s+(.+))?$/);
        if (!match) throw new Error('/image "path" prompt');
        return ask(match[3], match[1] || match[2]);
      }
      default:
        throw new Error(t('Unknown command. Try /help.', 'Arahan tidak dikenali. Cuba /help.'));
    }
  }

  async function turn(name, action) {
    const abort = new AbortController();
    signal = abort.signal;
    const stop = () => abort.abort(new Error(t('Stopped.', 'Dihentikan.')));
    process.once('SIGINT', stop);
    try {
      return await motion.run(ui, name, action);
    } finally {
      process.off('SIGINT', stop);
    }
  }
  try {
    if (prompt || opts.image) return await turn('ask', () => ask(prompt, opts.image));
    home();
    for (;;) {
      let line;
      try {
        line = (
          await question('\n' + mark(ui) + '  ', false, { ui, mode: 'dev', readOnly })
        ).trim();
      } catch {
        return;
      }
      if (/^(?:0|\/?(?:exit|quit|keluar))$/i.test(line)) return;
      if (!line) continue;
      try {
        await turn(line.startsWith('/') ? line.slice(1).split(/\s/, 1)[0] : 'ask', () =>
          handle(line),
        );
      } catch (err) {
        ui.error(new Error(safe(err.message)));
      }
    }
  } finally {
    await caps.close();
  }
}
