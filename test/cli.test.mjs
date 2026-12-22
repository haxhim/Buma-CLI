import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { sandbox } from '../support/cli.mjs';
import { studioLink, studio } from '../src/studio.mjs';
import { requestFor } from '../src/assistant.mjs';
import { resolveItem } from '../src/account.mjs';
import { browserCommand, label, clean } from '../src/terminal.mjs';

async function local(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port;
}

test('Studio URL parser accepts project and preview links, never arbitrary destinations', () => {
  assert.deepEqual(studioLink('http://127.0.0.1:4183/#/preview/demo-1'), {
    origin: 'http://127.0.0.1:4183',
    project: 'demo-1',
  });
  assert.equal(studioLink('http://localhost:4173/').origin, 'http://localhost:4173');
  for (const url of [
    'https://example.org',
    'http://127.0.0.1.example.org/',
    'http://user@127.0.0.1:4173/',
    'http://localhost:4173/#/project/../test',
    'file:///tmp/a',
    'http://127.0.0.1:4173/?other=1',
    'http://127.0.0.1:65537',
    'http://[::1]/#/project/%2f',
  ])
    assert.throws(() => studioLink(url));
});

test('a Studio redirect never forwards the session', async (t) => {
  let other = false;
  const target = await local(t, (_, res) => {
    other = true;
    res.end();
  });
  const origin = await local(t, (_, res) => {
    res.writeHead(302, { location: target });
    res.end();
  });
  await assert.rejects(
    studio({ origin, session: 'a'.repeat(64) }, 'ms').get('overview'),
    /redirect refused/,
  );
  assert.equal(other, false);
});

test('ambiguous project names cannot silently select the wrong project', () => {
  const projects = [
    { name: 'Store', id: 'abc123xxx' },
    { name: 'STORE', id: 'abc123yyy' },
  ];
  assert.throws(() => resolveItem(projects, 'abc123'), /Ambiguous/);
  assert.throws(() => resolveItem(projects, 'Store'), /Ambiguous/);
  assert.equal(resolveItem(projects, 'abc123x'), projects[0]);
});

test('browser launch arguments preserve one URL without a command shell', () => {
  const url = 'http://127.0.0.1:4173/#/project/abc';
  assert.deepEqual(browserCommand(url, 'darwin'), ['open', [url]]);
  assert.deepEqual(browserCommand(url, 'linux'), ['xdg-open', [url]]);
  assert.deepEqual(browserCommand(url, 'win32'), [
    'rundll32.exe',
    ['url.dll,FileProtocolHandler', url],
  ]);
  assert.equal(label('\x1b[31mTest\nABC\x1b[0m'), 'Test ABC');
  assert.equal(clean('Data\u202e\tfoo\r\nbar'), 'Data\tfoo\nbar');
});

test('assignment constraints and unavailable ChatGPT plans fail closed', () => {
  const c = { kind: 'chatgpt', id: 'plan', status: 'linked', model: 'selected-model' };
  const info = {
    enabled: true,
    personalAI: true,
    connections: [c],
    preferredConnection: 'plan',
    user: { role: 'student' },
    configured: true,
    models: ['managed'],
  };
  const p = { modes: ['developer', 'learning'], revision: 3 };
  assert.deepEqual(requestFor(info, p, 'plan', 'Explain'), {
    prompt: 'Explain',
    workflow: 'plan',
    model: c.model,
    mode: 'developer',
    connectionId: 'plan',
    revision: 3,
  });
  for (const status of ['disabled', 'signedOut', 'unreadable', 'local']) {
    c.status = status;
    assert.throws(() => requestFor(info, p, 'build', 'Edit'), /Reconnect/);
  }
  info.connections = [];
  assert.throws(() => requestFor(info, p, 'ask', 'Hi'), /Reconnect/);
  p.assignment = 'assessed';
  p.modes = ['assessment'];
  assert.throws(() => requestFor(info, p, 'build', 'Edit'), /restricted/);
  const assessment = requestFor(info, p, 'ask', 'Question');
  assert.equal(assessment.mode, 'assessment');
  assert.equal(assessment.connectionId, null);
  assert.equal(assessment.model, 'managed');
  p.modes = [];
  assert.throws(() => requestFor(info, p, 'ask', 'Hi'), /restricted/);
});

