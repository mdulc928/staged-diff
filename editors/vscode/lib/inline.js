// Proposed hunks inside workspace files: line highlights, actions above each hunk, and a peek block to read or edit the proposed lines.
const vscode = require('vscode');
const { extent, hunkAt, hunkContext, hunkCounts, hunkMarkdown } = require('./lines');

/** @typedef {import('./model').Model} Model */
/** @typedef {import('./model').FileDiff} FileDiff */
/** @typedef {import('./lines').Hunk} Hunk */
/** @typedef {{path: string, version: string, index: number}} HunkRef */

/**
 * Editors that show a workspace file on its own, not as one side of a diff.
 * @returns {vscode.TextEditor[]}
 */
function plainEditors() {
  return vscode.window.visibleTextEditors.filter((editor) => vscode.window.tabGroups.all.some((group) => {
    const input = group.activeTab?.input;
    return group.viewColumn === editor.viewColumn && input instanceof vscode.TabInputText
      && input.uri.toString() === editor.document.uri.toString();
  }));
}

/** @param {string} color */
const marker = (color) => ({
  overviewRulerColor: new vscode.ThemeColor(color), overviewRulerLane: vscode.OverviewRulerLane.Left, isWholeLine: true,
});

/**
 * Draws hunks in workspace files.
 * @implements {vscode.CodeLensProvider}
 */
class Inline {
  /** @param {Model} model */
  constructor(model) {
    this.model = model;
    /** @type {vscode.EventEmitter<void>} */
    this.lensesChanged = new vscode.EventEmitter();
    this.onDidChangeCodeLenses = this.lensesChanged.event;
    // A pending proposal replaces these lines; a reversed session added them.
    this.replaced = vscode.window.createTextEditorDecorationType({
      ...marker('editorGutter.modifiedBackground'), backgroundColor: new vscode.ThemeColor('diffEditor.removedLineBackground'),
    });
    this.added = vscode.window.createTextEditorDecorationType({
      ...marker('editorGutter.addedBackground'), backgroundColor: new vscode.ThemeColor('diffEditor.insertedLineBackground'),
    });
    this.between = vscode.window.createTextEditorDecorationType({
      ...marker('editorGutter.addedBackground'), borderWidth: '2px 0 0 0', borderStyle: 'dashed',
      borderColor: new vscode.ThemeColor('editorGutter.addedBackground'),
    });
    this.controller = vscode.comments.createCommentController('staged-hunks', 'Staged hunks');
    /** @type {Map<string, {thread: vscode.CommentThread, ref: HunkRef}>} */
    this.blocks = new Map();
  }

  /** @returns {boolean} */
  get enabled() {
    return vscode.workspace.getConfiguration('staged').get('inlineHunks', true);
  }

  /**
   * The hunks to mark in a document: none while it has unsaved edits, because hunks describe the file on disk.
   * @param {vscode.TextDocument} document
   * @returns {Promise<FileDiff | undefined>}
   */
  async hunks(document) {
    const place = this.model.place(document.uri);
    if (!this.enabled || place?.side !== 'workspace' || document.isDirty) return undefined;
    const diff = await this.model.diff(place.file).catch(() => undefined);
    return diff && !diff.binary && !document.isDirty ? diff : undefined;
  }

  /** Redraws highlights and actions, and drops blocks whose hunk is gone. */
  async draw() {
    this.lensesChanged.fire();
    const plain = new Set(plainEditors());
    await Promise.all(vscode.window.visibleTextEditors.map(async (editor) => {
      const diff = plain.has(editor) ? await this.hunks(editor.document) : undefined;
      /** @type {vscode.Range[]} */
      const covered = [];
      /** @type {vscode.Range[]} */
      const between = [];
      for (const hunk of diff?.hunks || []) {
        const { first, last } = extent(hunk, 'workspace');
        if (last >= first) covered.push(new vscode.Range(first - 1, 0, last - 1, 0));
        else between.push(this.lineRange(editor.document, first));
      }
      const reversed = this.model.session?.reverse;
      editor.setDecorations(this.replaced, reversed ? [] : covered);
      editor.setDecorations(this.added, reversed ? covered : []);
      editor.setDecorations(this.between, between);
    }));
    for (const [key, { thread, ref }] of this.blocks) {
      const file = this.model.file(ref.path);
      const diff = file && this.enabled ? await this.model.diff(file).catch(() => undefined) : undefined;
      if (diff?.version === ref.version) continue;
      // Never throw away what someone is typing; saving is refused, and the label says why.
      if (thread.comments[0].mode === vscode.CommentMode.Editing) thread.label = `${ref.path} changed since; copy your edit, cancel and peek again`;
      else this.close(key);
    }
  }

  /**
   * A 1-based line as an empty range, kept inside the document.
   * @param {vscode.TextDocument} document
   * @param {number} line
   */
  lineRange(document, line) {
    const index = Math.max(0, Math.min(line, document.lineCount) - 1);
    return new vscode.Range(index, 0, index, 0);
  }

