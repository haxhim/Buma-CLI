import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { sandbox } from '../support/cli.mjs';

// Opt in with a trusted local Studio source checkout. Its test provider supplies
// deterministic responses. No database, API key or installed app is reused.
const cwd = process.env.BUMA_STUDIO_DIR;
if (cwd)
  test(
    'Studio: independent sessions share a project, model, approvals and undo',
    { timeout: 60000 },
    async (t) => {
      const { cli, home } = await sandbox(t);
      const proc = spawn(
        process.execPath,
        ['--import', './tests/chatgpt-fixture.mjs', 'scripts/local-server.mjs'],
        {
          cwd,
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            PORT: '0',
            HOST: '127.0.0.1',
            STUDIO_DATA_DIR: join(home, 'studio'),
          },
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      );
      t.after(async () => {
        if (proc.exitCode === null && proc.signalCode === null) {
          const exit = once(proc, 'exit');
          proc.kill();
          await exit;
        }
      });
      const origin = await new Promise((resolve, reject) => {
        proc
          .on('error', reject)
          .on('exit', () => reject(new Error('Studio exited before startup.')));
        proc.stdout.on('data', (s) => {
          const match = s.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
          if (match) resolve(match[0]);
        });
      });

      // A second session, representing Studio's web UI.
      let cookie = '';
      async function app(route, body, status = 200, method = body ? 'POST' : 'GET') {
        const res = await fetch(origin + '/api/' + route, {
          method,
          redirect: 'manual',
          headers: { cookie, origin, 'x-studio-request': '1', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
        assert.equal(res.status, status, route + ' ' + res.status);
        if (status === 303) return new URL(res.headers.get('location'), origin);
        return res.json();
      }
      const email = 'demo@example.test',
        password = 'only-for-this-test';
      await app('auth/register', { email, password, name: 'Buma Test' }, 201);
      const { id } = await app('projects', { name: 'Shared workspace' }, 201);
      const path = 'projects/' + id;
      const link = origin + '/#/project/' + id;
      assert.match(
        await cli(['link', link, '--email', email, '--password-stdin'], password + '\n'),
        /Shared workspace/,
      );
      const session = JSON.parse(await readFile(join(home, 'session.json'), 'utf8'));
      assert.notEqual('studio_session=' + session.session, cookie);
      assert.equal((await cli(['open', '--print'])).trim(), link);
      assert.equal((await cli(['open', 'preview', '--print'])).trim(), origin + '/#/preview/' + id);
      assert.match(await cli(['ask', 'Hello'], '', 1), /Select an AI connection/);
      const prefix = 'connections/chatgpt/';
      const { state } = await app(prefix + 'start', {});
      const auth = await app(prefix + 'authorize?state=' + state, undefined, 303);
      const q = auth.searchParams;
      await app(
        prefix +
          'callback?state=' +
          state +
          '&code=' +
          q.get('nonce') +
          '.' +
          q.get('code_challenge') +
          '&client_id=oaiapp_test',
        undefined,
        303,
      );
      const saved = await app(prefix + 'finish', { state });
      assert.match(await cli(['connections']), /chatgpt.*linked/);
      await cli(['connections', saved.id]);
      for (const command of ['ask', 'plan', 'review'])
        assert.match(await cli([command, 'Explain this project']), /completed[\s\S]*OK/);
      await cli(['build', 'Change the heading']);
      const proposal = (await app(path)).runs.at(-1);
      assert.equal(proposal.state, 'approval');
      assert.match(await cli(['diff']), /\+ <h1>Studio plan test<\/h1>/);
      assert.doesNotMatch((await app(path)).project.files['index.html'], /Studio plan test/);
      await cli(['approve', proposal.id, 'index.html']);
      assert.match((await app(path)).project.files['index.html'], /Studio plan test/);
      await cli(['undo', proposal.id]);
      assert.doesNotMatch((await app(path)).project.files['index.html'], /Studio plan test/);

      await cli(['build', 'Try again']);
      const pending = (await app(path)).runs.at(-1);
      const rev = (await app(path)).project.revision;
      await app(path, { name: 'Edited in Studio', revision: rev }, 200, 'PATCH');
      assert.match(await cli(['approve', pending.id], '', 1), /Studio changed/);
      await cli(['discard', pending.id]);
      assert.match(await cli(['status']), /Edited in Studio/);
      assert.match(
        await cli(['save', 'app.js', '--revision', String(rev)], '// old\n', 1),
        /Revision conflict/,
      );
      await cli(['save', 'app.js', '--revision', String(rev + 1)], '// from terminal\n');
      assert.equal((await app(path)).project.files['app.js'], '// from terminal\n');
      assert.equal(await cli(['read', 'app.js']), '// from terminal\n');
      await cli(['check']);
      await cli(['export', 'preview.zip']);
      assert.equal((await readFile(join(home, 'preview.zip'))).toString('ascii', 0, 2), 'PK');
      await app('templates/from-project', { projectId: id, name: 'Shop snapshot' }, 201);
      const snapshots = await app('templates');
      const key = 'saved:' + snapshots.templates[0].id;
      assert.ok((await cli(['studio', 'templates'])).includes(key));
      await cli(['studio', 'new', 'Copy', '--template', key]);
      assert.equal(await cli(['read', 'app.js']), '// from terminal\n');
      const copy = JSON.parse(await readFile(join(home, 'session.json'), 'utf8')).project;
      assert.notEqual(copy, id);
      assert.ok((await cli(['preview', '--print'])).includes(copy));
      await cli(['deploy'], '', 1);
      const deploy = async (answer) => {
        const tty =
          'data:text/javascript,process.stdin.isTTY=process.stdout.isTTY=process.stderr.isTTY=true';
        const executable = fileURLToPath(new URL('../bin/buma.mjs', import.meta.url));
        const child = spawn(
          process.execPath,
          ['--import', tty, executable, 'studio', 'deploy', '--lang', 'en'],
          {
            cwd: home,
            env: { ...process.env, BUMA_HOME: home },
            timeout: 7000,
          },
        );
        let out = '',
          err = '',
          sent = false;
        child.stdout.on('data', (b) => (out += b));
        child.stderr.on('data', (b) => {
          err += b;
          if (!sent && err.includes('[y/N]')) {
            sent = true;
            child.stdin.write(answer + '\r');
          }
        });
        const [exit] = await once(child, 'close');
        assert.equal(exit, 0, err);
        assert.equal(sent, true);
        return out.trim();
      };
      await deploy('n');
      const published = async () => (await app('projects/' + copy + '/deployment')).deployment;
      assert.equal(await published(), null);
      const url = await deploy('y');
      assert.equal(url, origin + (await published()).path);
      assert.equal((await fetch(url)).status, 200);
      await cli(['logout']);
      assert.equal((await app('auth/session')).user.name, 'Buma Test');
      await cli(['link', origin, '--guest']);
      assert.doesNotMatch(await cli(['projects']), /Edited in Studio/);
      await cli(['new', 'My shop', '--template', 'shop']);
      assert.match(await cli(['status']), /My shop/);
      await cli(['logout']);
    },
  );
