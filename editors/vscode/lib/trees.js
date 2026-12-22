// The views in the Staged sidebar: the list of sessions, and one session's files and feedback.
const path = require('node:path');
const vscode = require('vscode');
const { folderTree, sessionName, wrap } = require('./lines');

/** @typedef {import('./model').Model} Model */
/** @typedef {import('./model').ProposedFile} ProposedFile */
/** @typedef {import('./model').Feedback} Feedback */
/** @typedef {import('./model').SessionRow} SessionRow */
/** @typedef {{group: string, files: ProposedFile[]}} StatusGroup */
/** @typedef {import('./lines').Folder<ProposedFile>} Folder */
/** @typedef {{done: SessionRow[]}} DoneGroup */
/** @typedef {{back: true}} Back the row that returns to the list of sessions */
/** @typedef {{note: string, icon?: string, link?: string}} Note one row of text under a file or session */
/** @typedef {{commentsOn: string, comments: Feedback[]}} FeedbackGroup */

/** Theme colour and icon per status, as in the CLI's own output. */
const STATUS = /** @type {Record<string, {icon: string, color: string}>} */ ({
  'NEW FILE': { icon: 'diff-added', color: 'gitDecoration.addedResourceForeground' },
  MODIFIED: { icon: 'diff-modified', color: 'gitDecoration.modifiedResourceForeground' },
  RENAMED: { icon: 'diff-renamed', color: 'gitDecoration.renamedResourceForeground' },
  RELOCATED: { icon: 'diff-renamed', color: 'gitDecoration.renamedResourceForeground' },
  DELETED: { icon: 'diff-removed', color: 'gitDecoration.deletedResourceForeground' },
  MISSING: { icon: 'warning', color: 'list.warningForeground' },
  APPLIED: { icon: 'pass-filled', color: 'testing.iconPassed' },
});

/**
 * `NEW FILE` as `New file`.
 * @param {string} status
 */
const sentence = (status) => status[0] + status.slice(1).toLowerCase();

/**
 * @param {Feedback} comment
 */
const lineRange = (comment) => (comment.current_start === comment.current_end
  ? `L${comment.current_start}` : `L${comment.current_start}–${comment.current_end}`);

/**
 * Text as rows; the first carries the icon.
 * @param {string} text
 * @param {string} icon
 * @returns {Note[]}
 */
const notes = (text, icon) => wrap(text).map((note, index) => ({ note, icon: index ? 'blank' : icon }));

/** @param {Note} element */
function noteItem({ note, icon, link }) {
  const item = new vscode.TreeItem('');
  item.description = note; // Dimmed, so names stand out from the text under them.
  item.tooltip = note;
  if (icon) item.iconPath = new vscode.ThemeIcon(icon, new vscode.ThemeColor('descriptionForeground'));
  if (link) item.command = { command: 'vscode.open', title: 'Open Link', arguments: [vscode.Uri.parse(link)] };
  return item;
}

/**
 * Expanded when details are on. The state is part of the ID because VS Code remembers what each ID was last.
 * @param {vscode.TreeItem} item
 * @param {string} id
 * @param {boolean} hasNotes
 * @param {boolean} details
 */
function withDetails(item, id, hasNotes, details) {
  item.id = `${id}${details ? ':details' : ''}`;
  if (hasNotes) item.collapsibleState = details ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed;
}

/**
 * This worktree's sessions by intent: open ones first, finished ones in a group of their own.
 * @implements {vscode.TreeDataProvider<SessionRow | DoneGroup | Note>}
 */
class SessionsTree {
  /** @param {Model} model */
  constructor(model) {
    this.model = model;
    this.onDidChangeTreeData = /** @type {vscode.Event<any>} */ (model.onDidChange);
  }

