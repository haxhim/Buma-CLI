import { motion } from './motion.mjs';
import { readSession, defaultOrigin, id, saveSession } from './studio.mjs';
import { account, modelLabel, resolveItem } from './account.mjs';
import { banner, mark } from './mascot.mjs';
import { question, label, clearScreen } from './terminal.mjs';

export const isClear = (line) => /^(?:buma\s+|\/)?(?:clear|cls)$/i.test(line.trim());
const back = Symbol('menu');
const reset = Symbol('clear');

export async function studioAction({ api, selected, record, ui }, command, args, opts) {
  if (command === 'templates' || command === 'new') {
    const { templates } = await api.get('templates');
    if (command === 'templates') {
      for (const item of templates) ui.out('saved:' + id(item.id), label(item.name));
      return;
    }
    const item = resolveItem(templates, opts.template.slice(6));
    const name = args.join(' ').trim() || item.name;
    const result = await api.post('templates/' + id(item.id) + '/create', { name, deploy: false });
    await saveSession({ ...record, project: id(result.id) });
    ui.out(ui.t('Created', 'Projek baharu'), label(name));
    return;
  }
  if (command !== 'deploy') throw new Error('Unknown Studio action.');
  if (!selected) throw new Error(ui.t('Select a project first.', 'Pilih projek dahulu.'));
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new Error('Deploy requires interactive confirmation.');
  const route = 'projects/' + id(selected.id);
  const { project } = await api.get(route);
  if (project.id !== selected.id || !Number.isSafeInteger(project.revision))
    throw new Error('Unexpected Studio revision.');
  const target = label(project.name) + ' (r' + project.revision + ') ' + record.origin;
  const answer = await question(
    ui.t('Publish ', 'Terbitkan ') + target + ui.t('? [y/N] ', '? [y/T] '),
  );
  if (!/^(y|yes|ya)$/i.test(answer.trim())) return;
  const { deployment } = await api.post(route + '/deployment', { revision: project.revision });
  ui.out(record.origin + '/apps/' + id(deployment.id) + '/');
}

export async function chooseMode(ui, version) {
  const { out, t } = ui;
  for (;;) {
    ui.raw('\n' + mark(ui) + '  Buma CLI  v' + version + '\n');
    out(
      t(
        '1  Studio Mode       Saved Studio projects',
        '1  Mod Studio       Projek tersimpan di Studio',
      ),
    );
    out(
      t('2  Developer Mode    Files in this folder', '2  Mod Pembangun    Fail dalam folder ini'),
    );
    out(t('0  Exit', '0  Keluar'));
    const choice = (await question(t('\nMode / Mod  ', '\nMod  '), false, { ui, mode: 'start' }))
      .trim()
      .toLowerCase();
    if (['0', 'exit', 'quit', 'keluar', '/exit'].includes(choice)) return;
    if (['1', 'studio', '/studio'].includes(choice)) return 'studio';
    if (['2', 'dev', 'developer', 'pembangun', '/dev'].includes(choice)) return 'dev';
    if (isClear(choice)) clearScreen();
    else out(t('Pick 1 or 2.', 'Pilih 1 atau 2.'));
  }
}

async function input(prompt) {
  const answer = (await question(prompt)).trim();
  if (isClear(answer)) throw reset;
  if (/^(?:0|\/?menu|\/?cancel|batal)$/i.test(answer)) throw back;
  return answer;
}

function list(ui, labels) {
  for (const [index, text] of labels.entries()) ui.out('  ' + (index + 1) + '  ' + text);
}

async function pick(ui, title, labels, firstByDefault = false) {
  if (!labels.length)
    throw new Error(
      ui.t('No projects yet. Create one first.', 'Belum ada projek. Cipta projek dahulu.'),
    );
  ui.out('\n' + title);
  list(ui, labels);
  ui.out('  0  ' + ui.t('Back', 'Kembali'));
  while (true) {
    const value = await input(
      firstByDefault ? ui.t('Number [1]  ', 'Nombor [1]  ') : ui.t('Number  ', 'Nombor  '),
    );
    if (!value) {
      if (firstByDefault) return 0;
      throw back;
    }
    if (/^\d+$/.test(value) && labels[Number(value) - 1] !== undefined) return Number(value) - 1;
    ui.out(ui.t('Choose a number from the list.', 'Pilih nombor dalam senarai.'));
  }
}

