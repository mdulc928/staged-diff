// What the suites share inside VS Code.
const fs = require('node:fs');

/**
 * Waits for a condition the editor or the server reaches in its own time.
 * @param {string} what
 * @param {() => any} check
 */
async function until(what, check) {
  for (const end = Date.now() + 10000; Date.now() < end;) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for ' + what);
}

/**
 * Runs tests in order and writes the results where run.js reads them.
 * @param {[string, () => Promise<void>][]} tests
 */
async function report(tests) {
  let failed = 0;
  /** @param {string} line */
  const write = (line) => fs.appendFileSync(String(process.env.STAGED_TEST_REPORT), line + '\n');
  for (const [name, test] of tests) {
    try {
      await test();
      write('ok ' + name);
    } catch (error) {
      failed += 1;
      write(`not ok ${name}\n${error instanceof Error ? error.stack : error}`);
    }
  }
  write(`${failed ? 'failed' : 'passed'} ${tests.length - failed} of ${tests.length}`);
}

module.exports = { report, until };
