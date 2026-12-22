// The session commands, inside VS Code; run.js prepares the repository and the session "first".
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { report, until } = require('./harness');

exports.run = async () => {
  const repo = /** @type {vscode.WorkspaceFolder[]} */ (vscode.workspace.workspaceFolders)[0].uri.fsPath;
  const staging = String(process.env.STAGED_TEST_STAGING);
  const cli = String(process.env.STAGED_TEST_CLI);
  const stats = vscode.Uri.file(path.join(repo, 'src/stats.py'));
  const staged = path.join(staging, 'src/stats.py');
  const { model, ready } = await /** @type {vscode.Extension<any>} */ (vscode.extensions.getExtension('melchi.staged-vscode')).activate();
  await ready;
  const run = (name, ...args) => vscode.commands.executeCommand('staged.' + name, ...args);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8' });
  const paths = () => model.session.files.map((file) => file.path).sort();
  const problems = () => vscode.languages.getDiagnostics().flatMap(([uri, list]) => list.filter((item) => item.source?.startsWith('staged'))
    .map((item) => `${path.basename(uri.fsPath)}:${item.range.start.line + 1} ${item.message}`));

  // Answers for the dialogs, in the order they are asked; an unexpected or unasked one fails the test.
  /** @type {[string, any][]} */
  let answers = [];
  const shown = [];
  const errors = [];
  const originals = {};
  /** @param {string} kind */
  const next = (kind, ...asked) => {
    const [expected, answer] = answers.shift() || [];
    assert.equal(kind, expected, `unexpected ${kind}: ${JSON.stringify(asked).slice(0, 300)}`);
    return typeof answer === 'function' ? answer(...asked) : answer;
  };
  const stub = (name, value) => { originals[name] = vscode.window[name]; vscode.window[name] = value; };
  stub('showQuickPick', async (items, options) => next('pick', items, options));
  stub('showInputBox', async (options) => next('input', options));
  stub('showErrorMessage', async (message) => { errors.push(message); });
  for (const name of ['showInformationMessage', 'showWarningMessage']) {
    stub(name, async (message, options, ...rest) => {
      shown.push(message);
      return options?.modal ? next('modal', message, options, ...rest) : undefined;
    });
  }
  /** @param {string} label */
  const choose = (label) => (items) => {
    const found = items.find((item) => item.label.includes(label));
    assert.ok(found, `${label} is not among ${items.map((item) => item.label)}`);
    return found;
  };
  /** Runs a command with its dialogs answered, and fails on any error message. */
  const run2 = async (name, given, ...args) => {
    answers = given;
    errors.length = 0;
    await run(name, ...args);
    assert.deepEqual(errors, []);
    assert.deepEqual(answers, [], 'dialogs that never appeared');
  };

  await report([
    ['lists what a check finds, and clears it when the file changes', async () => {
      const before = fs.readFileSync(staged, 'utf8');
      await run2('checkProposal', []);
      assert.match(shown.at(-1), /passes its checks/);
      fs.writeFileSync(staged, before + 'from .missing import thing\n');
      await model.refresh();
      await run2('checkProposal', []);
      assert.deepEqual(problems(), [`stats.py:${before.split('\n').length} ImportError: cannot resolve relative import 'missing'`]);
      fs.writeFileSync(staged, before);
      await until('the problems to clear', () => problems().length === 0);
    }],
    ['edits the intent and summaries as documents', async () => {
      const type = async (text) => {
        const editor = await until('the text', () => vscode.window.activeTextEditor?.document.uri.scheme === 'staged-text' && vscode.window.activeTextEditor);
        await editor.edit((edit) => edit.replace(new vscode.Range(0, 0, 999, 0), text));
        assert.ok(await editor.document.save());
        return editor.document;
      };
      await run2('editIntent', []);
      const document = await type('Tolerate empty input.\n\nIn every helper.\n');
      assert.equal(model.session.intent.text, 'Tolerate empty input.\n\nIn every helper.');
      execFileSync(cli, ['intent', '-s', 'first', '-m', 'Changed by the agent'], { cwd: repo });
      await until('the agent\'s text', () => document.getText().startsWith('Changed by the agent'));
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      await run2('editFileSummary', [], model.file('src/stats.py'));
      await type('Shorter.');
      assert.equal(model.file('src/stats.py').summary, 'Shorter.');
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      await run2('editReferences', [['input', 'PR-1, ABC-2']]);
      await run2('editReferences', [['input', 'ABC-2 https://example.com/3']]);
      assert.deepEqual(model.session.intent.refs, ['ABC-2', 'https://example.com/3']);
    }],
    ['adds, renames and proposes deleting files', async () => {
      fs.writeFileSync(path.join(repo, 'notes [1].txt'), 'notes\n');
      fs.writeFileSync(path.join(repo, 'extra.txt'), 'extra\n');
      await run2('addFile', [], vscode.Uri.file(path.join(repo, 'notes [1].txt')));
      assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, path.join(staging, 'notes [1].txt'));
      await run2('renameFile', [['input', 'renamed [1].txt']], model.file('notes [1].txt'));
      assert.equal(model.file('renamed [1].txt').status, 'RENAMED');
      await run2('proposeDeletion', [], vscode.Uri.file(path.join(repo, 'extra.txt')));
      assert.equal(model.file('extra.txt').status, 'DELETED');
      assert.ok(fs.existsSync(path.join(repo, 'extra.txt')));
    }],
    ['copies to a new session and asks before replacing', async () => {
      const file = model.file('renamed [1].txt');
      await run2('copyToSession', [['pick', choose('New Session')], ['input', 'Copied']], file);
      const copy = model.sessions.find((row) => row.intent.text === 'Copied');
      assert.equal(copy.changes, 1);
      assert.equal(model.session.session, 'first');
      await run2('copyToSession', [['pick', choose('Copied')], ['modal', (message, options) => {
        assert.match(options.detail, /already contains renamed/);
        return 'Replace';
      }]], file);
      await model.request('clean', { session: copy.session, whole: true, yes: true });
      await model.refresh();
    }],
    ['formats through the project\'s own formatter', async () => {
      await run2('formatProposal', []);
      assert.match(shown.at(-1), /Formatted|already formatted|No formatter/);
    }],
    ['pins and removes a merge base', async () => {
      git('add', '.');
      git('commit', '-qm', 'base');
      await run2('setBase', [['pick', choose('HEAD')]]);
      assert.equal(model.session.base.ref, 'HEAD');
      await run2('removeBase', []);
      assert.equal(model.session.base, null);
    }],
    ['runs a command on a copy with the proposal applied', async () => {
      const marker = path.join(path.dirname(repo), 'ran.txt');
      await run2('runOnProposal', [['input', `cat src/new.py > '${marker}' && pwd >> '${marker}'`]]);
      const [value, where] = (await until('the command', () => fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').split('\n').length > 2 && fs.readFileSync(marker, 'utf8'))).split('\n');
      assert.equal(value, 'VALUE = 1');
      assert.notEqual(where, repo); // the part after && ran in the copy too
      for (const terminal of vscode.window.terminals) terminal.dispose();
    }],
    ['reviews workspace changes and splits them by hand', async () => {
      const before = fs.readFileSync(stats.fsPath, 'utf8');
      const after = before.replace('def total(items):', 'def total(items, start=0):').replace('    return total(items) / len(items)', '    return total(items) / max(1, len(items))');
      fs.writeFileSync(stats.fsPath, after);
      fs.writeFileSync(path.join(repo, 'added.txt'), 'new\n');
      await run2('reviewChanges', [['pick', choose('HEAD')], ['pick', choose('Review it here')]]);
      const whole = model.session.session;
      assert.deepEqual([model.session.reverse, model.session.since.ref, paths()], [true, 'HEAD', ['added.txt', 'src/stats.py']]);
      await vscode.window.showTextDocument(stats);
      const lens = await until('the lenses', async () => (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', stats)).find((item) => item.command.title === 'Move…'));
      await run2('moveHunkTo', [['pick', (items) => { assert.equal(items.length, 1); return items[0]; }], ['input', 'Start value']], lens.command.arguments[0]);
      const part = model.sessions.find((row) => row.intent.text === 'Start value');
      assert.deepEqual([part.reverse, part.changes, part.since.ref], [true, 1, 'HEAD']);
      await run2('checkSplit', []);
      assert.match(shown.at(-1), /2 sessions together cover exactly the change/);

      // The selection's line is the second change, now the only one left here; the file goes with it.
      const editor = await vscode.window.showTextDocument(stats);
      editor.selection = new vscode.Selection(8, 0, 9, 0);
      await run2('moveLinesTo', [['pick', choose('Start value')]]);
      assert.deepEqual(paths(), ['added.txt']);
      await run2('moveFileTo', [['pick', choose('Start value')]], model.file('added.txt'));
      assert.deepEqual(paths(), []);
      await model.choose(part.session);
      assert.deepEqual(paths(), ['added.txt', 'src/stats.py']);
      await model.request('clean', { file: 'added.txt', yes: true });
      await model.refresh();
      await run2('checkSplit', [['pick', (items) => { assert.deepEqual(items.map((item) => item.label), ['$(warning) added.txt']); return undefined; }]]);
      assert.equal(fs.readFileSync(stats.fsPath, 'utf8'), after); // reviewing never touches the workspace
      for (const session of [whole, part.session]) await model.request('clean', { session, whole: true, yes: true });
      await model.leave();
      await model.refresh();
    }],
    ['hands the split to an agent', async () => {
      await run2('reviewChanges', [['pick', choose('HEAD')], ['pick', choose('agent')]]);
      assert.match(await vscode.env.clipboard.readText(), /^Use \/unstage to split everything that changed in this workspace since HEAD/);
    }],
    ['brings git changes into a new session', async () => {
      await run2('newSession', [['input', 'My edits']]);
      assert.equal(model.session.intent.text, 'My edits');
      await run2('bringChanges', [['pick', choose('HEAD')], ['modal', 'Move']]);
      assert.deepEqual(paths(), ['added.txt', 'src/stats.py']);
      assert.ok(!fs.existsSync(path.join(repo, 'added.txt')));
      assert.equal(git('status', '--porcelain'), '');
      await model.request('undo', { yes: true });
      assert.ok(fs.existsSync(path.join(repo, 'added.txt')));
    }],
  ]);
  Object.assign(vscode.window, originals);
};
