import { id } from './studio.mjs';
import { label, clean } from './terminal.mjs';
import { lineDiff } from './line-diff.mjs';
import { resolveItem } from './account.mjs';

// Resolve on every request. In particular, never substitute an API provider
// for an unavailable ChatGPT selection.
export function requestFor(info, project, command, prompt) {
  if (!prompt.trim() || prompt.length > 8000)
    throw new Error('Enter a prompt of 1–8000 characters.');
  if (!info.enabled) throw new Error('AI access is paused in Studio.');
  const ask = command === 'ask';
  const mode = ask ? (project.modes.includes('learning') ? 'learning' : 'assessment') : 'developer';
  if (!project.modes.includes(mode))
    throw new Error('This action is restricted by the project policy.');
  const connectionId = info.personalAI && !project.assignment ? info.preferredConnection : null;
  let model;
  if (connectionId) {
    const c = info.connections.find((c) => c.id === connectionId);
    if (!c || !c.model || (c.kind === 'chatgpt' && c.status !== 'linked'))
      throw new Error('Reconnect the selected AI in Studio: buma open connections');
    model = c.model;
  } else {
    if (info.user.role === 'guest' || !info.configured || !info.models?.length)
      throw new Error('Select an AI connection in Studio: buma open connections');
    model = info.models[0];
  }
  return {
    mode,
    workflow: ask ? 'build' : command,
    revision: project.revision,
    prompt,
    model,
    connectionId: connectionId || null,
  };
}

const pending = (run) => ['queued', 'running', 'approval'].includes(run.state);

function summary(ui, run) {
  if (ui.cmd === '/') {
    if (run.message) ui.out(run.message);
    if (run.state === 'approval')
      ui.out(ui.t('Proposed files', 'Fail dicadangkan'), Object.keys(run.changes).join(', '));
    else if (['running', 'queued'].includes(run.state))
      ui.out(ui.t('Still working.', 'Masih diproses.'), '/stop ' + run.id);
    if (run.canUndo) ui.out('/undo ' + run.id);
    return;
  }
  ui.out(
    run.id,
    '·',
    run.state,
    '·',
    run.mode === 'developer' ? run.workflow : run.mode,
    '·',
    label(run.model),
    '· r' + run.revision,
  );
  if (run.message) ui.out(run.message);
  if (run.state === 'approval') {
    ui.out(...Object.keys(run.changes));
    ui.out(
      ui.cmd +
        'diff   |   ' +
        ui.cmd +
        'approve ' +
        run.id +
        '   |   ' +
        ui.cmd +
        'discard ' +
        run.id,
    );
  } else if (run.canUndo) ui.out(ui.cmd + 'undo ' + run.id);
}

async function instruct(ctx, command, prompt) {
  const { api, info, ui, project, path, runs } = ctx;
  const active = runs.find(pending);
  if (active) {
    summary(ui, active);
    if (ui.cmd === '/' && active.state === 'approval') return active;
    throw new Error(
      ui.t('Finish the current request first.', 'Selesaikan permintaan semasa dahulu.'),
    );
  }
  const body = requestFor(info, project, command, prompt);
  if (ui.cmd !== '/') ui.note(label(project.name) + ' · ' + label(body.model) + ' · ' + command);
  const run = await api.post(path + '/runs', body);
  const url = path + '/runs/' + id(run.id);
  ui.note(
    ui.t('Working', 'Sedang memproses') +
      (ui.cmd === '/' ? '' : '  ' + run.id) +
      '   Ctrl+C ' +
      ui.t('to stop', 'untuk berhenti'),
  );
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  try {
    await api.post(url + '/execute', {}, { signal: controller.signal });
  } catch (e) {
    if (!controller.signal.aborted) throw e;
    await api.post(url + '/stop');
    throw new Error(ui.t('Request stopped.', 'Permintaan dihentikan.'));
  } finally {
    process.off('SIGINT', cancel);
  }
  const result = (await api.get(path)).runs.find((r) => r.id === run.id);
  if (!result) throw new Error('Check buma history for this request.');
  summary(ui, result);
  if (['failed', 'stopped'].includes(result.state))
    throw new Error(ui.t('Request did not complete.', 'Permintaan tidak selesai.'));
  return result;
}

function diff(ui, project, run, name) {
  if (!run)
    throw new Error(ui.t('No edits awaiting approval.', 'Tiada perubahan menunggu kelulusan.'));
  if (project.revision !== run.revision)
    throw new Error('Stale proposal. Discard it and retry on the latest revision.');
  const files = Object.keys(run.changes);
  if (name && !files.includes(name)) throw new Error('Select a proposed file.');
  if (ui.cmd !== '/') ui.out('r' + run.revision, run.id);
  for (const file of name ? [name] : files) {
    const old = project.files[file] ?? '',
      next = run.changes[file];
    const result = lineDiff(old, next);
    ui.out('\n' + file, '+' + result.added, '-' + result.removed);
    for (let page = 0; page < result.pages; page++) {
      const { rows } = page === 0 ? result : lineDiff(old, next, page);
      for (const row of rows) {
        if (row.kind === 'gap') {
          ui.out('  ... ' + row.hidden + ' ...');
          continue;
        }
        const [prefix, tint] =
          row.kind === 'add' ? ['+', 32] : row.kind === 'remove' ? ['-', 31] : [' ', 0];
        const line = prefix + ' ' + clean(row.text).replace(/\n$/, '');
        console.log(tint ? ui.paint(tint, line) : line);
      }
    }
  }
}

export async function assistant(ctx, command, args) {
  const { api, path, project, ui, runs } = ctx;
  if (['ask', 'build', 'review', 'plan'].includes(command))
    return instruct(ctx, command, args.join(' '));
  if (command === 'history') {
    if (!runs.length) ui.out(ui.t('No messages yet.', 'Belum ada mesej.'));
    for (const run of runs) {
      ui.out('\n> ' + run.prompt);
      summary(ui, run);
    }
    return;
  }
  if (command === 'diff') {
    const proposal = runs.find((r) => r.state === 'approval');
    if (ctx.expectedRun && proposal?.id !== ctx.expectedRun)
      throw new Error(
        ui.t(
          'The suggestion has changed. Review it again.',
          'Cadangan telah berubah. Semak semula.',
        ),
      );
    diff(ui, project, proposal, args.join(' '));
    return proposal;
  }
  const [token, ...paths] = args;
  if (!token || (paths.length && command !== 'approve'))
    throw new Error('buma ' + command + ' <run-id>' + (command === 'approve' ? ' [path ...]' : ''));
  const run = resolveItem(runs, token);
  if (
    command === 'undo'
      ? !run.canUndo
      : command === 'stop'
        ? !['queued', 'running'].includes(run.state)
        : run.state !== 'approval'
  )
    throw new Error('Action unavailable. Check buma history.');
  if (command === 'approve') {
    if (run.revision !== project.revision)
      throw new Error('Studio changed. Discard this proposal and ask again.');
    if (paths.some((p) => !Object.hasOwn(run.changes, p)))
      throw new Error('Unknown proposal file.');
  }
  await api.post(path + '/runs/' + id(run.id) + '/' + command, paths.length ? { paths } : {});
  if (ui.cmd === '/' && ['approve', 'discard'].includes(command))
    ui.out(
      command === 'approve'
        ? ui.t('Changes saved.', 'Perubahan disimpan.')
        : ui.t('Suggestion rejected.', 'Cadangan ditolak.'),
    );
  else ui.out(ui.ascii ? 'OK' : '✓', command, run.id);
}