  /** @param {SessionRow | DoneGroup | Note} [element] */
  getChildren(element) {
    if (!element) {
      const done = this.model.sessions.filter((row) => row.done_at !== null);
      return [...this.model.sessions.filter((row) => row.done_at === null), ...(done.length ? [{ done }] : [])];
    }
    if ('done' in element) return element.done;
    return 'session' in element ? this.notes(element) : [];
  }

  /**
   * The full intent, which the label cuts short, then references and summary.
   * @param {SessionRow} row
   * @returns {Note[]}
   */
  notes(row) {
    const intent = row.intent.text.trim();
    return [
      ...(intent ? notes(intent, 'target') : []),
      ...row.intent.refs.map((ref) => ({ note: ref, icon: 'link', link: /^https?:/.test(ref) ? ref : undefined })),
      ...(row.summary.trim() ? notes(row.summary, 'note') : []),
    ];
  }

  /** @param {SessionRow | DoneGroup | Note} element */
  getTreeItem(element) {
    if ('note' in element) return noteItem(element);
    if ('done' in element) {
      const item = new vscode.TreeItem('Done', vscode.TreeItemCollapsibleState.Collapsed);
      item.id = 'done';
      item.description = String(element.done.length);
      return item;
    }
    const { session, changes, open_comments: open, branch, reverse, done_at: done, intent, summary } = element;
    const current = session === this.model.session?.session;
    const item = new vscode.TreeItem(sessionName(element));
    withDetails(item, 'session:' + session, this.notes(element).length > 0, this.model.details);
    item.description = [`${changes} file${changes === 1 ? '' : 's'}`, open && `● ${open}`, reverse && 'reversed'].filter(Boolean).join('  ');
    item.tooltip = [intent.text || summary, `Session ${session}`, branch && `Branch ${branch}`,
      element.since && `Changes since ${element.since.ref}`,
      done && `Done ${new Date(done * 1000).toLocaleString()}`].filter(Boolean).join('\n\n');
    item.iconPath = done !== null ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'))
      : new vscode.ThemeIcon(current ? 'circle-filled' : 'circle-outline', current ? new vscode.ThemeColor('charts.blue') : undefined);
    item.contextValue = done !== null ? 'sessionDone' : 'sessionOpen';
    item.command = { command: 'staged.openSession', title: 'Open Session', arguments: [element] };
    return item;
  }
}

/**
 * Proposed files, grouped by status in the order the CLI lists them or as a folder tree.
 * @implements {vscode.TreeDataProvider<Back | StatusGroup | Folder | ProposedFile | Note>}
 */
class FilesTree {
  /** @param {Model} model */
  constructor(model) {
    this.model = model;
    this.onDidChangeTreeData = /** @type {vscode.Event<any>} */ (model.onDidChange);
  }

  /** @param {Back | StatusGroup | Folder | ProposedFile | Note} [element] */
  getChildren(element) {
    if (element) {
      if ('files' in element) return element.files;
      if ('folder' in element) return element.children;
      return 'summary' in element ? notes(element.summary, 'note') : [];
    }
    const files = this.model.session?.files || [];
    /** @type {StatusGroup[]} */
    const groups = [];
    for (const file of files) {
      const group = groups.find((item) => item.group === file.status);
      if (group) group.files.push(file);
      else groups.push({ group: file.status, files: [file] });
    }
    // A row, because VS Code hides a view's title buttons until the pointer is over it.
    return this.model.session ? [/** @type {Back} */ ({ back: true }), ...(this.model.tree ? folderTree(files) : groups)] : [];
  }

  /**
   * Counts for one file or everything in a folder or group: added and removed lines, and open comments.
   * @param {ProposedFile[]} files
   */
  counts(files) {
    const paths = new Set(files.map((file) => file.path));
    const added = files.reduce((sum, file) => sum + file.added, 0);
    const removed = files.reduce((sum, file) => sum + file.removed, 0);
    const open = (this.model.session?.comments || []).filter((c) => paths.has(c.file) && c.status === 'open').length;
    return { open, shown: [added && `+${added}`, removed && `−${removed}`, open && `● ${open}`] };
  }