async function current(ui) {
  const record = await readSession();
  if (!record) return {};
  try {
    return { record, ...(await account(record, ui.lang)) };
  } catch (err) {
    if (err.status === 401) return { expired: true, origin: record.origin };
    return { unavailable: err, origin: record.origin };
  }
}

function home(ui, state, version, full) {
  const { out, t } = ui;
  const { info, selected, record, expired, unavailable } = state;
  const model = modelLabel(info, selected);
  if (full) {
    const connection = record ? model || new URL(record.origin).host : '';
    ui.raw(
      '\n' +
        banner({
          ...ui,
          columns: process.stdout.columns || ui.columns,
          version,
          project: label(selected?.name),
          connection,
        }) +
        '\n',
    );
  } else if (selected) out('\n' + t('Project', 'Projek') + ' · ' + label(selected.name));

  const items = [];
  function add(name, en, ms) {
    items.push([name, t(en, ms)]);
  }
  if (unavailable) {
    ui.error(unavailable);
    add('menu', 'Try again', 'Cuba lagi');
  } else if (!info) {
    if (expired)
      out(t('Your session has ended. Please sign in again.', 'Sesi tamat. Sila log masuk semula.'));
    add('signin', 'Sign in to Studio', 'Log masuk ke Studio');
    add('guest', 'Try as a guest (separate projects)', 'Cuba sebagai tetamu (projek berasingan)');
  } else {
    const guest = info.user.role === 'guest';
    const provider = info.connections?.find((item) => item.id === info.preferredConnection);
    const ready =
      model &&
      !(
        info.personalAI &&
        !selected?.assignment &&
        provider?.kind === 'chatgpt' &&
        provider.status !== 'linked'
      );
    if (selected && ready) {
      out(
        t(
          'Type a question, like "What does this project do?"',
          'Terus tanya, contohnya "Apa fungsi projek ini?"',
        ),
      );
      add('build', 'Edit project with AI', 'Ubah projek dengan AI');
    } else if (selected && !guest && info.enabled && info.personalAI && !selected.assignment) {
      add('setup', 'Connect AI in Studio', 'Sambungkan AI di Studio');
    } else if (selected && !ready) {
      out(
        guest
          ? t(
              'Guest projects are separate. Sign in to share projects with Studio.',
              'Projek tetamu berasingan. Log masuk untuk berkongsi projek dengan Studio.',
            )
          : t('AI is unavailable for this project.', 'AI belum tersedia untuk projek ini.'),
      );
    }
    if (selected && !guest) add('open', 'Open project in Studio', 'Buka projek di Studio');
    if (info.projects.length)
      add(
        'projects',
        selected ? 'Switch project' : 'Choose a project',
        selected ? 'Tukar projek' : 'Pilih projek',
      );
    add('new', 'Create a project', 'Cipta projek');
    if (selected && ready) add('changes', 'Review AI changes', 'Semak perubahan AI');
    if (selected && !guest) add('preview', 'Preview the app', 'Lihat pratonton aplikasi');
    if (guest) add('signout', 'Leave guest mode', 'Keluar daripada mod tetamu');
  }
  list(
    ui,
    items.map(([, text]) => text),
  );
  out('  0  ' + t('Exit', 'Keluar'));
  out(
    '\n' +
      t(
        'Pick a number  ·  / for commands  ·  clear to return here',
        'Taip nombor  ·  / untuk arahan  ·  clear untuk kembali',
      ),
  );
  return items.map(([key]) => key);
}

