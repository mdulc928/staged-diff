// Runs `staged serve` and speaks JSON-RPC with it: one JSON object per line.
const { spawn } = require('node:child_process');
const readline = require('node:readline');

/** Error code `staged serve` uses for a question the user must answer first. */
const CONFIRM = 2;

/** A failed request, with the server's error code. */
class RequestError extends Error {
  /**
   * @param {string} message
   * @param {number} code
   */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** The CLI is missing, too old, or stopped. */
class ServerError extends Error {}

/** One `staged serve` process, started on the first request and again after it stops. */
class Client {
  /**
   * @param {{command: string, cwd: string, log: (text: string) => void, onChanged: (what: string[]) => void}} options
   */
  constructor(options) {
    this.options = options;
    /** @type {import('node:child_process').ChildProcessWithoutNullStreams | undefined} */
    this.process = undefined;
    /** @type {Map<number, {resolve: (value: any) => void, reject: (error: Error) => void}>} */
    this.pending = new Map();
    this.nextId = 0;
  }

  /** Starts the process and wires its streams. */
  start() {
    const { command, cwd, log } = this.options;
    // npm installs a .cmd shim on Windows, which only a shell can run.
    const windows = process.platform === 'win32';
    const child = spawn(windows ? `"${command}"` : command, ['serve'], { cwd, shell: windows, windowsHide: true });
    this.process = child;
    let stderr = '';
    /** @param {Error} error */
    const stopped = (error) => {
      if (this.process !== child) return;
      this.process = undefined;
      for (const { reject } of this.pending.values()) reject(error);
      this.pending.clear();
    };
    child.on('error', (error) => {
      const missing = /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT';
      stopped(new ServerError(missing ? `Cannot find the staged CLI at "${command}". Install it or set staged.path.` : error.message));
    });
    child.stderr.on('data', (data) => {
      stderr = (stderr + data).slice(-4000);
      log(String(data).trimEnd());
    });
    // Writes to a stopped process fail here; the close handler reports why.
    child.stdin.on('error', () => {});
    child.on('close', (code) => {
      const old = /invalid choice: '?serve/.test(stderr);
      stopped(new ServerError(old
        ? `The staged CLI at "${command}" has no serve command. Update it or set staged.path.`
        : `staged serve stopped (exit ${code}). ${stderr.trim().split('\n').pop() || ''}`.trim()));
    });
    readline.createInterface({ input: child.stdout }).on('line', (line) => this.receive(line));
  }

  /** @param {string} line */
  receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.options.log('Unreadable message: ' + line);
      return;
    }
    if (message.method === 'changed') {
      this.options.onChanged(message.params.what);
      return;
    }
    const waiting = this.pending.get(message.id);
    this.pending.delete(message.id);
    if (message.error) waiting?.reject(new RequestError(message.error.message, message.error.code));
    else waiting?.resolve(message.result);
  }

  /**
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @returns {Promise<any>}
   */
  request(method, params = {}) {
    if (!this.process) this.start();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process?.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  /** Closing standard input is how the server is told to exit. */
  dispose() {
    this.process?.stdin.end();
  }
}

module.exports = { Client, RequestError, ServerError, CONFIRM };
