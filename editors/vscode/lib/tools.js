// Commands about a whole session: checking and formatting it, bringing changes in, and splitting it into others.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { sessionName } = require('./lines');
const { readProblems } = require('./problems');
const { Texts } = require('./texts');

/** @typedef {import('./model').Model} Model */
/** @typedef {import('./model').ProposedFile} ProposedFile */
/** @typedef {import('./model').SessionRow} SessionRow */
/** @typedef {import('./model').LoadedSession} LoadedSession */
/** @typedef {{to: string} | {intent: string}} Target an existing session, or a new one by its intent */

/** Workspace state key: the last command run on a proposal. */
const LAST_COMMAND = 'staged.exec';

/**
 * @typedef {object} Host what the commands need from the extension
 * @property {Model} model
 * @property {vscode.Memento} memory
 * @property {(args: string[], input?: string, signal?: AbortSignal) => Promise<string>} cli runs a command in the workspace folder
 * @property {() => string} command the CLI, for a terminal
 * @property {(method: string, params?: Record<string, unknown>, action?: string) => Promise<any>} change
 * @property {(files: ProposedFile[]) => Promise<boolean>} saved
 * @property {(documents: vscode.TextDocument[]) => Promise<boolean>} savedDocuments
 * @property {<T>(work: () => Promise<T>) => Promise<T>} quietly runs work that creates sessions, without announcing them
 * @property {(from: unknown) => ProposedFile} fileOf
 * @property {(from: unknown) => SessionRow} sessionOf
 * @property {(from: unknown) => Promise<{diff: import('./model').FileDiff, hunk: import('./lines').Hunk}>} hunkOf
 * @property {() => Promise<{diff: import('./model').FileDiff, lines: [import('./lines').Side, number][]} | undefined>} selection
 */

/**
 * @param {number} count
 * @param {string} noun
 */
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * Quotes a word for the terminal when it needs it.
 * @param {string} value
 */
function shellQuote(value) {
  if (/^[\w./:\\-]+$/.test(value)) return value;
  return process.platform === 'win32' ? `"${value.replace(/"/g, '`"')}"` : `'${value.replace(/'/g, "'\\''")}'`;
}

/** The session commands and the problems they report. */
class Tools {
  /** @param {Host} host */
  constructor(host) {
    this.host = host;
    this.problems = vscode.languages.createDiagnosticCollection('staged');
    /** What the last check looked at; its problems are cleared once that changes. */
    this.checked = '';
    this.subscription = host.model.onDidChange(() => {
      if (this.checked && this.checked !== this.fingerprint()) this.clearProblems();
    });
  }

  clearProblems() {
    this.problems.clear();
    this.checked = '';
  }

  /** Identifies the loaded session's staged files as they are on disk. */
  fingerprint() {
    const session = this.host.model.session;
    return JSON.stringify([session?.session, session?.files.map((file) => {
      const stat = file.staged && fs.statSync(file.staged, { throwIfNoEntry: false });
      return [file.path, stat ? stat.mtimeMs : 0];
    })]);
  }

  /** @returns {LoadedSession} */
  get session() {
    const session = this.host.model.session;
    if (!session) throw new Error('Open a staged session first.');
    return session;
  }

  /**
   * Runs `git` in the workspace; undefined when it fails.
   * @param {...string} args
   * @returns {Promise<string | undefined>}
   */
  git(...args) {
    return new Promise((resolve) => {
      execFile('git', args, { cwd: this.host.model.folder }, (error, stdout) => resolve(error ? undefined : stdout.trim()));
    });
  }

