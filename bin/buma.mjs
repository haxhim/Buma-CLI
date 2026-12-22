#!/usr/bin/env node
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { readSession } from '../src/studio.mjs';
import { account, connect, logout, modelLabel, openStudio } from '../src/account.mjs';
import { projectCommand } from '../src/project.mjs';
import { banner, mark } from '../src/mascot.mjs';
import { terminal, question, label, help } from '../src/terminal.mjs';

const commands = new Set(
  'link logout open status connections projects use new files read save check history ask build plan review diff approve discard stop undo export'.split(
    ' ',
  ),
);
const typed = {
  lang: 'string',
  ascii: 'boolean',
  'no-color': 'boolean',
  local: 'boolean',
  guest: 'boolean',
  email: 'string',
  'password-stdin': 'boolean',
  template: 'string',
  revision: 'string',
  print: 'boolean',
};
const options = Object.fromEntries(Object.entries(typed).map(([name, type]) => [name, { type }]));
options.version = { type: 'boolean', short: 'v' };
options.help = { type: 'boolean', short: 'h' };
const scoped = {
  guest: 'link',
  email: 'link',
  'password-stdin': 'link',
  local: 'logout',
  template: 'new',
  revision: 'save',
  print: 'open',
};
const initialLang = /^ms\b/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'ms' : 'en';

async function execute(command, args, opts, ui) {
  if (command === 'help') return ui.out(help(ui));
  if (!commands.has(command))
    throw new Error(
      ui.t('Unknown command. Try buma help.', 'Arahan tidak dikenali. Cuba buma help.'),
    );
  for (const [key, scope] of Object.entries(scoped)) {
    if (Object.hasOwn(opts, key) && scope !== command)
      throw new Error('--' + key + ' requires buma ' + scope);
  }
  if (
    args.length &&
    ['logout', 'status', 'projects', 'files', 'check', 'history'].includes(command)
  )
    throw new Error('Usage: buma ' + command);
  if (command === 'link') return connect(args, opts, ui);
  if (command === 'logout') return logout(opts.local, ui);
  const record = await readSession();
  if (command === 'open') {
    if (args.length > 1) throw new Error('buma open [preview|connections|dashboard]');
    return openStudio(record, args[0], opts, ui);
  }
  if (!record)
    throw new Error(
      ui.t(
        'Run buma link to sign in to local Studio.',
        'Jalankan buma link untuk log masuk ke Studio tempatan.',
      ),
    );
  const ctx = await account(record, ui.lang);
  return projectCommand({ ...ctx, record, ui }, command, args, opts);
}

async function welcome(ui) {
  let project = '',
    connection = '';
  try {
    const record = await readSession();
    if (record) {
      const { info, selected } = await account(record, ui.lang);
      project = label(selected?.name);
      connection = modelLabel(info, selected) || new URL(record.origin).host;
    }
  } catch (err) {
    ui.error(err);
  }
  console.log('\n' + banner({ ...ui, version: pkg.version, project, connection }) + '\n');
}

// Chat is text, never a shell command. Slash commands reuse the same handlers
// as one-shot invocations. Quotes on ordinary prompts are intentionally kept.
async function interactive(ui) {
  ui.cmd = '/';
  await welcome(ui);
  ui.out(
    ui.t(
      'Ask a question or use /help. /exit to quit.',
      'Taip soalan atau /help. /exit untuk keluar.',
    ),
  );
  ui.out(
    ui.t(
      'AI receives saved project context and may use credits.',
      'AI menerima konteks projek tersimpan dan mungkin menggunakan kredit.',
    ),
  );
  while (true) {
    let line;
    try {
      line = (await question('\n' + mark(ui) + '  ')).trim();
    } catch {
      return;
    }
    if (!line) continue;
    if (/^buma\s+/i.test(line)) line = '/' + line.replace(/^buma\s+/i, '');
    if (['/exit', '/quit'].includes(line)) return;
    try {
      if (!line.startsWith('/')) {
        await execute('ask', [line], {}, ui);
        continue;
      }
      const [, command, rest = ''] = line.match(/^\/(\S*)(?:\s+([\s\S]*))?$/);
      if (['ask', 'build', 'plan', 'review'].includes(command)) {
        await execute(command, [rest], {}, ui);
        continue;
      }
      const words = (rest.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((s) =>
        s.replace(/^(['"])(.*)\1$/, '$2'),
      );
      const { values, positionals } = parseArgs({ args: words, options, allowPositionals: true });
      if (command === 'save' || values['password-stdin'])
        throw new Error('Run this command outside the interactive shell with piped input.');
      await execute(command, positionals, values, ui);
    } catch (err) {
      ui.error(err);
    }
  }
}

let ui = terminal(initialLang, {});
try {
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const [command, ...args] = positionals;
  const lang = values.lang ?? initialLang;
  if (!['ms', 'en'].includes(lang)) throw new Error('Use --lang en or --lang ms.');
  ui = terminal(lang, values);
  if (values.version) ui.out(pkg.version);
  else if (values.help || command === 'help' || (!command && !process.stdin.isTTY)) {
    console.log(banner({ ...ui, version: pkg.version }) + '\n');
    ui.out(help(ui));
  } else if (!command) await interactive(ui);
  else await execute(command, args, values, ui);
} catch (err) {
  ui.error(err);
  process.exitCode = 1;
}
