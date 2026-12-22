// Review comments, shown with VS Code's own comment widgets.
const vscode = require('vscode');
const { extent, focusedText, stagedToWorkspace } = require('./lines');
const { lineRange } = require('./trees');

/** @typedef {import('./model').Model} Model */
/** @typedef {import('./model').Feedback} Feedback */
/** @typedef {import('./lines').Hunk} Hunk */
/** @typedef {import('./lines').Side} Side */
/** @typedef {vscode.Comment & {id: string}} FeedbackComment */
/** @typedef {{file: string, side: Side, start: number, end: number}} Target */

/**
 * Whole lines, 1-based and inclusive, as a range.
 * @param {number} start
 * @param {number} end
 */
const lines = (start, end) => new vscode.Range(start - 1, 0, end - 1, 0);

/** Draws the session's feedback and starts new comments. */
class Comments {
  /**
   * @param {Model} model
   * @param {() => vscode.TextEditor[]} workspaceEditors editors that show a workspace file on its own
   */
  constructor(model, workspaceEditors) {
    this.model = model;
    this.workspaceEditors = workspaceEditors;
    this.controller = vscode.comments.createCommentController('staged', 'Staged');
    this.controller.options = { prompt: 'Leave feedback for the agent', placeHolder: 'What should change here?' };
    /** @type {Map<string, {thread: vscode.CommentThread, key: string}>} */
    this.threads = new Map();
    /**
     * Comments started from a hunk in the workspace file are about the proposed lines, which are not in that file.
     * @type {WeakMap<vscode.CommentThread, Target>}
     */
    this.targets = new WeakMap();
    /** @type {string | undefined} */
    this.offered = undefined;
  }

  /** Offers the comment gutter in proposed files only, on both of their sides. */
  offerRanges() {
    const offered = [...this.model.places.keys()].join('\n');
    if (offered === this.offered) return;
    this.offered = offered;
    // Assigning the provider again is what makes VS Code ask for the ranges again.
    this.controller.commentingRangeProvider = {
      provideCommentingRanges: (document) => (this.model.place(document.uri)
        ? [new vscode.Range(0, 0, Math.max(0, document.lineCount - 1), 0)] : []),
    };
  }

  /** Brings the threads in line with the session, leaving unchanged ones and open edits alone. */
  async draw() {
    this.offerRanges();
    const session = this.model.session;
    /** @type {Map<string, {uri: vscode.Uri, range: vscode.Range, comment: Feedback}>} */
    const wanted = new Map();
    const shown = new Set(this.workspaceEditors().map((editor) => editor.document.uri.toString()));
    for (const comment of session?.comments || []) {
      const file = this.model.file(comment.file);
      if (!file) continue;
      const id = `${session?.session}/${comment.id}`;
      wanted.set(id, { uri: this.model.uri(file, comment.side), range: lines(comment.current_start, comment.current_end), comment });
      const workspace = this.model.uri(file, 'workspace');
      if (comment.side !== 'staged' || !file.staged || !shown.has(workspace.toString())) continue;
      // Repeat it beside the hunk in the workspace file, where the reviewer is reading.
      const diff = await this.model.diff(file).catch(() => undefined);
      if (!diff || diff.binary) continue;
      const start = stagedToWorkspace(diff.hunks, comment.current_start);
      const end = Math.max(start, stagedToWorkspace(diff.hunks, comment.current_end));
      wanted.set(id + '/workspace', { uri: workspace, range: lines(start, end), comment });
    }
    if (session !== this.model.session) return; // A newer reload is drawing.
    for (const [id, { thread }] of this.threads) {
      if (!wanted.has(id)) {
        thread.dispose();
        this.threads.delete(id);
      }
    }
    for (const [id, item] of wanted) this.place(id, item);
  }

  /**
   * Creates or updates one thread.
   * @param {string} id
   * @param {{uri: vscode.Uri, range: vscode.Range, comment: Feedback}} item
   */
  place(id, { uri, range, comment }) {
    const key = JSON.stringify([uri.toString(), range, comment]);
    let entry = this.threads.get(id);
    if (entry?.key === key || entry?.thread.comments.some((item) => item.mode === vscode.CommentMode.Editing)) return;
    if (entry && entry.thread.uri.toString() !== uri.toString()) {
      entry.thread.dispose();
      entry = undefined;
    }
    const resolved = comment.status === 'resolved';
    const thread = entry?.thread || this.controller.createCommentThread(uri, range, []);
    const state = resolved ? vscode.CommentThreadState.Resolved : vscode.CommentThreadState.Unresolved;
    if (!entry || thread.state !== state) {
      thread.collapsibleState = resolved
        ? vscode.CommentThreadCollapsibleState.Collapsed : vscode.CommentThreadCollapsibleState.Expanded;
    }
    thread.range = range;
    thread.state = state;
    thread.canReply = false;
    thread.label = `${comment.side === 'staged' ? 'Staged' : 'Workspace'} ${lineRange(comment)}${comment.outdated ? ' · outdated' : ''}`;
    /** @type {FeedbackComment} */
    const body = {
      id: comment.id,
      body: new vscode.MarkdownString(comment.comment),
      mode: vscode.CommentMode.Preview,
      author: { name: comment.id },
      label: resolved ? 'resolved' : undefined,
      contextValue: resolved ? 'feedbackResolved' : 'feedbackOpen',
      timestamp: new Date(comment.created_at * 1000),
    };
    thread.comments = [body];
    this.threads.set(id, { thread, key });
  }

  /**
   * Opens an empty comment box under a hunk of the workspace file, about the lines the session proposes there.
   * @param {vscode.Uri} uri
   * @param {string} file
   * @param {Hunk} hunk
   */
  startOnHunk(uri, file, hunk) {
    const side = hunk.staged_lines.length ? 'staged' : 'workspace';
    const { first, last } = extent(hunk, side);
    const at = extent(hunk, 'workspace');
    const thread = this.controller.createCommentThread(uri, lines(at.first, Math.max(at.first, at.last)), []);
    this.targets.set(thread, { file, side, start: first, end: last });
    thread.label = `Feedback on ${side} ${last > first ? `lines ${first}–${last}` : `line ${first}`}`;
    thread.canReply = true;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    return thread;
  }

  /**
   * Saves the text typed into an empty comment box.
   * @param {vscode.CommentReply} reply
   */
  async submit({ thread, text }) {
    let target = this.targets.get(thread);
    let select;
    if (!target) {
      const place = this.model.place(thread.uri);
      const range = thread.range;
      if (!place || !range) throw new Error('This file is no longer part of the staged session.');
      target = { file: place.file.path, side: place.side, start: range.start.line + 1, end: range.end.line + 1 };
      if (range.isSingleLine) {
        const document = await vscode.workspace.openTextDocument(thread.uri);
        select = focusedText(document.lineAt(range.start.line).text, range.start.character, range.end.character);
      }
    }
    await this.model.request('comment.add', {
      file: target.file, side: target.side, start_line: target.start, end_line: target.end, select, comment: text,
    });
    thread.dispose();
  }

  /**
   * Switches a comment between reading and editing.
   * @param {FeedbackComment} comment
   * @param {vscode.CommentMode} mode
   */
  setMode(comment, mode) {
    for (const entry of this.threads.values()) {
      if (!entry.thread.comments.includes(comment)) continue;
      comment.mode = mode;
      // Threads only redraw when their comments are assigned.
      entry.thread.comments = [...entry.thread.comments];
      entry.key = ''; // The next draw restores the saved text.
    }
  }

  dispose() {
    this.controller.dispose();
  }
}

module.exports = { Comments };
