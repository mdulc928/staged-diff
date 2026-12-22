// Runs one CLI command to its end. `staged serve` answers one request at a time, so slow commands get their own process.
const { spawn } = require('node:child_process');

/**
 * @typedef {{command: string, cwd: string, args: string[], input?: string, signal?: AbortSignal}} Run
 */

/**
 * @param {Run} options
 * @returns {Promise<string>} standard output; rejects with the command's own message when it fails without output
 */
function runCli({ command, cwd, args, input = '', signal }) {
  return new Promise((resolve, reject) => {
    // npm installs a .cmd shim on Windows, which only a shell can run.
    const windows = process.platform === 'win32';
    /** @param {string} value */
    const quoted = (value) => (windows ? `"${value.replace(/"/g, '""')}"` : value);
    const child = spawn(quoted(command), args.map(quoted), { cwd, shell: windows, windowsHide: true, signal });
    const [out, err] = [/** @type {Buffer[]} */ ([]), /** @type {Buffer[]} */ ([])];
    child.stdout.on('data', (data) => out.push(data));
    child.stderr.on('data', (data) => err.push(data));
    child.stdin.on('error', () => {}); // The command may finish without reading its input.
    child.on('error', reject);
    child.on('close', (code) => {
      const [stdout, stderr] = [out, err].map((parts) => Buffer.concat(parts).toString('utf8').trim());
      // `check` and `compose` exit 1 with a report on standard output; that report is the answer.
      if (code && !stdout) reject(new Error(stderr.replace(/^(Error|staged[^:]*: error): /m, '') || `staged ${args[0]} failed (exit ${code}).`));
      else resolve(stdout);
    });
    child.stdin.end(input);
  });
}

module.exports = { runCli };
