// A session's intent and summaries as documents: open one like any file, and saving it writes it through the CLI.
const vscode = require('vscode');

/** @typedef {import('./model').Model} Model */
/** @typedef {(args: string[], input?: string) => Promise<string>} Cli */

/** Scheme of these documents: `/<session>/Intent.md`, `/<session>/Summary.md` and `/<session>/files/<path>.md`. */
const TEXT = 'staged-text';

/**
 * @implements {vscode.FileSystemProvider}
 */
class Texts {
  /**
   * @param {Model} model
   * @param {Cli} cli
   */
  constructor(model, cli) {
    this.model = model;
    this.cli = cli;
    /** @type {vscode.EventEmitter<vscode.FileChangeEvent[]>} */
    this.changes = new vscode.EventEmitter();
    this.onDidChangeFile = this.changes.event;
    /** @type {Map<string, {text: string, mtime: number}>} */
    this.known = new Map();
    this.subscription = model.onDidChange(() => void this.poll());
  }

  /**
   * @param {string} session
   * @param {string} [file] a proposed path for its summary, or nothing for the session's
   */
  static summaryUri(session, file) {
    return vscode.Uri.from({ scheme: TEXT, path: file ? `/${session}/files/${file}.md` : `/${session}/Summary.md` });
  }

  /** @param {string} session */
  static intentUri(session) {
    return vscode.Uri.from({ scheme: TEXT, path: `/${session}/Intent.md` });
  }

  /**
   * @param {vscode.Uri} uri
   * @returns {{session: string, intent: boolean, file?: string}}
   */
  parse(uri) {
    const [, session, ...rest] = uri.path.split('/');
    const name = rest.join('/');
    if (name === 'Intent.md') return { session, intent: true };
    if (name === 'Summary.md') return { session, intent: false };
    if (rest[0] === 'files' && name.endsWith('.md')) return { session, intent: false, file: name.slice('files/'.length, -'.md'.length) };
    throw vscode.FileSystemError.FileNotFound(uri);
  }

  /**
   * The text now, with a new time only when it changed: that is how VS Code notices an agent's edit.
   * @param {vscode.Uri} uri
   */
  async read(uri) {
    const { session, intent, file } = this.parse(uri);
    const loaded = await this.model.request('session', { session }).catch(() => { throw vscode.FileSystemError.FileNotFound(uri); });
    const entry = file && loaded.files.find((/** @type {{path: string}} */ item) => item.path === file);
    if (file && !entry) throw vscode.FileSystemError.FileNotFound(uri);
    const text = intent ? loaded.intent.text : entry ? entry.summary : loaded.summary;
    const before = this.known.get(uri.toString());
    const now = before && before.text === text ? before : { text: String(text), mtime: Date.now() };
    this.known.set(uri.toString(), now);
    return now;
  }

  /** Reports the open texts that changed since they were last read. */
  async poll() {
    const open = new Set(vscode.workspace.textDocuments.filter((item) => item.uri.scheme === TEXT).map((item) => item.uri.toString()));
    for (const [key, before] of [...this.known]) {
      if (!open.has(key)) {
        this.known.delete(key);
        continue;
      }
      const uri = vscode.Uri.parse(key);
      const now = await this.read(uri).catch(() => undefined);
      if (!now) this.known.delete(key);
      if (now !== before) this.changes.fire([{ uri, type: now ? vscode.FileChangeType.Changed : vscode.FileChangeType.Deleted }]);
    }
  }

  /** @param {vscode.Uri} uri */
  async stat(uri) {
    const { text, mtime } = await this.read(uri);
    return { type: vscode.FileType.File, ctime: 0, mtime, size: Buffer.byteLength(text) };
  }

  /** @param {vscode.Uri} uri */
  async readFile(uri) {
    return Buffer.from((await this.read(uri)).text);
  }

  /**
   * @param {vscode.Uri} uri
   * @param {Uint8Array} content
   */
  async writeFile(uri, content) {
    const { session, intent, file } = this.parse(uri);
    const text = Buffer.from(content).toString('utf8');
    await this.cli([intent ? 'intent' : 'summarize', '-s', session, ...(file ? [`--file=${file}`] : []), '--stdin'], text);
    await this.model.refresh();
  }

  watch() {
    return new vscode.Disposable(() => {});
  }

  /** @returns {never} */
  refuse() {
    throw vscode.FileSystemError.NoPermissions('Only the text can be changed.');
  }

  createDirectory() { this.refuse(); }

  delete() { this.refuse(); }

  rename() { this.refuse(); }

  /** @returns {[string, vscode.FileType][]} */
  readDirectory() { return []; }

  dispose() {
    this.subscription.dispose();
    this.changes.dispose();
  }
}

module.exports = { Texts, TEXT };
