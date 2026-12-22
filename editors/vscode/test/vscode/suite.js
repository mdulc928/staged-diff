// Runs inside VS Code; run.js prepares the repository and the session "first".
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

/**
 * Waits for a condition the editor or the server reaches in its own time.
 * @param {string} what
 * @param {() => any} check
 */
async function until(what, check) {
  for (const end = Date.now() + 10000; Date.now() < end;) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for ' + what);
}

exports.run = async () => {
  const repo = /** @type {vscode.WorkspaceFolder[]} */ (vscode.workspace.workspaceFolders)[0].uri.fsPath;
  const staging = String(process.env.STAGED_TEST_STAGING);
  const stats = vscode.Uri.file(path.join(repo, 'src/stats.py'));
  const staged = vscode.Uri.file(path.join(staging, 'src/stats.py'));
  const extension = /** @type {vscode.Extension<any>} */ (vscode.extensions.getExtension('melchi.staged-vscode'));
  const { model, comments, inline, trees, ready } = await extension.activate();
  await ready;
  const run = (name, ...args) => vscode.commands.executeCommand('staged.' + name, ...args);
  const lenses = async () => /** @type {vscode.CodeLens[]} */ (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', stats)) || [];
  const read = (uri) => fs.readFileSync(uri.fsPath, 'utf8');
  const original = read(stats);

  /** @type {[string, () => Promise<void>][]} */
  const tests = [
    ['loads the session', async () => {
      assert.equal(model.state, 'ready', model.failure);
      assert.deepEqual(model.session.files.map((f) => [f.path, f.status]),
        [['src/new.py', 'NEW FILE'], ['src/stats.py', 'MODIFIED'], ['old.txt', 'DELETED']]);
    }],
    ['every contributed command is registered', async () => {
      const known = new Set(await vscode.commands.getCommands(true));
      const missing = extension.packageJSON.contributes.commands.map((c) => c.command).filter((id) => !known.has(id));
      assert.deepEqual(missing, []);
    }],
    ['shows hunks and their actions in the workspace file', async () => {
      await vscode.window.showTextDocument(stats);
      const titles = (await until('code lenses', async () => { const found = await lenses(); return found.length && found; }))
        .map((lens) => lens.command.title);
      assert.deepEqual(titles, ['$(diff) Proposed +1 −4', 'Apply', 'Keep Mine', 'Edit', 'Comment', '$(diff) Proposed +2', 'Apply', 'Keep Mine', 'Edit', 'Comment']);
      await run('toggleHunk', (await lenses())[0].command.arguments[0]);
      assert.equal(inline.blocks.size, 1);
      await run('toggleHunk', (await lenses())[0].command.arguments[0]);
      assert.equal(inline.blocks.size, 0);
    }],
    ['peeks at every hunk of a file and opens the full diff from one', async () => {
      const file = model.file('src/stats.py');
      await run('peekFile', file);
      assert.equal(inline.blocks.size, 2);
      const { thread } = inline.blocks.get('src/stats.py#1');
      assert.equal(thread.comments[0].body.value,
        '```diff\n \n \n def mean(items):\n+    if not items:\n+        return 0.0\n     return total(items) / len(items)\n \n```');
      await run('openHunkDiff', thread);
      await until('the full diff', () => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff);
      await until('the hunk in the diff', () => vscode.window.activeTextEditor?.selection.active.line === 5);
      await run('peekFile', file);
      assert.equal(inline.blocks.size, 0);
    }],
    ['opens diffs for changed, new and deleted files', async () => {
      for (const file of model.session.files) {
        await run('openDiff', file);
        const input = await until('the diff of ' + file.path, () => {
          const active = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
          return active instanceof vscode.TabInputTextDiff && active.modified.path.endsWith(file.path) && active;
        });
        assert.equal(input.original.scheme, file.status === 'NEW FILE' ? 'staged-empty' : 'file');
        assert.equal(input.modified.scheme, file.status === 'DELETED' ? 'staged-empty' : 'file');
      }
    }],
    ['comments on the proposal, copies, resolves and reopens', async () => {
      const thread = comments.controller.createCommentThread(staged, new vscode.Range(1, 11, 1, 21), []);
      await run('comment.submit', { thread, text: 'Does **sum** accept generators here?' });
      const [comment] = model.session.comments;
      assert.deepEqual([comment.file, comment.side, comment.current_start, comment.status], ['src/stats.py', 'staged', 2, 'open']);
      assert.equal(comment.snippet_focus, 'sum(items)');
      const entry = await until('the saved thread', () => comments.threads.get('first/fb-1'));
      await run('comment.copy', entry.thread.comments[0]);
      assert.match(await vscode.env.clipboard.readText(), /Does \*\*sum\*\* accept generators/);
      await run('comment.resolve', entry.thread.comments[0]);
      await until('the resolved thread', () => entry.thread.state === vscode.CommentThreadState.Resolved);
      await run('comment.reopen', entry.thread.comments[0]);
      await until('the reopened thread', () => entry.thread.state === vscode.CommentThreadState.Unresolved);
    }],
    ['edits a comment in place', async () => {
      const { thread } = comments.threads.get('first/fb-1');
      const comment = thread.comments[0];
      await run('comment.edit', comment);
      comment.body = 'Reworded.';
      await run('comment.save', comment);
      await until('the new text', () => comments.threads.get('first/fb-1').thread.comments[0].body.value === 'Reworded.');
      assert.equal(model.session.comments[0].comment, 'Reworded.');
    }],
    ['comments on a hunk from the workspace file and shows it there', async () => {
      await vscode.window.showTextDocument(stats);
      const lens = (await until('code lenses', async () => { const found = await lenses(); return found.length && found; }))[9];
      const thread = await run('commentHunk', lens.command.arguments[0]);
      await run('comment.submit', { thread, text: 'Why 0.0 and not None?' });
      const saved = model.session.comments.find((c) => c.id === 'fb-2');
      assert.deepEqual([saved.side, saved.current_start, saved.current_end], ['staged', 6, 7]);
      const mirror = await until('the mirrored thread', () => comments.threads.get('first/fb-2/workspace'));
      assert.deepEqual([mirror.thread.uri.toString(), mirror.thread.range.start.line], [stats.toString(), 8]);
      await run('copyAll');
      const prompt = await vscode.env.clipboard.readText();
      assert.ok(prompt.includes('Reworded.') && prompt.includes('Why 0.0 and not None?'));
    }],
    ['applies one hunk, refuses it when stale, and undoes', async () => {
      await vscode.window.showTextDocument(stats);
      const ref = (await lenses())[6].command.arguments[0];
      await run('applyHunk', ref);
      assert.ok(read(stats).includes('if not items:') && read(stats).includes('result = 0'));
      await assert.rejects(inline.resolve(ref), /changed/);
      await model.request('undo');
      await model.refresh();
      assert.equal(read(stats), original);
    }],
    ['hides hunks while the workspace file has unsaved edits', async () => {
      const editor = await vscode.window.showTextDocument(stats);
      await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), '# draft\n'));
      assert.deepEqual(await lenses(), []);
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await until('the hunks to come back', async () => (await lenses()).length === 10);
    }],
    ['edits the proposal in the full diff', async () => {
      const before = read(staged);
      await vscode.window.showTextDocument(stats, { selection: new vscode.Range(8, 0, 8, 0) });
      await run('openDiff');
      const editor = await until('the staged side', () => vscode.window.visibleTextEditors.find((item) => item.document.uri.toString() === staged.toString()));
      await until('the matching line', () => editor.selection.active.line === 7); // workspace line 9 is staged line 8
      assert.ok(await editor.edit((edit) => edit.replace(new vscode.Range(6, 0, 6, 100), '        return float("nan")')));
      assert.ok(await editor.document.save());
      await until('the edited hunk', async () => (await model.diff(model.file('src/stats.py'))).hunks[1].staged_lines[1].includes('nan'));
      assert.equal(read(stats), original);
      fs.writeFileSync(staged.fsPath, before);
      await model.refresh();
    }],
    ['edits the proposal in the peek, and undoes it', async () => {
      const before = read(staged);
      await vscode.window.showTextDocument(stats);
      const ref = (await lenses())[8].command.arguments[0];
      await run('editHunk', ref);
      const comment = inline.blocks.get('src/stats.py#1').thread.comments[0];
      assert.deepEqual([comment.mode, comment.body], [vscode.CommentMode.Editing, '    if not items:\n        return 0.0']);
      comment.body = '    if not items:\n        raise ValueError("no items")';
      await run('hunk.save', comment);
      assert.equal(read(staged), before.replace('return 0.0', 'raise ValueError("no items")'));
      assert.match(inline.blocks.get('src/stats.py#1').thread.comments[0].body.value, /\+        raise ValueError/);
      await model.request('undo');
      await model.refresh();
      assert.equal(read(staged), before);

      // An agent's revision must not discard the text being typed, nor be overwritten by it.
      await run('editHunk', (await lenses())[8].command.arguments[0]);
      const typing = inline.blocks.get('src/stats.py#1').thread;
      // The edit box is now the active editor, and commands must still find the file around it.
      await until('focus in the edit box', () => vscode.window.activeTextEditor?.document.uri.scheme === 'comment');
      await run('openDiff');
      await until('the diff', () => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff);
      await vscode.window.showTextDocument(stats);
      fs.writeFileSync(staged.fsPath, before + '# agent\n');
      await until('the warning', () => typing.label.includes('changed since'));
      await assert.rejects(model.request('edit', { file: 'src/stats.py', hunk: 1, version: inline.blocks.get('src/stats.py#1').ref.version, text: 'x' }), /changed since/);
      await run('hunk.cancel', typing.comments[0]);
      assert.equal(inline.blocks.size, 0);
      fs.writeFileSync(staged.fsPath, before);
      await model.refresh();
    }],
    ['applies only the selected lines', async () => {
      const editor = await vscode.window.showTextDocument(staged);
      editor.selection = new vscode.Selection(5, 0, 6, 0); // line 6 only
      await run('applyLines');
      assert.equal(read(stats), original.replace('    return total(items)', '    if not items:\n    return total(items)'));
      await model.request('undo');
      await model.refresh();
      assert.equal(read(stats), original);
    }],
    ['follows edits the agent makes', async () => {
      fs.writeFileSync(staged.fsPath, '# Statistics helpers.\n' + read(staged));
      await until('the comment to move', () => model.session.comments[0].current_start === 3).catch(async (error) => {
        const now = await model.request('session');
        throw new Error(`${error.message}\nshown: ${JSON.stringify(model.session.comments)}\nserver: ${JSON.stringify(now.comments)}\nfile: ${read(staged)}`);
      });
    }],
    ['switches session and stays on it when another appears', async () => {
      const cli = String(process.env.STAGED_TEST_CLI);
      execFileSync(cli, ['init', 'second'], { cwd: repo, env: process.env });
      await until('the second session', () => model.sessions.length === 2);
      assert.equal(model.session.session, 'first');
      await model.choose('second');
      assert.deepEqual([model.session.session, model.session.files.length], ['second', 0]);
      await until('the old threads to go', () => comments.threads.size === 0);
    }],
    ['lists sessions by intent and shows summaries on demand', async () => {
      const { sessions, files } = trees;
      await run('showSessions');
      assert.equal(model.page, 'sessions');
      const row = () => sessions.getChildren().find((item) => item.session === 'first');
      assert.equal(sessions.getTreeItem(row()).label, 'Make the stats helpers tolerate empty input.');
      await run('openSession', row());
      assert.deepEqual([model.page, model.session.session], ['session', 'first']);
      const file = () => files.getChildren().flatMap((group) => files.getChildren(group)).find((item) => item.path === 'src/stats.py');
      const state = () => files.getTreeItem(file()).collapsibleState;
      assert.equal(state(), vscode.TreeItemCollapsibleState.Collapsed);
      assert.equal(files.getChildren(file()).map((item) => item.note).join(' '), 'Use sum() and return 0.0 for no items.');
      await run('showDetails');
      assert.equal(state(), vscode.TreeItemCollapsibleState.Expanded);
      await run('hideDetails');
      assert.equal(state(), vscode.TreeItemCollapsibleState.Collapsed);
    }],
    ['shows files as a folder tree', async () => {
      const { files } = trees;
      const rows = () => files.getChildren().map((item) => files.getTreeItem(item)).map((item) => [item.label, item.description]);
      assert.deepEqual(rows().map(([label]) => label), ['All Sessions', 'New file', 'Modified', 'Deleted']);
      await run('viewAsTree');
      assert.deepEqual(rows(), [['All Sessions', '2'], ['src', '2  +5  −4  ● 2'], ['old.txt', '−1']]);
      const inside = files.getChildren(files.getChildren()[1]);
      assert.deepEqual(inside.map((item) => item.path), ['src/new.py', 'src/stats.py']);
      assert.equal(files.getTreeItem(inside[0]).description, '+1'); // the row above already names the folder
      await run('viewByStatus');
      assert.equal(rows()[1][0], 'New file');
    }],
    ['marks sessions done, keeping, clearing or deleting them', async () => {
      const ask = vscode.window.showInformationMessage;
      let answer;
      let offered;
      vscode.window.showInformationMessage = async (_message, _options, ...items) => { offered = items; return answer; };
      const row = (id) => model.sessions.find((item) => item.session === id);
      try {
        await run('markDone'); // dismissed
        assert.deepEqual([offered, row('first').done_at], [['Keep Session', 'Clear Proposals', 'Delete Session'], null]);
        answer = 'Keep Session';
        await run('markDone');
        assert.ok(row('first').done_at);
        assert.equal(row('first').changes, 3);
        assert.deepEqual([model.page, model.session?.session], ['sessions', 'second']);
        assert.deepEqual(trees.sessions.getChildren().map((item) => item.session || item.done.map((done) => done.session)), ['second', ['first']]);
        await run('reopenSession', row('first'));
        assert.equal(row('first').done_at, null);
        answer = 'Clear Proposals';
        await run('markDone', row('first'));
        assert.ok(row('first').done_at);
        assert.deepEqual([row('first').changes, row('first').open_comments], [0, 2]);
        answer = 'Delete Session';
        await run('markDone', row('second'));
        assert.deepEqual(offered, ['Keep Session', 'Delete Session']); // it has nothing to clear
        assert.deepEqual([model.sessions.map((item) => item.session), model.session, model.page], [['first'], undefined, 'sessions']);
        assert.ok(!fs.existsSync(path.join(staging, '..', '..', 'second')));
      } finally {
        vscode.window.showInformationMessage = ask;
      }
    }],
  ];
  let failed = 0;
  /** @param {string} line */
  const report = (line) => fs.appendFileSync(String(process.env.STAGED_TEST_REPORT), line + '\n');
  for (const [name, test] of tests) {
    try {
      await test();
      report('ok ' + name);
    } catch (error) {
      failed += 1;
      report(`not ok ${name}\n${error instanceof Error ? error.stack : error}`);
    }
  }
  report(`${failed ? 'failed' : 'passed'} ${tests.length - failed} of ${tests.length}`);
};
