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
  const { model, comments, inline, ready } = await extension.activate();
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
      assert.deepEqual(titles, ['$(diff) Proposed +1 −4', 'Apply', 'Keep Mine', 'Comment', '$(diff) Proposed +2', 'Apply', 'Keep Mine', 'Comment']);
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
      const lens = (await until('code lenses', async () => { const found = await lenses(); return found.length && found; }))[7];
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
      const ref = (await lenses())[5].command.arguments[0];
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
      await until('the hunks to come back', async () => (await lenses()).length === 8);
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
