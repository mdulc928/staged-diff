const assert = require('node:assert/strict');
const { test } = require('node:test');
const { asOpened, focusedText, hunkAt, hunkBeside, hunkContext, hunkCounts, hunkMarkdown, stagedToWorkspace } = require('../lib/lines');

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

test('maps staged lines to workspace lines', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => stagedToWorkspace(HUNKS, n)), [1, 1, 2, 3, 4, 4]);
  assert.equal(stagedToWorkspace([], 9), 9);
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

test('quotes a selection only when it is part of the line', () => {
  assert.equal(focusedText('  return 42', 9, 11), '42');
  assert.equal(focusedText('  return 42', 0, 11), undefined);
  assert.equal(focusedText('  return 42', 4, 4), undefined);
});
