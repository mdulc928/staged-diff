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
 * Where a line of the staged file belongs in the workspace file.
 * @param {Hunk[]} hunks
 * @param {number} line 1-based staged line
 */
function stagedToWorkspace(hunks, line) {
  let shift = 0;
  for (const hunk of hunks) {
    const staged = extent(hunk, 'staged');
    if (line < staged.first) break;
    if (line <= staged.last) {
      const workspace = extent(hunk, 'workspace');
      return Math.max(1, Math.min(workspace.first + (line - staged.first), Math.max(workspace.first, workspace.last)));
    }
    shift = hunk.workspace_lines.length - hunk.staged_lines.length + (hunk.workspace_start - hunk.staged_start);
  }
  return line + shift;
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

module.exports = { extent, hunkAt, hunkBeside, stagedToWorkspace, hunkMarkdown, hunkContext, hunkCounts, asOpened, focusedText };
