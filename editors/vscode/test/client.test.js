// Talks to the CLI in this checkout, in a throwaway repository and staging root.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { Client, ServerError } = require('../lib/client');

const CLI = path.join(__dirname, '..', '..', '..', 'staged');

test('loads sessions, rejects failures and reports a missing or old CLI', { skip: process.platform === 'win32' }, async (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'staged-client-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const cwd = path.join(base, 'repo');
  fs.mkdirSync(cwd);
  Object.assign(process.env, { STAGED_ROOT: path.join(base, 'root'), XDG_CONFIG_HOME: path.join(base, 'config'), STAGED_SHELL_ID: 'client-test' });
  execFileSync('git', ['init', '-q'], { cwd });
  const { staging } = JSON.parse(execFileSync(CLI, ['init', 'one', '--json'], { cwd, encoding: 'utf8' }));
  fs.writeFileSync(path.join(staging, 'new.txt'), 'hello\n');
  const open = (command) => {
    const client = new Client({ command, cwd, log: () => {}, onChanged: () => {} });
    t.after(() => client.dispose());
    return client;
  };

  const client = open(CLI);
  const [listed, loaded] = await Promise.all([client.request('sessions'), client.request('session', { session: 'one' })]);
  assert.equal(listed.active, 'one');
  assert.deepEqual(loaded.files.map((file) => [file.path, file.status]), [['new.txt', 'NEW FILE']]);
  await assert.rejects(client.request('diff', { session: 'one', file: 'nope' }), { code: 1 });

  const stopped = new Promise((resolve) => client.process.on('close', resolve));
  client.dispose();
  assert.equal(await stopped, 0);
  assert.equal((await client.request('sessions')).active, 'one'); // starts again on demand

  await assert.rejects(open(path.join(base, 'missing')).request('hello'), (error) => error instanceof ServerError && /Cannot find/.test(error.message));
  const old = path.join(base, 'old');
  fs.writeFileSync(old, `#!/bin/sh\necho "staged: error: argument command: invalid choice: 'serve'" >&2\nexit 2\n`, { mode: 0o755 });
  await assert.rejects(open(old).request('hello'), /no serve command/);
});