  /**
   * Asks for a git revision.
   * @param {string} title
   * @param {boolean} fork whether a branch stands for the commit where the current one left it
   * @returns {Promise<{ref: string, label: string} | undefined>}
   */
  async pickRevision(title, fork) {
    const [current, listed] = await Promise.all([
      this.git('branch', '--show-current'),
      this.git('for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'),
    ]);
    if (listed === undefined) throw new Error('This needs a git repository.');
    const names = listed.split('\n').filter((name) => name && name !== current && !/(^|\/)HEAD$/.test(name) && name !== 'origin');
    // The usual targets first, then the most recently used.
    const main = names.filter((name) => /(^|\/)(main|master|develop)$/.test(name));
    const branches = [...main, ...names.filter((name) => !main.includes(name))];
    const typed = 'Another revision…';
    const picked = await vscode.window.showQuickPick([
      { label: 'HEAD', description: fork ? 'only uncommitted changes' : 'the last commit' },
      ...branches.map((label) => ({ label, description: fork ? 'everything since this branch' : 'branch' })),
      { label: typed, description: 'a commit, tag or branch' },
    ], { title, placeHolder: fork ? 'What to compare the workspace with' : 'Revision' });
    if (!picked) return undefined;
    const label = picked.label === typed ? await vscode.window.showInputBox({ title, prompt: 'Commit, tag or branch' }) : picked.label;
    if (!label?.trim()) return undefined;
    // Comparing with the branch itself would also show, backwards, what others added to it since.
    const ref = fork && label !== 'HEAD' ? await this.git('merge-base', 'HEAD', label.trim()) : label.trim();
    if (!ref) throw new Error(`Unknown revision, or one that shares no history with this branch: ${label}`);
    return { ref, label: label.trim() };
  }

  /**
   * Makes a session and records why it exists.
   * @param {string} intent
   * @param {string[]} [options] more `init` options
   * @returns {Promise<string>} its ID
   */
  async create(intent, options = []) {
    const { session } = JSON.parse(await this.host.cli(['init', '--json', ...options]));
    if (intent.trim()) await this.host.cli(['intent', '-s', session, '--stdin'], intent);
    return session;
  }

  /**
   * Asks for another session, or the intent of a new one. Only sessions that run the same way can share changes.
   * @param {string} title
   * @returns {Promise<Target | undefined>}
   */
  async pickTarget(title) {
    const { session, reverse } = this.session;
    const fresh = { label: '$(add) New Session…', description: 'named by its intent', id: '' };
    const picked = await vscode.window.showQuickPick([
      ...this.host.model.sessions.filter((row) => row.session !== session && row.reverse === reverse && row.done_at === null)
        .map((row) => ({ label: sessionName(row), description: plural(row.changes, 'file'), id: row.session })),
      fresh,
    ], { title, matchOnDescription: true });
    if (!picked) return undefined;
    if (picked !== fresh) return { to: picked.id };
    const intent = await vscode.window.showInputBox({ title, prompt: 'What is this part of the change for?', placeHolder: 'Intent of the new session' });
    return intent?.trim() ? { intent: intent.trim() } : undefined;
  }

  /**
   * Moves part of the session to another one.
   * @param {ProposedFile} file
   * @param {Record<string, unknown>} part hunk or lines with their version, or nothing for the whole file
   */
  async move(file, part) {
    const target = await this.pickTarget(`Move ${part.lines ? 'the selected lines' : part.version ? 'this hunk' : file.path} to`);
    if (!target) return;
    const { to } = await this.host.quietly(() => this.host.change('move', { file: file.path, ...part, ...target }));
    const row = this.host.model.sessions.find((item) => item.session === to);
    this.say(`Moved to “${row ? sessionName(row) : to}”`);
  }

  /** @param {string} text */
  say(text) {
    vscode.window.setStatusBarMessage(`$(check) ${text}`, 4000);
  }