test('installed command line uses Studio sessions, shared projects and revision checks', async (t) => {
  const { home, cli } = await sandbox(t);
  const user = { name: 'Example', role: 'student', id: 'owner' };
  const cookie = 'studio_session=' + 'b'.repeat(64);
  const project = {
    id: 'demo-010',
    name: 'Demo',
    revision: 2,
    modes: ['learning', 'developer'],
    files: { 'app.js': '// hello\n' },
  };
  let run,
    loggedOut = false;
  const calls = [];
  const origin = await local(t, async (req, res) => {
    const path = req.url.slice(5),
      chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    assert.equal(req.headers.origin, origin);
    assert.equal(req.headers['x-studio-request'], '1');
    calls.push([req.method, path]);
    const send = (data, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (path === 'auth/session')
      return send({ hosted: false, user: req.headers.cookie === cookie ? user : null });
    if (path === 'auth/login') {
      assert.equal(body.password, 'secret test password');
      assert.equal(body.email, 'demo@example.test');
      res.setHeader('Set-Cookie', cookie + '; HttpOnly; Path=/; SameSite=Lax');
      return send({ ok: true });
    }
    if (req.headers.cookie !== cookie || loggedOut) return send({ error: 'Expired' }, 401);
    if (path === 'auth/logout') {
      loggedOut = true;
      return send({ ok: true });
    }
    if (path === 'overview')
      return send({
        user,
        hosted: false,
        projects: [project],
        enabled: true,
        personalAI: true,
        preferredConnection: 'conn',
        connections: [{ id: 'conn', kind: 'anthropic', model: 'fixture' }],
      });
    if (path === 'projects/demo-010' && req.method === 'PATCH') {
      assert.equal(body.revision, project.revision);
      project.files = body.files;
      return send({ revision: ++project.revision });
    }
    if (path === 'projects/demo-010') return send({ project, runs: run ? [run] : [] });
    if (path === 'projects/demo-010/runs') {
      assert.equal(body.connectionId, 'conn');
      assert.equal(body.model, 'fixture');
      assert.equal(body.workflow, 'build');
      run = {
        id: 'test-run',
        state: 'queued',
        mode: 'developer',
        workflow: 'build',
        prompt: body.prompt,
        model: body.model,
        revision: project.revision,
      };
      return send({ id: run.id }, 201);
    }
    if (path === 'projects/demo-010/runs/test-run/execute') {
      Object.assign(run, {
        state: 'approval',
        message: 'Update',
        changes: { 'app.js': '// new\n' },
      });
      return send({ ok: true });
    }
    if (path === 'projects/demo-010/runs/test-run/approve') {
      assert.deepEqual(body.paths, ['app.js']);
      run.state = 'completed';
      project.revision++;
      project.files = run.changes;
      return send({ ok: true });
    }
    if (path === 'projects/demo-010/export') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      return res.end(Buffer.from([80, 75, 3, 4, 0, 255]));
    }
    send({ error: 'unexpected ' + path }, 400);
  });
  const url = origin + '/#/project/' + project.id;
  const login = await cli(
    ['link', url, '--email', 'demo@example.test', '--password-stdin'],
    'secret test password\r\n',
  );
  assert.match(login, /Demo/);
  assert.ok(!login.includes(cookie));
  const file = join(home, 'session.json');
  const localSession = await readFile(file, 'utf8');
  assert.doesNotMatch(localSession, /secret test|email|demo@|fixture/);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await cli(['open', '--print'])).trim(), url);
  assert.match(await cli(['use', url]), /Demo/);
  assert.match(await cli(['projects']), /demo-010/);
  assert.match(await cli(['build', 'Update this']), /buma approve test-run/);
  assert.match(await cli(['diff']), /\+ \/\/ new/);
  assert.match(await cli(['approve', 'wrong-id'], '', 1), /No match/);
  assert.equal(project.revision, 2);
  await cli(['approve', 'test-run', 'app.js']);
  assert.equal(await cli(['read', 'app.js']), '// new\n');
  assert.match(
    await cli(['save', 'app.js', '--revision', '2'], '// outdated\n', 1),
    /Revision conflict/,
  );
  assert.equal(calls.filter(([method]) => method === 'PATCH').length, 0);
  await cli(['save', 'app.js', '--revision', '3'], '// saved ✓\r\n');
  assert.equal(project.files['app.js'], '// saved ✓\r\n');
  await cli(['export', 'out.zip']);
  assert.deepEqual([...(await readFile(join(home, 'out.zip')))], [80, 75, 3, 4, 0, 255]);
  assert.match(await cli(['export', 'out.zip'], '', 1), /EEXIST/);
  await cli(['logout']);
  assert.equal(loggedOut, true);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  assert.match(await cli(['projects'], '', 1), /buma link/);
});
