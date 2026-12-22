import { writeFile } from 'node:fs/promises';
import { saveSession, id, studioLink } from './studio.mjs';
import { modelLabel, resolveItem } from './account.mjs';
import { label, piped } from './terminal.mjs';
import { assistant } from './assistant.mjs';

async function select(record, args, info, ui) {
  const text = args.join(' ');
  if (!text) throw new Error('buma use <name|id|URL>');
  let search = text;
  if (/^https?:/i.test(text)) {
    const { origin, project } = studioLink(text);
    if (origin !== record.origin || !project)
      throw new Error('Paste a project URL from the linked Studio.');
    search = project;
  }
  const item = resolveItem(info.projects, search);
  await saveSession({ ...record, project: id(item.id) });
  if (ui.cmd !== '/') ui.out('→', label(item.name), item.id, 'r' + item.revision);
}

async function connections(api, info, args, ui) {
  if (!args.length) {
    if (!info.connections.length)
      ui.out(
        ui.t('No saved personal connections.', 'Tiada sambungan peribadi tersimpan.'),
        'buma open connections',
      );
    for (const c of info.connections)
      ui.out(c.id === info.preferredConnection ? '*' : ' ', c.id, c.kind, c.model, c.status || '');
    if (info.configured && info.user.role !== 'guest')
      ui.out(info.preferredConnection ? ' ' : '*', 'workspace', info.models?.[0]);
    return;
  }
  if (args.length !== 1) throw new Error('buma connections [id|workspace]');
  const connectionId =
    args[0] === 'workspace' ? null : id(resolveItem(info.connections, args[0]).id);
  await api.put('connections/default', { connectionId });
  ui.out(ui.t('Studio default updated.', 'Sambungan lalai Studio dikemas kini.'));
}

export async function projectCommand(ctx, command, args, opts) {
  const { api, record, ui, info, selected } = ctx;
  const { out, t } = ui;
  switch (command) {
    case 'status': {
      out(record.origin, '·', label(info.user.name), '·', info.user.role);
      out(
        t('Project', 'Projek'),
        selected ? label(selected.name) + '  r' + selected.revision + '  ' + selected.id : '—',
      );
      out('AI', modelLabel(info, selected) || '—');
      return;
    }
    case 'connections':
      return connections(api, info, args, ui);
    case 'projects':
      if (!info.projects.length) out(t('No projects.', 'Tiada projek.'), 'buma new <name>');
      for (const p of info.projects)
        out(record.project === p.id ? '*' : ' ', p.id, 'r' + p.revision, label(p.name));
      return;
    case 'use':
      return select(record, args, info, ui);
    case 'new': {
      const name = args.join(' ').trim();
      if (!name)
        throw new Error(
          'buma new <name> [--template blank|membership|corporate|sales|shop|system]',
        );
      const created = await api.post('projects', { name, template: opts.template || 'blank' });
      await saveSession({ ...record, project: id(created.id) });
      if (ui.cmd !== '/') out(t('Created', 'Projek baharu'), label(name), created.id);
      return;
    }
  }
  if (!selected && ui.cmd === '/')
    throw new Error(
      t('Choose a project from the menu first.', 'Pilih projek daripada menu dahulu.'),
    );
  if (!selected)
    throw new Error(
      t(
        'Select a project: buma projects, then buma use <id>.',
        'Pilih projek melalui buma projects dan buma use <id>.',
      ),
    );
  const path = 'projects/' + id(selected.id);
  const name = args.join(' ');
  if (command === 'export') {
    if (!name.toLowerCase().endsWith('.zip')) throw new Error('buma export <file.zip>');
    const bytes = await api.get(path + '/export', { zip: true });
    await writeFile(name, bytes, { flag: 'wx', mode: 0o600 });
    out(name, bytes.length, 'bytes');
    return;
  }
  const { project, runs } = await api.get(path);
  if (project.id !== selected.id) throw new Error('Unexpected Studio project.');
  const files = project.files;
  switch (command) {
    case 'files':
      out(label(project.name), '· r' + project.revision);
      for (const file of Object.keys(files).sort()) out(file);
      return;
    case 'read':
    case 'save':
      if (!name || !Object.hasOwn(files, name) || !/\.(html|css|js|json|txt|md|sql)$/.test(name))
        throw new Error('Choose a text file from buma files.');
      if (command === 'read') {
        if (process.stdout.isTTY) out(files[name]);
        else process.stdout.write(files[name]);
        return;
      }
      if (!/^[0-9]+$/.test(opts.revision ?? ''))
        throw new Error('buma save <path> --revision N < file');
      if (project.revision !== Number(opts.revision))
        throw new Error('Revision conflict. Check buma files and buma read.');
      if (runs.some((r) => ['queued', 'running', 'approval'].includes(r.state)))
        throw new Error('Finish the pending request before saving.');
      {
        const text = await piped(100000);
        if (!text.length) throw new Error('Empty input. The saved file was left intact.');
        if (text === files[name]) {
          out(t('No changes.', 'Tiada perubahan.'));
          return;
        }
        const result = await api.patch(path, {
          revision: project.revision,
          files: { ...files, [name]: text },
        });
        out(name, 'r' + result.revision);
      }
      return;
    case 'check': {
      const report = await api.post(path + '/check', { files });
      for (const d of report.diagnostics) out(d.path + ':' + d.line + ':' + d.column, d.message);
      out(report.checked, t('files checked', 'fail disemak'));
      if (!report.ok) throw new Error(t('Check failed.', 'Semakan gagal.'));
      return;
    }
    default:
      return assistant({ ...ctx, path, project, runs }, command, args);
  }
}
