// Pure helpers over the hunks `staged serve` reports. No vscode import, so plain Node can test them.
const path = require('node:path');

/**
 * One changed region. Line numbers are 1-based; an empty line list marks an insertion or a removal.
 * @typedef {{index: number, workspace_start: number, workspace_lines: string[], staged_start: number, staged_lines: string[]}} Hunk
 */
/** @typedef {'staged' | 'workspace'} Side */

/**
 * A hunk's extent on one side. `last` is `first - 1` when the hunk has no lines there.
 * @param {Hunk} hunk
 * @param {Side} side
 */
function extent(hunk, side) {
  const first = side === 'staged' ? hunk.staged_start : hunk.workspace_start;
  const count = (side === 'staged' ? hunk.staged_lines : hunk.workspace_lines).length;
  return { first, last: first + count - 1 };
}

/**
 * The hunk at a 1-based line. A hunk without lines on this side sits between two lines and matches either.
 * @param {Hunk[]} hunks
 * @param {Side} side
 * @param {number} line
 * @returns {Hunk | undefined}
 */
function hunkAt(hunks, side, line) {
  const inside = hunks.find((hunk) => {
    const { first, last } = extent(hunk, side);
    return line >= first && line <= last;
  });
  return inside || hunks.find((hunk) => {
    const { first, last } = extent(hunk, side);
    return last < first && (line === first || line === last);
  });
}

/**
 * The next (`step` 1) or previous (`step` -1) hunk from a line, wrapping around.
 * @param {Hunk[]} hunks
 * @param {Side} side
 * @param {number} line
 * @param {1 | -1} step
 * @returns {Hunk | undefined}
 */
function hunkBeside(hunks, side, line, step) {
  const starts = step === 1 ? hunks : [...hunks].reverse();
  return starts.find((hunk) => (step === 1 ? extent(hunk, side).first > line : extent(hunk, side).first < line)) || starts[0];
}

/**
 * Where a line of one side belongs on the other.
 * @param {Hunk[]} hunks
 * @param {number} line 1-based
 * @param {Side} from
 */
function mapLine(hunks, line, from) {
  const to = from === 'staged' ? 'workspace' : 'staged';
  let shift = 0;
  for (const hunk of hunks) {
    const [here, there] = [extent(hunk, from), extent(hunk, to)];
    if (line < here.first) break;
    if (line <= here.last) return Math.max(1, Math.min(there.first + (line - here.first), Math.max(there.first, there.last)));
    shift = there.last - here.last;
  }
  return line + shift;
}

/**
 * The changed lines a selection on one side stands for, as `staged serve` takes them. Selecting all of a hunk's lines
 * means the whole hunk; part of them means those lines and the ones beside them, row by row.
 * @param {Hunk[]} hunks
 * @param {Side} side
 * @param {number} start 1-based first selected line
 * @param {number} end
 * @returns {[Side, number][]}
 */
function selectedLines(hunks, side, start, end) {
  const other = side === 'staged' ? 'workspace' : 'staged';
  /** @type {[Side, number][]} */
  const chosen = [];
  for (const hunk of hunks) {
    const [here, there] = [extent(hunk, side), extent(hunk, other)];
    const empty = here.last < here.first;
    // A hunk without lines on this side is chosen by selecting across the place where it sits.
    const whole = empty ? start <= here.last && end >= here.first : start <= here.first && end >= here.last;
    for (let line = here.first; line <= here.last; line += 1) if (line >= start && line <= end) chosen.push([side, line]);
    for (let line = there.first; line <= there.last; line += 1) {
      const beside = here.first + (line - there.first);
      if (whole || (beside >= start && beside <= end && beside <= here.last)) chosen.push([other, line]);
    }
  }
  return chosen;
}

/**
 * A hunk as a Markdown diff block. In a reversed session the staged side is the old one.
 * @param {Hunk} hunk
 * @param {boolean} reversed
 * @param {{before: string[], after: string[]}} [context] unchanged lines around the hunk
 */