  /** @param {Back | StatusGroup | Folder | ProposedFile | Note} element */
  getTreeItem(element) {
    if ('back' in element) {
      const item = new vscode.TreeItem('All Sessions');
      item.id = 'back';
      item.iconPath = new vscode.ThemeIcon('arrow-left');
      item.description = String(this.model.sessions.length);
      item.command = { command: 'staged.showSessions', title: 'All Sessions' };
      return item;
    }
    if ('note' in element) return noteItem(element);
    if ('files' in element || 'folder' in element) {
      const [label, id, files] = 'files' in element
        ? [sentence(element.group), 'group:' + element.group, element.files] : [element.label, 'folder:' + element.folder, element.covers];
      const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = id;
      item.description = [files.length, ...this.counts(files).shown].filter(Boolean).join('  ');
      if ('folder' in element) item.iconPath = vscode.ThemeIcon.Folder;
      return item;
    }
    const { path: file, status, summary, original } = element;
    const { open, shown } = this.counts([element]);
    const folder = path.posix.dirname(file);
    const item = new vscode.TreeItem(path.posix.basename(file));
    withDetails(item, 'file:' + file, Boolean(summary.trim()), this.model.details);
    item.description = [...shown, !this.model.tree && folder !== '.' && folder].filter(Boolean).join('  ');
    item.tooltip = [`${original === file ? file : `${original} → ${file}`} (${status.toLowerCase()})`, summary].filter(Boolean).join('\n\n');
    item.iconPath = new vscode.ThemeIcon(STATUS[status]?.icon || 'file', new vscode.ThemeColor(STATUS[status]?.color || 'foreground'));
    item.contextValue = ['file', element.staged && 'staged', status !== 'APPLIED' && 'pending', open && 'commented'].filter(Boolean).join('.');
    item.command = { command: 'staged.openDiff', title: 'Open Diff', arguments: [element] };
    return item;
  }
}

/**
 * Feedback grouped by file.
 * @implements {vscode.TreeDataProvider<FeedbackGroup | Feedback>}
 */
class FeedbackTree {
  /** @param {Model} model */
  constructor(model) {
    this.model = model;
    this.onDidChangeTreeData = /** @type {vscode.Event<any>} */ (model.onDidChange);
  }

  /** @param {FeedbackGroup | Feedback} [element] */
  getChildren(element) {
    if (element) return 'comments' in element ? element.comments : [];
    /** @type {Map<string, Feedback[]>} */
    const files = new Map();
    for (const comment of this.model.session?.comments || []) {
      files.set(comment.file, [...(files.get(comment.file) || []), comment]);
    }
    return [...files].sort(([a], [b]) => a.localeCompare(b)).map(([commentsOn, comments]) => ({
      commentsOn, comments: comments.sort((a, b) => a.current_start - b.current_start),
    }));
  }

  /** @param {FeedbackGroup | Feedback} element */
  getTreeItem(element) {
    if ('comments' in element) {
      const item = new vscode.TreeItem(element.commentsOn, vscode.TreeItemCollapsibleState.Expanded);
      item.id = 'feedback:' + element.commentsOn;
      return item;
    }
    const resolved = element.status === 'resolved';
    const item = new vscode.TreeItem(element.comment.split('\n')[0]);
    item.id = element.id;
    item.description = [element.id, lineRange(element), element.outdated && 'outdated'].filter(Boolean).join(' · ');
    item.tooltip = element.comment;
    item.iconPath = resolved
      ? new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed')) : new vscode.ThemeIcon('comment');
    item.contextValue = resolved ? 'feedbackResolved' : 'feedbackOpen';
    item.command = { command: 'staged.comment.reveal', title: 'Go to Feedback', arguments: [element] };
    return item;
  }
}

module.exports = { SessionsTree, FilesTree, FeedbackTree, lineRange };
