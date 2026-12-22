#!/usr/bin/env node
import { motion } from '../src/motion.mjs';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { readSession } from '../src/studio.mjs';
import { account, connect, logout, openStudio } from '../src/account.mjs';
import { projectCommand } from '../src/project.mjs';
import { isClear, navigation, chooseMode, studioAction } from '../src/menu.mjs';
import { developer, developerHelp } from '../src/developer.mjs';
import { mark } from '../src/mascot.mjs';
import { terminal, question, clearScreen, help } from '../src/terminal.mjs';

const commands = new Set(
  'link logout open status connections projects templates deploy use new files read save check history ask build plan review diff approve discard stop undo export'.split(
    ' ',
  ),
);
const typed = {
  lang: 'string',
  all: 'boolean',
  ascii: 'boolean',
  'no-color': 'boolean',
  'no-motion': 'boolean',
  local: 'boolean',
  guest: 'boolean',
  email: 'string',
  'password-stdin': 'boolean',
  template: 'string',
  revision: 'string',
  print: 'boolean',
  provider: 'string',
  model: 'string',
  image: 'string',
  resume: 'boolean',
  session: 'string',
  'read-only': 'boolean',
  'no-save': 'boolean',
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

function linkHint(ui) {
  if (ui.cmd === '/')
    return ui.t('Choose 1 to sign in to Studio.', 'Pilih 1 untuk log masuk ke Studio.');
  return ui.t(
    `Type ${ui.cmd}link to sign in to Studio or ${ui.cmd}link <URL> to select a project.`,
    `Taip ${ui.cmd}link untuk log masuk ke Studio atau ${ui.cmd}link <URL> untuk pilih projek.`,
  );
}

async function execute(command, args, opts, ui, expectedRun) {
  if (command === 'preview') {
    if (args.length) throw new Error('buma preview [--print]');
    command = 'open';
    args = ['preview'];
  }
  if (command === 'help') return ui.out(help(ui, opts.all || args[0] === 'all'));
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
    ['logout', 'status', 'projects', 'files', 'check', 'history', 'templates', 'deploy'].includes(
      command,
    )
  )
    throw new Error('Usage: buma ' + command);
  if (command === 'link') return connect(args, opts, ui);
  if (command === 'logout') return logout(opts.local, ui);
  if (command === 'templates') ui.out('blank  shop  corporate  sales  membership  system');
  const record = await readSession();
  if (command === 'open') {
    if (args.length > 1) throw new Error('buma open [preview|connections|dashboard]');
    return openStudio(record, args[0], opts, ui);
  }
  if (!record && command === 'templates') return;
  if (!record) throw new Error(linkHint(ui));
  const ctx = await account(record, ui.lang);
  if (
    ['templates', 'deploy'].includes(command) ||
    (command === 'new' && opts.template?.startsWith('saved:'))
  )
    return studioAction({ ...ctx, record, ui }, command, args, opts);
  return projectCommand({ ...ctx, record, ui, expectedRun }, command, args, opts);
}

// Consent is for this interactive session only. Ask before even reading the saved login.
async function allowSession(ui, fixedLanguage) {
  const { t } = ui;
  const prompt = [
    t(
      'Buma will read your saved session and contact local Studio.',
      'Buma akan membaca sesi tersimpan dan menghubungi Studio tempatan.',
    ),
    t(
      'AI requests send project context and may use credits.',
      'Permintaan AI menghantar konteks projek dan mungkin menggunakan kredit.',
    ),
    t(
      fixedLanguage
        ? 'Allow this session? [y/N] '
        : 'Allow this session? y = English, ya = Bahasa Melayu. [y/N] ',
      'Benarkan untuk sesi ini? Taip ya. [y/T] ',
    ),
  ].join('\n');
  try {
    const answer = (await question(prompt)).trim().toLowerCase();
    return /^(y|ya|yes)$/.test(answer) && answer;
  } catch (err) {
    if (err.message === 'Cancelled.') return false;
    throw err;
  }
}

async function interactive(ui, opts) {
  const answer = await allowSession(ui, opts.lang);
  if (!answer) {
    ui.out(ui.t('Session cancelled.', 'Sesi dibatalkan.'));
    return;
  }
  if (answer === 'ya' && !opts.lang) ui = terminal('ms', opts);
  ui.cmd = '/';
  const menu = await motion.run(ui, 'studio', () => navigation(ui, pkg.version, execute));
  while (true) {
    let line;
    try {
      line = (await question('\n' + mark(ui) + '  ', false, { ui, mode: 'studio' })).trim();
    } catch {
      return;
    }
    if (isClear(line)) {
      menu.clear();
      continue;
    }
    if (/^buma\s+/i.test(line)) line = '/' + line.replace(/^buma\s+/i, '');
    if (/^(?:0|\/?(?:quit|exit|keluar))$/i.test(line)) return;
    try {
      if (!line || /^(?:\?|\/?(?:menu|help|bantuan))$/i.test(line)) {
        await menu.handle('menu');
        if (/help|bantuan/i.test(line))
          ui.out(ui.t('All commands: /help all', 'Semua arahan: /help all'));
        continue;
      }
      if (/^\d+$/.test(line)) {
        await menu.handle(line);
        continue;
      }
      if (/^(?:\/?help all|\/commands)$/i.test(line)) {
        ui.out(help(ui, true));
        continue;
      }
      if (/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(line)) {
        await menu.handle('link', [line]);
        continue;
      }
      if (!line.startsWith('/')) {
        await menu.handle('ask', [line]);
        continue;
      }
      const [, command, rest = ''] = line.match(/^\/(\S*)(?:\s+([\s\S]*))?$/);
      if (['ask', 'build', 'plan', 'review'].includes(command)) {
        await menu.handle(command, rest ? [rest] : []);
        continue;
      }
      const words = (rest.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((s) =>
        s.replace(/^(['"])(.*)\1$/, '$2'),
      );
      const { values, positionals } = parseArgs({ args: words, options, allowPositionals: true });
      if (command === 'save' || values['password-stdin'])
        throw new Error('Run this command outside the interactive shell with piped input.');
      await menu.handle(command, positionals, values);
    } catch (err) {
      ui.error(err);
    }
  }
}

let ui = terminal(initialLang, {});
try {
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const explicitStudio = positionals[0] === 'studio';
  if (explicitStudio) positionals.shift();
  const [command, ...args] = positionals;
  const lang = values.lang ?? initialLang;
  if (!['ms', 'en'].includes(lang)) throw new Error('Use --lang en or --lang ms.');
  ui = terminal(lang, values);
  const reset = command && isClear(command) && !args.length;
  if (values.version) ui.out(pkg.version);
  else if (!explicitStudio && command === 'dev') {
    if (values.help) ui.out(developerHelp(ui));
    else await developer(ui, values, args, pkg.version);
  } else if (values.help || command === 'help' || ((!command || reset) && !process.stdin.isTTY)) {
    console.log(mark(ui) + '  Buma CLI  v' + pkg.version + '\n');
    ui.out(help(ui, values.all || args[0] === 'all'));
  } else if (!command || reset) {
    if (reset) clearScreen();
    const mode = explicitStudio ? 'studio' : await chooseMode(ui, pkg.version);
    if (mode === 'studio') await interactive(ui, values);
    if (mode === 'dev') await developer(ui, values, [], pkg.version);
  } else await motion.run(ui, command, () => execute(command, args, values, ui));
} catch (err) {
  if (err.message === 'Cancelled.') ui.out(ui.t('Session cancelled.', 'Sesi dibatalkan.'));
  else {
    ui.error(err);
    process.exitCode = 1;
  }
}