function hunkMarkdown(hunk, reversed, context = { before: [], after: [] }) {
  const [before, after] = reversed ? [hunk.staged_lines, hunk.workspace_lines] : [hunk.workspace_lines, hunk.staged_lines];
  const body = [
    ...context.before.map((text) => ' ' + text), ...before.map((text) => '-' + text),
    ...after.map((text) => '+' + text), ...context.after.map((text) => ' ' + text),
  ].join('\n');
  // The fence must be longer than any run of backticks in the code it wraps.
  const longest = Math.max(2, ...(body.match(/`+/g) || []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}diff\n${body}\n${fence}`;
}

/**
 * The unchanged lines next to a hunk, never reaching into the hunks beside it.
 * @param {string[]} lines the workspace file
 * @param {Hunk[]} hunks
 * @param {Hunk} hunk
 * @param {number} [count] lines wanted on each side
 */
function hunkContext(lines, hunks, hunk, count = 3) {
  const { first, last } = extent(hunk, 'workspace');
  const previous = hunks[hunk.index - 1];
  const next = hunks[hunk.index + 1];
  const top = Math.max(previous ? extent(previous, 'workspace').last : 0, first - 1 - count);
  const bottom = Math.min(next ? extent(next, 'workspace').first - 1 : lines.length, last + count);
  return { before: lines.slice(top, first - 1), after: lines.slice(last, bottom) };
}

/**
 * `+3 −1` as a reviewer reads it.
 * @param {Hunk} hunk
 * @param {boolean} reversed
 */
function hunkCounts(hunk, reversed) {
  const [removed, added] = reversed
    ? [hunk.staged_lines.length, hunk.workspace_lines.length]
    : [hunk.workspace_lines.length, hunk.staged_lines.length];
  return [added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(' ');
}

/**
 * The CLI reports real paths; an editor may have opened the folder through a symlink.
 * Rewrites a path under the folder's real location to the path the editor uses.
 * @param {string} file
 * @param {string} realFolder
 * @param {string} openedFolder
 */
function asOpened(file, realFolder, openedFolder) {
  const relative = path.relative(realFolder, file);
  return relative.startsWith('..') || path.isAbsolute(relative) ? file : path.join(openedFolder, relative);
}

/**
 * The part of a single line a selection covers, or undefined when it is empty or the whole line.
 * @param {string} text
 * @param {number} start
 * @param {number} end
 */
function focusedText(text, start, end) {
  const focus = text.slice(start, end).trim();
  return focus && focus !== text.trim() ? focus : undefined;
}

/**
 * A folder row: its path, its label, what is directly inside, and every file below it.
 * @template {{path: string}} T
 * @typedef {{folder: string, label: string, children: (Folder<T> | T)[], covers: T[]}} Folder
 */

/**
 * Files as a folder tree, laid out as `staged tui` does: folders before files, both by name, and a chain of folders
 * that each hold only one folder as a single row.
 * @template {{path: string}} T
 * @param {T[]} files
 * @returns {(Folder<T> | T)[]}
 */
function folderTree(files) {
  /**
   * @param {T[]} inside files below `prefix`
   * @param {string} prefix
   * @returns {(Folder<T> | T)[]}
   */
  const walk = (inside, prefix) => {
    /** @type {Map<string, T[]>} */
    const folders = new Map();
    /** @type {T[]} */
    const here = [];
    for (const file of inside) {
      const rest = file.path.slice(prefix.length);
      const end = rest.indexOf('/');
      if (end < 0) here.push(file);
      else folders.set(rest.slice(0, end), [...(folders.get(rest.slice(0, end)) || []), file]);
    }
    const rows = [...folders.keys()].sort().map((name) => {
      const covers = folders.get(name) || [];
      const folder = `${prefix}${name}/`;
      const children = walk(covers, folder);
      const [only] = children;
      if (children.length === 1 && 'folder' in only) return { ...only, label: `${name}/${only.label}` };
      return { folder, label: name, children, covers };
    });
    return [...rows, ...here.sort((a, b) => (a.path < b.path ? -1 : 1))];
  };
  return walk(files, '');
}

/**
 * Breaks text into rows of whole words, for tree views, which never wrap a label.
 * @param {string} text
 * @param {number} [width]
 */
function wrap(text, width = 34) {
  /** @type {string[]} */
  const rows = [];
  for (const line of text.split('\n').filter((item) => item.trim())) {
    let row = '';
    for (const word of line.trim().split(/\s+/)) {
      if (row && row.length + 1 + word.length > width) {
        rows.push(row);
        row = word;
      } else row = row ? `${row} ${word}` : word;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * What a session is called in the UI: the request behind it, else its summary, else its ID.
 * @param {{session: string, summary: string, intent: {text: string}}} session
 * @param {number} [limit]
 */
function sessionName({ session, summary, intent }, limit = 80) {
  const name = (intent.text.trim() || summary.trim() || session).split('\n')[0];
  return name.length > limit ? name.slice(0, limit - 1).trimEnd() + '…' : name;
}

module.exports = { folderTree, wrap, sessionName, extent, hunkAt, hunkBeside, mapLine, selectedLines, hunkMarkdown, hunkContext, hunkCounts, asOpened, focusedText };
