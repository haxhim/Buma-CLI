import {
  defaultOrigin,
  id,
  readSession,
  saveSession,
  forget,
  studio,
  studioLink,
} from './studio.mjs';
import { label, launch, piped, question } from './terminal.mjs';

export function resolveItem(items, search) {
  const exact = items.find((item) => item.id === search);
  if (exact) return exact;
  const matches = items.filter(
    (x) =>
      x.name?.toLowerCase() === search.toLowerCase() ||
      (search.length >= 6 && x.id.startsWith(search)),
  );
  if (matches.length !== 1)
    throw new Error(
      matches.length ? 'Ambiguous name. Use the full ID.' : 'No match. Check the name or ID.',
    );
  return matches[0];
}

export function modelLabel(info, project) {
  if (!info?.enabled) return '';
  if (info.personalAI && !project?.assignment && info.preferredConnection) {
    const c = info.connections.find((c) => c.id === info.preferredConnection);
    return c
      ? label(
          c.kind +
            ' / ' +
            (c.modelName || c.model) +
            (c.status && c.status !== 'linked' ? ' (' + c.status + ')' : ''),
        )
      : '';
  }
  return info.configured && info.user.role !== 'guest' ? label(info.models?.[0]) : '';
}

export async function connect(args, opts, ui) {
  const { lang, t, out } = ui;
  if (args.length > 1 || (opts.guest && (opts.email || opts['password-stdin'])))
    throw new Error('buma link [URL] [--guest | --email EMAIL --password-stdin]');
  const old = await readSession();
  const { origin, project } = studioLink(args[0] || old?.origin || defaultOrigin);
  if (old && origin !== old.origin)
    throw new Error('Run buma logout before changing Studio hosts.');
  if (opts.guest && project) throw new Error('A new guest cannot access an existing project.');
  let record = old;
  if (old) {
    const active = await studio(old, lang).get('auth/session');
    if (!active.user) record = null;
    else if (opts.guest || opts.email || opts['password-stdin'])
      throw new Error('Already linked. Run buma logout before signing in again.');
  }
  if (!record) {
    const client = studio({ origin }, lang);
    const probe = await client.get('auth/session');
    if (probe.hosted !== false || probe.user !== null)
      throw new Error('Expected a local BuatanMalaysia AI Studio.');
    const data = {};
    if (!opts.guest) {
      ui.note('BuatanMalaysia AI Studio  ' + origin);
      data.email = (opts.email || (await question(t('Studio email: ', 'E-mel Studio: ')))).trim();
      if (!data.email) throw new Error('Enter a Studio email.');
      data.password = opts['password-stdin']
        ? (await piped(200)).replace(/\r?\n$/, '')
        : await question(t('Studio password: ', 'Kata laluan Studio: '), true);
      if (!data.password || data.password.length > 200)
        throw new Error('Enter the Studio password.');
    }
    const session = await client.post(opts.guest ? 'auth/guest' : 'auth/login', data, {
      login: true,
    });
    const info = await studio({ origin, session }, lang).get('auth/session');
    record = { origin, session, owner: id(info.user.id), project: null };
    await saveSession(record);
  }
  const { info } = await account(record, lang);
  if (project) {
    if (!info.projects.some((p) => p.id === project))
      throw new Error(
        t('This project is unavailable for this account.', 'Projek ini tiada dalam akaun ini.'),
      );
    await saveSession({ ...record, project });
  }
  out(t('Linked to', 'Disambungkan ke'), origin, '·', label(info.user.name));
  if (info.user.role === 'guest')
    out(
      t(
        'CLI guest only. Browser guests have a separate workspace.',
        'Tetamu CLI sahaja. Ruang tetamu pelayar berasingan.',
      ),
    );
  if (project) out('→', label(info.projects.find((p) => p.id === project).name));
  else if (ui.cmd !== '/')
    out(t('Next', 'Seterusnya'), ui.cmd + 'projects  ·  ' + ui.cmd + 'use <id>');
}

export async function account(record, lang) {
  const api = studio(record, lang);
  const info = await api.get('overview');
  if (info.user?.id !== record.owner || info.hosted)
    throw new Error('Studio identity changed. Run buma logout --local.');
  return { api, info, selected: info.projects.find((p) => p.id === record.project) };
}

export async function logout(local, ui) {
  if (!local) {
    const record = await readSession();
    if (record) {
      try {
        await studio(record, ui.lang).post('auth/logout');
      } catch (e) {
        if (e.status !== 401)
          throw new Error(e.message + ' To only remove local access, run buma logout --local.');
      }
    }
  }
  await forget();
  ui.out(
    local
      ? ui.t('Local session removed.', 'Sesi tempatan dipadam.')
      : ui.t('Signed out.', 'Log keluar berjaya.'),
  );
}

export async function openStudio(record, arg, opts, ui) {
  if (arg && !['connections', 'preview', 'dashboard'].includes(arg))
    throw new Error('buma open [preview|connections|dashboard] [--print]');
  const origin = record?.origin || defaultOrigin;
  const route =
    arg === 'connections' || arg === 'dashboard'
      ? arg
      : arg === 'preview'
        ? 'preview'
        : record?.project
          ? 'project'
          : 'dashboard';
  const needsProject = ['project', 'preview'].includes(route);
  if (needsProject && !record?.project) throw new Error('Select a project with buma use.');
  if (record && !opts.print) {
    const { info } = await account(record, ui.lang);
    if (info.user.role === 'guest' && route !== 'dashboard')
      throw new Error(
        'Your CLI guest is separate. Link the same Studio account in both apps to open shared projects.',
      );
  }
  const url = origin + '/#/' + route + (needsProject ? '/' + id(record.project) : '');
  ui.out(url);
  if (!opts.print) await launch(url);
}