// The current screen is a snapshot. A clear only redraws this snapshot; it
// never sends chat text or replays a previous action.
export async function navigation(ui, version, execute) {
  let state, actions;
  const { t, out } = ui;
  async function refresh(full = false) {
    state = await current(ui);
    actions = home(ui, state, version, full);
  }
  function clear() {
    clearScreen();
    actions = home(ui, state, version, true);
  }

  async function guided(command, args, opts) {
    if (command === 'menu') return refresh();
    if (command === 'signin' || command === 'guest') {
      const url = await input(
        t('Studio URL', 'Alamat Studio') + ' [Enter = ' + (state.origin || defaultOrigin) + ']  ',
      );
      await execute('link', url ? [url] : [], { guest: command === 'guest' }, ui);
      return refresh();
    }
    if (command === 'signout') {
      const answer = await input(
        t(
          'Guest access will end. Export your work first. Leave? [y/N] ',
          'Akses tetamu akan tamat. Eksport kerja dahulu. Keluar? [y/T] ',
        ),
      );
      if (!/^(yes|ya|y)$/i.test(answer)) throw back;
      command = 'logout';
    }
    if (command === 'setup') {
      await execute('open', ['connections'], {}, ui);
      await input(
        t(
          'After connecting AI in Studio, press Enter. ',
          'Selepas menyambungkan AI di Studio, tekan Enter. ',
        ),
      );
      return refresh();
    }
    if (
      !state.info &&
      ['projects', 'use', 'new', 'build', 'plan', 'review', 'ask'].includes(command)
    ) {
      if (state.unavailable) return refresh();
      out(t('Choose 1 to sign in to Studio.', 'Pilih 1 untuk log masuk ke Studio.'));
      return;
    }
    if (command === 'projects' || (command === 'use' && !args.length)) {
      const snapshot = await current(ui);
      if (!snapshot.info) return refresh();
      const { projects } = snapshot.info;
      const index = await pick(
        ui,
        t('Choose a project', 'Pilih projek'),
        projects.map((p) => label(p.name) + (p.id === snapshot.selected?.id ? ' *' : '')),
      );
      command = 'use';
      args = [projects[index].id];
    }
    if (command === 'new' && !args.length) {
      const name = await input(t('Project name  ', 'Nama projek  '));
      if (!name) throw back;
      args = [name];
      if (!opts.template) {
        const templates = [
          ['blank', 'Blank project', 'Projek kosong'],
          ['shop', 'Online store', 'Kedai dalam talian'],
          ['corporate', 'Company website', 'Laman syarikat'],
          ['sales', 'Sales page', 'Halaman jualan'],
          ['membership', 'Member portal', 'Portal ahli'],
          ['system', 'Web application', 'Aplikasi web'],
        ];
        const index = await pick(
          ui,
          t('Choose a template', 'Pilih templat'),
          templates.map(([, en, ms]) => t(en, ms)),
          true,
        );
        opts = { ...opts, template: templates[index][0] };
      }
    }
    if (['ask', 'build', 'plan', 'review'].includes(command) && !args.length) {
      const prompt = await input(
        command === 'build'
          ? t('What would you like to change?  ', 'Apa yang nak diubah?  ')
          : t('Your question  ', 'Soalan anda  '),
      );
      if (!prompt) throw back;
      args = [prompt];
    }
    if (command === 'changes') command = 'diff';
    const result = await execute(command, args, opts, ui);
    if (['link', 'logout', 'new', 'use', 'connections'].includes(command)) return refresh();
    if (result?.state === 'approval' && (command !== 'diff' || !args.length)) {
      if (command !== 'diff') {
        const action = await pick(ui, t('Review the suggestion', 'Semak cadangan'), [
          t('Show changes', 'Lihat perubahan'),
          t('Reject suggestion', 'Tolak cadangan'),
        ]);
        if (action === 1) return execute('discard', [result.id], {}, ui);
        await execute('diff', [], {}, ui, result.id);
      }
      const next = await pick(ui, t('Save these changes?', 'Simpan perubahan ini?'), [
        t('Save', 'Simpan'),
        t('Reject', 'Tolak'),
      ]);
      await execute(next === 0 ? 'approve' : 'discard', [result.id], {}, ui);
      return refresh();
    }
  }
  await refresh(true);
  return {
    clear,
    async handle(command, args = [], opts = {}) {
      if (/^\d+$/.test(command)) {
        command = actions[Number(command) - 1];
        if (!command) {
          out(t('Choose a number from the menu.', 'Pilih nombor dalam menu.'));
          return;
        }
      }
      try {
        await motion.run(ui, command, () => guided(command, args, opts));
      } catch (err) {
        if (err === reset) return clear();
        if (err === back || err?.message === 'Cancelled.') return refresh();
        if (err.status === 401) return refresh();
        throw err;
      }
    },
  };
}
