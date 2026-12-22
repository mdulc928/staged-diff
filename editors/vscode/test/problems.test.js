const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readProblems } = require('../lib/problems');

/** Problems as `path:line:column severity message` for one failed check. */
const read = (tool, text, path = 'src/a.py') => readProblems([{ path, tool, ok: false, diagnostics: [text] }])
  .map((item) => `${item.path}:${item.line}:${item.column} ${item.severity} ${item.message}`);

test('reads the output of each checker', () => {
  assert.deepEqual(read('python-ast', "src/a.py:3:1: ImportError: cannot resolve relative import 'x'"), ["src/a.py:3:1 error ImportError: cannot resolve relative import 'x'"]);
  assert.deepEqual(read('ruff', 'src/a.py:1:8: F401 `os` imported but unused\nFound 1 error.'), ['src/a.py:1:8 error F401 `os` imported but unused']);
  assert.deepEqual(read('ruff', 'F401 [*] `os` imported but unused\n --> src/a.py:1:8\n  |\n1 | import os\n  |        ^^\n\nFound 1 error.'), ['src/a.py:1:8 error F401 [*] `os` imported but unused']);
  assert.deepEqual(read('mypy', 'src/a.py:4: error: Bad\nsrc/a.py:4: note: See docs\nFound 1 error in 1 file'), ['src/a.py:4:1 error error: Bad', 'src/a.py:4:1 info note: See docs']);
  assert.deepEqual(read('tsc', "web/b.ts(2,7): error TS2322: No.\n  Because.\n", 'tsconfig.staged.json'), ['web/b.ts:2:7 error error TS2322: No.']);
  assert.deepEqual(read('eslint', '\nweb/b.js\n  1:7  error    Unused  no-unused-vars\n  2:1  warning  Old  no-var\n\n✖ 2 problems', 'web/b.js'), ['web/b.js:1:7 error Unused  no-unused-vars', 'web/b.js:2:1 warning Old  no-var']);
  assert.deepEqual(read('biome', 'web/b.ts:1:7 lint/style/useConst  FIXABLE  ━━━━\n\n  × Use const.\n', 'web/b.ts'), ['web/b.ts:1:7 error Use const. (lint/style/useConst  FIXABLE)']);
  assert.deepEqual(read('clang', "a.c:1:2: warning: unused\na.c:3:4: error: nope", 'a.c'), ['a.c:1:2 warning warning: unused', 'a.c:3:4 error error: nope']);
});

test('keeps output it does not recognise, and skips checks that passed', () => {
  assert.deepEqual(read('custom', 'it broke\nbadly'), ['src/a.py:1:1 error it broke\nbadly']);
  assert.deepEqual(read('custom', ''), ['src/a.py:1:1 error custom failed without a message.']);
  assert.deepEqual(readProblems([{ path: 'a.py', tool: 'ruff', ok: true, diagnostics: [] }]), []);
});
