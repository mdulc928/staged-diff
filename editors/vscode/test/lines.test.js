const assert = require('node:assert/strict');
const { test } = require('node:test');
const { asOpened, focusedText, folderTree, hunkAt, hunkBeside, hunkContext, hunkCounts, hunkMarkdown, mapLine, selectedLines, sessionName, wrap } = require('../lib/lines');

// Workspace a b c d e; staged A1 A2 b c x d (a replaced by two lines, x inserted before d, e removed).
const HUNKS = [
  { index: 0, workspace_start: 1, workspace_lines: ['a'], staged_start: 1, staged_lines: ['A1', 'A2'] },
  { index: 1, workspace_start: 4, workspace_lines: [], staged_start: 5, staged_lines: ['x'] },
  { index: 2, workspace_start: 5, workspace_lines: ['e'], staged_start: 7, staged_lines: [] },
];

test('finds the hunk at a line, including hunks with no lines on that side', () => {
  const at = (side, line) => hunkAt(HUNKS, side, line)?.index;
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => at('workspace', n)), [0, undefined, 1, 1, 2]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => at('staged', n)), [0, 0, undefined, undefined, 1, 2, 2]);
});

test('steps between hunks and wraps', () => {
  assert.equal(hunkBeside(HUNKS, 'workspace', 1, 1)?.index, 1);
  assert.equal(hunkBeside(HUNKS, 'workspace', 5, 1)?.index, 0);
  assert.equal(hunkBeside(HUNKS, 'workspace', 1, -1)?.index, 2);
  assert.equal(hunkBeside([], 'workspace', 1, 1), undefined);
});

test('maps lines between the sides', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => mapLine(HUNKS, n, 'staged')), [1, 1, 2, 3, 4, 4]);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => mapLine(HUNKS, n, 'workspace')), [1, 3, 4, 6, 7]);
  assert.equal(mapLine([], 9, 'staged'), 9);
});

test('turns a selection into the changed lines it stands for', () => {
  const hunks = [{ index: 0, workspace_start: 2, workspace_lines: ['a', 'b', 'c'], staged_start: 2, staged_lines: ['A', 'B'] }];
  assert.deepEqual(selectedLines(hunks, 'staged', 2, 2), [['staged', 2], ['workspace', 2]]);
  assert.deepEqual(selectedLines(hunks, 'staged', 1, 9), [['staged', 2], ['staged', 3], ['workspace', 2], ['workspace', 3], ['workspace', 4]]);
  assert.deepEqual(selectedLines(hunks, 'workspace', 4, 4), [['workspace', 4]]);
  assert.deepEqual(selectedLines(hunks, 'workspace', 5, 9), []);
  assert.deepEqual(selectedLines([HUNKS[1]], 'workspace', 3, 4), [['staged', 5]]);
  assert.deepEqual(selectedLines([HUNKS[1]], 'workspace', 4, 4), []);
});

test('writes a hunk as a diff block in reading order', () => {
  assert.equal(hunkMarkdown(HUNKS[0], false), '```diff\n-a\n+A1\n+A2\n```');
  assert.equal(hunkMarkdown(HUNKS[0], true), '```diff\n-A1\n-A2\n+a\n```');
  const fenced = { ...HUNKS[1], staged_lines: ['````js'] };
  assert.ok(hunkMarkdown(fenced, false).startsWith('`````diff\n'));
  assert.deepEqual([hunkCounts(HUNKS[0], false), hunkCounts(HUNKS[2], false), hunkCounts(HUNKS[2], true)], ['+2 −1', '−1', '+1']);
});

test('surrounds a hunk with unchanged lines only', () => {
  const lines = ['a', 'b', 'c', 'd', 'e'];
  const context = (index, count) => hunkContext(lines, HUNKS, HUNKS[index], count);
  assert.deepEqual(context(0), { before: [], after: ['b', 'c'] });
  assert.deepEqual(context(1), { before: ['b', 'c'], after: ['d'] });
  assert.deepEqual(context(2, 1), { before: ['d'], after: [] });
  assert.equal(hunkMarkdown(HUNKS[1], false, context(1)), '```diff\n b\n c\n+x\n d\n```');
});

test('keeps the path the editor opened', { skip: process.platform === 'win32' }, () => {
  assert.equal(asOpened('/private/tmp/r/a.py', '/private/tmp/r', '/tmp/r'), '/tmp/r/a.py');
  assert.equal(asOpened('/elsewhere/a.py', '/private/tmp/r', '/tmp/r'), '/elsewhere/a.py');
});

test('lays files out as folders first, with lone folders on one row', () => {
  const files = ['README.md', 'src/pkg/cli/main.py', 'src/pkg/cli/args.py', 'src/pkg/tui.py', 'a/b/c.txt'].map((path) => ({ path }));
  /** @param {any} node */
  const show = (node) => ('folder' in node ? [node.label, node.folder, node.covers.length, node.children.map(show)] : node.path);
  assert.deepEqual(folderTree(files).map(show), [
    ['a/b', 'a/b/', 1, ['a/b/c.txt']],
    ['src/pkg', 'src/pkg/', 3, [['cli', 'src/pkg/cli/', 2, ['src/pkg/cli/args.py', 'src/pkg/cli/main.py']], 'src/pkg/tui.py']],
    'README.md',
  ]);
  assert.deepEqual(folderTree([]), []);
});

test('names a session by its intent, then its summary, then its ID', () => {
  const session = { session: 'abc', summary: 'What changed', intent: { text: 'Why\nmore' } };
  assert.equal(sessionName(session), 'Why');
  assert.equal(sessionName({ ...session, intent: { text: '' } }), 'What changed');
  assert.equal(sessionName({ session: 'abc', summary: ' ', intent: { text: '' } }), 'abc');
  assert.equal(sessionName({ ...session, intent: { text: 'one two three' } }, 8), 'one two…');
});

test('wraps text into rows of whole words', () => {
  assert.deepEqual(wrap('one two three\n\n  four', 7), ['one two', 'three', 'four']);
  assert.deepEqual(wrap('unbreakable a', 4), ['unbreakable', 'a']);
  assert.deepEqual(wrap(' '), []);
});

test('quotes a selection only when it is part of the line', () => {
  assert.equal(focusedText('  return 42', 9, 11), '42');
  assert.equal(focusedText('  return 42', 0, 11), undefined);
  assert.equal(focusedText('  return 42', 4, 4), undefined);
});