  /** @param {vscode.TextDocument} document */
  async provideCodeLenses(document) {
    const diff = await this.hunks(document);
    if (!diff) return [];
    const reversed = Boolean(this.model.session?.reverse);
    return diff.hunks.flatMap((hunk) => {
      const range = this.lineRange(document, hunk.workspace_start);
      /** @type {HunkRef} */
      const ref = { path: diff.path, version: diff.version, index: hunk.index };
      /**
       * @param {string} title
       * @param {string} command
       * @param {string} tooltip
       */
      const lens = (title, command, tooltip) => new vscode.CodeLens(range, { title, command, tooltip, arguments: [ref] });
      return [
        lens(`$(diff) ${reversed ? 'Changed' : 'Proposed'} ${hunkCounts(hunk, reversed)}`, 'staged.toggleHunk', 'Peek at this hunk'),
        ...(diff.partial ? [
          lens(reversed ? 'Undo Change' : 'Apply', 'staged.applyHunk', 'Write the staged side of this hunk to the workspace file'),
          lens(reversed ? 'Drop from Session' : 'Keep Mine', 'staged.pullHunk', 'Copy the workspace side of this hunk into the staged file'),
        ] : []),
        ...(reversed || !this.model.place(document.uri)?.file.staged ? [] : [lens('Edit', 'staged.editHunk', 'Edit the proposed lines here')]),
        // Splitting a change into sessions is what a reversed session is for; elsewhere this is in the menus.
        ...(reversed ? [lens('Move…', 'staged.moveHunkTo', 'Move this hunk to another session')] : []),
        lens('Comment', 'staged.commentHunk', 'Leave feedback on this hunk for the agent'),
      ];
    });
  }

  /**
   * Shows or hides the peek block below a hunk.
   * @param {vscode.TextDocument} document the workspace file
   * @param {FileDiff} diff
   * @param {Hunk} hunk
   */
  toggle(document, diff, hunk) {
    const key = `${diff.path}#${hunk.index}`;
    if (this.close(key)) return;
    const reversed = Boolean(this.model.session?.reverse);
    const { first, last } = extent(hunk, 'workspace');
    const context = hunkContext(document.getText().split(/\r\n|\r|\n/), diff.hunks, hunk);
    const range = this.lineRange(document, Math.max(first, last)).union(this.lineRange(document, first));
    const thread = this.controller.createCommentThread(document.uri, range, [{
      body: new vscode.MarkdownString(hunkMarkdown(hunk, reversed, context)),
      mode: vscode.CommentMode.Preview,
      author: { name: reversed ? 'Changed in workspace' : 'Proposed' },
    }]);
    thread.label = `${diff.path} · hunk ${hunk.index + 1} of ${diff.hunks.length} · ${hunkCounts(hunk, reversed)}`;
    thread.canReply = false;
    // A reversed session proposes nothing new: its change is the workspace file itself, open right here.
    const editable = !reversed && Boolean(this.model.file(diff.path)?.staged);
    thread.contextValue = [diff.partial ? 'hunk' : 'wholeFile', editable && 'editable'].filter(Boolean).join('.');
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    this.blocks.set(key, { thread, ref: { path: diff.path, version: diff.version, index: hunk.index } });
  }

  /**
   * Turns a hunk's peek into an editor for its staged lines, opening the peek first if needed.
   * @param {vscode.TextDocument} document the workspace file
   * @param {FileDiff} diff
   * @param {Hunk} hunk
   */
  edit(document, diff, hunk) {
    const key = `${diff.path}#${hunk.index}`;
    if (!this.blocks.has(key)) this.toggle(document, diff, hunk);
    const thread = this.blocks.get(key)?.thread;
    if (!thread) return;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    thread.comments = [{
      body: hunk.staged_lines.join('\n'), mode: vscode.CommentMode.Editing, author: { name: 'Editing the staged file' },
    }];
  }

  /**
   * The open peek a comment belongs to.
   * @param {vscode.Comment} comment
   */
  blockOf(comment) {
    const found = [...this.blocks].find(([, { thread }]) => thread.comments.includes(comment));
    if (!found) throw new Error('This peek is no longer open.');
    return { key: found[0], ref: found[1].ref };
  }

  /**
   * Peeks at every hunk of a file, or closes them all when they are already open.
   * @param {vscode.TextDocument} document the workspace file
   * @param {FileDiff} diff
   */
  toggleAll(document, diff) {
    const closed = diff.hunks.filter((hunk) => !this.blocks.has(`${diff.path}#${hunk.index}`));
    for (const hunk of closed.length ? closed : diff.hunks) this.toggle(document, diff, hunk);
  }

  /**
   * Removes one peek block; false when it was not open.
   * @param {string} key
   */
  close(key) {
    this.blocks.get(key)?.thread.dispose();
    return this.blocks.delete(key);
  }

  /**
   * The hunk a command is about: the one it was invoked on, or the one at the cursor.
   * @param {unknown} from a HunkRef from a code lens, a comment thread from a block, or nothing
   * @returns {Promise<{diff: FileDiff, hunk: Hunk}>}
   */
  async resolve(from) {
    const block = [...this.blocks.values()].find(({ thread }) => thread === from);
    const ref = block?.ref || (from && typeof from === 'object' && 'version' in from ? /** @type {HunkRef} */ (from) : undefined);
    if (ref) {
      const file = this.model.file(ref.path);
      const diff = file && await this.model.diff(file);
      if (!diff || diff.version !== ref.version) throw new Error(`${ref.path} changed; look at the hunk again first.`);
      return { diff, hunk: diff.hunks[ref.index] };
    }
    const editor = vscode.window.activeTextEditor;
    const place = this.model.place(editor?.document.uri);
    if (!editor || !place) throw new Error('Put the cursor on a hunk in a proposed file.');
    const diff = await this.model.diff(place.file);
    const hunk = hunkAt(diff.hunks, place.side, editor.selection.active.line + 1);
    if (!hunk) throw new Error('There is no hunk at the cursor.');
    return { diff, hunk };
  }

  dispose() {
    for (const item of [this.lensesChanged, this.replaced, this.added, this.between, this.controller]) item.dispose();
  }
}

module.exports = { Inline, plainEditors };