  /**
   * A workspace file as the CLI names it.
   * @param {unknown} from the explorer's resource, or nothing for the active editor
   */
  relative(from) {
    const uri = from instanceof vscode.Uri ? from : vscode.window.activeTextEditor?.document.uri;
    const inside = uri?.scheme === 'file' && this.host.model.folder && path.relative(this.host.model.folder, uri.fsPath);
    if (!uri || !inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('Choose a file in the workspace.');
    return { uri, rel: inside.split(path.sep).join('/') };
  }

  /** Runs the project's linters and type checkers on the proposal and lists what they find in the Problems panel. */
  async check() {
    const { session, files } = this.session;
    if (!await this.host.saved(files)) return;
    const looked = this.fingerprint();
    const output = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Checking the proposal…', cancellable: true }, (_, token) => {
      const abort = new AbortController();
      token.onCancellationRequested(() => abort.abort());
      return this.host.cli(['check', '-s', session, '--json'], '', abort.signal).catch((error) => {
        if (abort.signal.aborted) return undefined;
        throw error;
      });
    });
    if (output === undefined) return;
    const { checks } = JSON.parse(output);
    this.problems.clear();
    /** @type {Map<string, {uri: vscode.Uri, list: vscode.Diagnostic[]}>} */
    const byFile = new Map();
    const problems = readProblems(checks);
    for (const problem of problems) {
      // Checkers that look at the project as a whole name no single file when their output cannot be read.
      const file = this.host.model.file(problem.path);
      const plain = path.join(this.host.model.folder || '', problem.path);
      const fallback = files.find((item) => item.staged);
      const uri = file ? this.host.model.uri(file, 'staged') : fs.existsSync(plain) || !fallback ? vscode.Uri.file(plain) : this.host.model.uri(fallback, 'staged');
      const range = new vscode.Range(problem.line - 1, problem.column - 1, problem.line - 1, Number.MAX_SAFE_INTEGER);
      const severity = { error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning, info: vscode.DiagnosticSeverity.Information }[problem.severity];
      const diagnostic = new vscode.Diagnostic(range, problem.message, severity);
      diagnostic.source = `staged: ${problem.tool}`;
      const entry = byFile.get(uri.toString()) || { uri, list: [] };
      entry.list.push(diagnostic);
      byFile.set(uri.toString(), entry);
    }
    for (const { uri, list } of byFile.values()) this.problems.set(uri, list);
    this.checked = looked;
    const names = [...new Set(checks.map((/** @type {{tool: string}} */ item) => item.tool))].join(', ');
    if (!checks.length) vscode.window.showInformationMessage('No checker covers these files.');
    else if (!problems.length) vscode.window.showInformationMessage(`The proposal passes its checks (${names}).`);
    else {
      vscode.window.showWarningMessage(`${plural(problems.length, 'problem')} in the proposal (${names}).`, 'Show Problems').then((answer) => {
        if (answer) vscode.commands.executeCommand('workbench.actions.view.problems');
      });
    }
  }

  /** @returns {Record<string, (...args: any[]) => unknown>} */
  handlers() {
    const { host } = this;
    const { model } = host;
    /** @param {vscode.Uri} uri */
    const open = (uri) => vscode.window.showTextDocument(uri);
    /** @param {string} text */
    const terminal = (text) => {
      const shown = vscode.window.createTerminal({ name: 'staged', cwd: model.folder });
      shown.show();
      const program = shellQuote(host.command());
      shown.sendText(`${process.platform === 'win32' && program.startsWith('"') ? '& ' : ''}${program} ${text}`);
    };
    return {
      checkProposal: () => this.check(),
      formatProposal: async () => {
        const { session, files } = this.session;
        if (!await host.saved(files)) return;
        /** @type {{files: {path: string, status: string, reason?: string, error?: string}[]}} */
        const { files: results } = JSON.parse(await host.cli(['fmt', '-s', session, '--json']));
        await model.refresh();
        const failed = results.filter((item) => item.status === 'error');
        if (failed.length) throw new Error(`Could not format ${failed.map((item) => `${item.path}: ${item.error}`).join('\n')}`);
        const formatted = results.filter((item) => item.status === 'formatted').length;
        const covered = results.some((item) => item.status !== 'skipped');
        vscode.window.showInformationMessage(formatted ? `Formatted ${plural(formatted, 'proposed file')}.`
          : covered ? 'The proposal is already formatted.' : 'No formatter is available for these files.');
      },
      runOnProposal: async () => {
        const { session, files } = this.session;
        const line = await vscode.window.showInputBox({
          title: 'Run on Proposal', value: host.memory.get(LAST_COMMAND, ''), placeHolder: 'npm test',
          prompt: 'Runs in a throwaway copy of the workspace with this proposal applied',
        });
        if (!line?.trim() || !await host.saved(files)) return;
        await host.memory.update(LAST_COMMAND, line.trim());
        // One shell inside the copy: without it, everything after && would run in the real workspace.
        const shell = process.platform === 'win32' ? 'cmd /c' : 'sh -c';
        terminal(`exec -s ${session} ${shell} ${shellQuote(line.trim())}`);
      },
      openTui: () => terminal(`tui -s ${this.session.session}`),

      editIntent: (from) => open(Texts.intentUri(host.sessionOf(from).session)),
      editSummary: (from) => open(Texts.summaryUri(host.sessionOf(from).session)),
      editFileSummary: (from) => open(Texts.summaryUri(this.session.session, host.fileOf(from).path)),
      editReferences: async () => {
        const { session, intent } = this.session;
        const value = await vscode.window.showInputBox({
          title: 'References', value: intent.refs.join(' '), prompt: 'PR, issue or ticket links and IDs, separated by spaces',
        });
        if (value === undefined) return;
        const wanted = value.split(/[\s,]+/).filter(Boolean);
        const args = [...wanted.filter((ref) => !intent.refs.includes(ref)).map((ref) => `--ref=${ref}`),
          ...intent.refs.filter((ref) => !wanted.includes(ref)).map((ref) => `--remove-ref=${ref}`)];
        if (args.length) await host.cli(['intent', '-s', session, ...args]);
        await model.refresh();
      },

      newSession: async () => {
        const intent = await vscode.window.showInputBox({ title: 'New Session', prompt: 'What is the change for?', placeHolder: 'Intent' });
        if (!intent?.trim()) return;
        await host.quietly(async () => model.choose(await this.create(intent)));
      },
      addFile: async (from) => {
        const { rel, uri } = this.relative(from);
        const { session } = this.session;
        if (!await host.savedDocuments(vscode.workspace.textDocuments.filter((item) => item.uri.toString() === uri.toString()))) return;
        await host.cli(['copy', '--workspace', `--file=${rel}`, '-s', session]);
        await model.refresh();
        const file = model.file(rel);
        if (file) await open(model.uri(file, 'staged'));
      },
      proposeDeletion: async (from) => {
        const { rel } = this.relative(from);
        await host.cli(['delete', '--workspace', `--file=${rel}`, '-s', this.session.session]);
        await model.refresh();
        this.say(`Proposed deleting ${rel}`);
      },
      renameFile: async (from) => {
        const file = host.fileOf(from);
        if (!file.staged) throw new Error(`${file.path} is a proposed deletion and has no staged file to rename.`);
        const start = file.path.lastIndexOf('/') + 1;
        const to = await vscode.window.showInputBox({
          title: 'Rename Staged File', value: file.path, valueSelection: [start, file.path.length], prompt: 'New path in the workspace',
        });
        if (!to?.trim() || to.trim() === file.path || !await host.saved([file])) return;
        await host.cli(['rename', `--file=${file.path}`, `--to=${to.trim()}`, '-s', this.session.session]);
        await model.refresh();
      },

      bringChanges: async () => {
        const revision = await this.pickRevision('Bring Git Changes into the Session', true);
        if (!revision) return;
        const [copy, move] = ['Copy', 'Move'];
        const answer = await vscode.window.showInformationMessage(`Bring what changed since ${revision.label} into the session?`, {
          modal: true,
          detail: 'Copy leaves the workspace as it is.\n\nMove also puts those workspace files back to how they were. Applying the session brings the changes back.',
        }, copy, move);
        if (!answer) return;
        const inside = (model.folder || '') + path.sep;
        if (!await host.savedDocuments(vscode.workspace.textDocuments.filter((item) => item.uri.fsPath.startsWith(inside)))) return;
        const { session } = this.session;
        const { moved, skipped } = JSON.parse(await host.cli(['apply', '--all', '--inverse', '--base', revision.ref, '--yes', '--json', '-s', session,
          ...(answer === copy ? ['--keep'] : [])]));
        await model.refresh();
        vscode.window.showInformationMessage(moved.length ? `${answer === copy ? 'Copied' : 'Moved'} ${plural(moved.length, 'change')} into the session${skipped.length ? `; skipped ${skipped.length} that are not regular files` : ''}.`
          : `Nothing changed since ${revision.label}.`);
      },
      copyToSession: async (from) => {
        const file = from && typeof from === 'object' && 'path' in from ? host.fileOf(from) : undefined;
        const { session, files } = this.session;
        const target = await this.pickTarget(`Copy ${file ? file.path : 'every proposed file'} to`);
        if (!target || !await host.saved(file ? [file] : files)) return;
        await host.quietly(async () => {
          const to = 'to' in target ? target.to : await this.create(target.intent, this.session.reverse ? ['--reverse'] : []);
          // migrate reads [ ] * ? as a pattern, and Next.js routes have brackets in their names.
          const args = ['migrate', '--from', session, '--to', to, file ? `--file=${file.path.replace(/[[*?]/g, '[$&]')}` : '--all', '--json'];
          await host.cli(args).catch(async (error) => {
            if (!/use --force to replace/.test(error.message)) throw error;
            const detail = error.message.split('\n').slice(1).map((/** @type {string} */ line) => line.trim()).join('\n');
            if (await vscode.window.showWarningMessage('Copy anyway and replace what the other session has?', { modal: true, detail }, 'Replace') === 'Replace') {
              await host.cli([...args, '--force']);
            }
          });
          await model.refresh();
        });
      },
      setBase: async () => {
        const { session } = this.session;
        const revision = await this.pickRevision('Merge Against', false);
        if (!revision) return;
        await host.cli(['use', '--base', revision.ref, '-s', session]);
        await model.refresh();
        this.say(`Applying now merges against ${revision.label}`);
      },
      removeBase: async () => {
        await host.cli(['reset-base', '-s', this.session.session]);
        await model.refresh();
        this.say('Applying now merges against the workspace');
      },

      reviewChanges: async () => {
        const revision = await this.pickRevision('Review Workspace Changes', true);
        if (!revision) return;
        const byHand = { label: 'Review it here', detail: 'One session with the whole change. Move files, hunks or lines to other sessions to split it.' };
        const byAgent = { label: 'Have an agent split it', detail: 'Copies a /unstage request to paste to your agent. Each intent appears here as its own session.' };
        const how = await vscode.window.showQuickPick([byHand, byAgent], { title: `Changes since ${revision.label}` });
        if (how === byAgent) {
          const since = revision.ref === revision.label ? revision.ref : `${revision.ref} (where this branch left ${revision.label})`;
          await vscode.env.clipboard.writeText(`Use /unstage to split everything that changed in this workspace since ${since} into its separate changes for review.`);
          vscode.window.showInformationMessage('Copied. Paste it to your agent; the sessions appear here as it makes them.');
        }
        if (how !== byHand) return;
        const inside = (model.folder || '') + path.sep;
        if (!await host.savedDocuments(vscode.workspace.textDocuments.filter((item) => item.uri.fsPath.startsWith(inside)))) return;
        await host.quietly(async () => model.choose(await this.create(`Review changes since ${revision.label}`, ['--reverse', '--since', revision.ref])));
      },
      moveFileTo: async (from) => {
        const file = host.fileOf(from);
        if (await host.saved([file])) await this.move(file, {});
      },
      moveHunkTo: async (from) => {
        const { diff, hunk } = await host.hunkOf(from);
        const file = model.file(diff.path);
        if (!file || !await host.saved([file])) return;
        await this.move(file, diff.partial ? { hunk: hunk.index, version: diff.version } : {});
      },
      moveLinesTo: async () => {
        const chosen = await host.selection();
        const file = chosen && model.file(chosen.diff.path);
        if (file) await this.move(file, { lines: chosen.lines, version: chosen.diff.version });
      },
      checkSplit: async () => {
        const { reverse, since, session } = this.session;
        if (!reverse) throw new Error('Only sessions that review workspace changes can be checked as a split.');
        const parts = model.sessions.filter((row) => row.reverse && row.changes && (row.done_at === null || row.session === session) && row.since?.commit === since?.commit);
        const { ok, problems } = JSON.parse(await host.cli(['compose', '--json', ...(since ? ['--base-rev', since.commit] : []), ...parts.map((row) => row.session)]));
        if (ok) {
          vscode.window.showInformationMessage(since ? `${plural(parts.length, 'session')} together cover exactly the change since ${since.ref.slice(0, 12)}.`
            : `No two of the ${plural(parts.length, 'session')} change the same lines.`);
          return;
        }
        const explain = /** @type {Record<string, string>} */ ({
          OVERLAP: 'two sessions change the same lines differently', TWICE: 'two sessions hold the same change',
          MISMATCH: 'part of its change is in no session, or was edited', MISSING: 'its change is in no session',
        });
        /** @type {{path: string, kind: string, sessions: string[]}[]} */
        const found = problems;
        const picked = await vscode.window.showQuickPick(found.map((item) => ({
          label: `$(warning) ${item.path}`, description: explain[item.kind] || item.kind, item,
          detail: item.sessions.map((id) => { const row = model.sessions.find((other) => other.session === id); return row ? sessionName(row) : id; }).join(' · ') || undefined,
        })), { title: `The split has ${plural(found.length, 'problem')}`, placeHolder: 'Choose one to open it' });
        if (!picked) return;
        if (picked.item.sessions.length && !picked.item.sessions.includes(session)) await model.choose(picked.item.sessions[0]);
        const file = model.file(picked.item.path);
        if (file) await vscode.commands.executeCommand('staged.openDiff', file);
        else await open(vscode.Uri.file(path.join(model.folder || '', picked.item.path)));
      },
    };
  }

  dispose() {
    this.subscription.dispose();
    this.problems.dispose();
  }
}

module.exports = { Tools };
