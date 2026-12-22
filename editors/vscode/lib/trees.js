// The two views in the Staged sidebar: proposed files and feedback.
const path = require('node:path');
const vscode = require('vscode');

/** @typedef {import('./model').Model} Model */
/** @typedef {import('./model').ProposedFile} ProposedFile */
/** @typedef {import('./model').Feedback} Feedback */
/** @typedef {{group: string, files: ProposedFile[]}} StatusGroup */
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
 * Proposed files grouped by status, in the order the CLI lists them.
 * @implements {vscode.TreeDataProvider<StatusGroup | ProposedFile>}
 */
class FilesTree {
  /** @param {Model} model */
  constructor(model) {
    this.model = model;
    this.onDidChangeTreeData = /** @type {vscode.Event<any>} */ (model.onDidChange);
  }

  /** @param {StatusGroup | ProposedFile} [element] */
  getChildren(element) {
    if (element) return 'files' in element ? element.files : [];
    /** @type {StatusGroup[]} */
    const groups = [];
    for (const file of this.model.session?.files || []) {
      const group = groups.find((item) => item.group === file.status);
      if (group) group.files.push(file);
      else groups.push({ group: file.status, files: [file] });
    }
    return groups;
  }

  /** @param {StatusGroup | ProposedFile} element */
  getTreeItem(element) {
    if ('files' in element) {
      const item = new vscode.TreeItem(sentence(element.group), vscode.TreeItemCollapsibleState.Expanded);
      item.id = 'group:' + element.group;
      item.description = String(element.files.length);
      return item;
    }
    const { path: file, status, added, removed, summary, original } = element;
    const open = (this.model.session?.comments || []).filter((c) => c.file === file && c.status === 'open').length;
    const folder = path.posix.dirname(file);
    const item = new vscode.TreeItem(path.posix.basename(file));
    item.id = 'file:' + file;
    item.description = [added && `+${added}`, removed && `−${removed}`, open && `● ${open}`, folder !== '.' && folder]
      .filter(Boolean).join('  ');
    item.tooltip = [original === file ? file : `${original} → ${file}`, summary].filter(Boolean).join('\n\n');
    item.iconPath = new vscode.ThemeIcon(STATUS[status]?.icon || 'file', new vscode.ThemeColor(STATUS[status]?.color || 'foreground'));
    item.contextValue = ['file', status !== 'APPLIED' && 'pending', open && 'commented'].filter(Boolean).join('.');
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

module.exports = { FilesTree, FeedbackTree, lineRange };
