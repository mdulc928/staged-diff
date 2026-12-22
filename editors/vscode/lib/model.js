// What the extension knows about the loaded session, kept in step with `staged serve`.
const fs = require('node:fs');
const vscode = require('vscode');
const { Client, ServerError } = require('./client');
const { asOpened } = require('./lines');

/** @typedef {import('./lines').Hunk} Hunk */
/** @typedef {import('./lines').Side} Side */
/** @typedef {{ref: string, commit: string}} Revision */
/** @typedef {{path: string, original: string, status: string, summary: string, staged: string | null, workspace: string, added: number, removed: number}} ProposedFile */
/** @typedef {{id: string, file: string, side: Side, comment: string, status: 'open' | 'resolved', current_start: number, current_end: number, outdated: boolean, created_at: number}} Feedback */
/** @typedef {{session: string, branch: string | null, reverse: boolean, done_at: number | null, since: Revision | null, base: Revision | null, summary: string, intent: {text: string, refs: string[]}, files: ProposedFile[], comments: Feedback[], undo: {target: string, paths: string[]} | null}} LoadedSession */
/** @typedef {{session: string, changes: number, branch: string | null, reverse: boolean, done_at: number | null, since: Revision | null, summary: string, intent: {text: string, refs: string[]}, open_comments: number}} SessionRow */
/** @typedef {{path: string, version: string, binary: boolean, partial: boolean, hunks: Hunk[]}} FileDiff */
/** @typedef {{file: ProposedFile, side: Side}} Place */
/** @typedef {'starting' | 'ready' | 'failed' | 'noFolder'} State */

/** Workspace state keys: the chosen session, the sidebar page, whether details are expanded, and whether files show as folders. */
const CHOSEN = 'staged.session';
const PAGE = 'staged.page';
const DETAILS = 'staged.details';
const TREE = 'staged.tree';

/** The loaded session and its diffs; fires `onDidChange` after every reload. */
class Model {
  /**
   * @param {vscode.Memento} memory
   * @param {vscode.LogOutputChannel} log
   * @param {() => string} command the CLI to run
   */
  constructor(memory, log, command) {
    this.memory = memory;
    this.command = command;
    this.log = log;
    /** @type {vscode.EventEmitter<void>} */
    this.changed = new vscode.EventEmitter();
    this.onDidChange = this.changed.event;
    /** @type {State} */
    this.state = 'starting';
    /** @type {SessionRow[]} */
    this.sessions = [];
    /** @type {LoadedSession | undefined} */
    this.session = undefined;
    /** @type {Map<string, Promise<FileDiff>>} */
    this.diffs = new Map();
    /** @type {Map<string, Place>} */
    this.places = new Map();
    /** @type {Client | undefined} */
    this.client = undefined;
    /** @type {Promise<void> | undefined} */
    this.running = undefined;
    this.again = false;
    this.connect();
  }

  /** Points the model at the first workspace folder and the configured CLI. */
  connect() {
    this.client?.dispose();
    this.client = undefined;
    const folder = vscode.workspace.workspaceFolders?.find((item) => item.uri.scheme === 'file');
    if (!folder) return;
    this.folder = folder.uri.fsPath;
    this.realFolder = fs.realpathSync(this.folder);
    this.client = new Client({
      command: this.command(),
      cwd: this.folder,
      log: (text) => this.log.info(text),
      onChanged: () => void this.refresh(),
    });
  }

  /** Reloads from disk. Calls made during a reload share one more reload after it. */
  refresh() {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.load();
      } while (this.again);
    })().finally(() => { this.running = undefined; });
    return this.running;
  }

  /** One reload; failures become the `failed` state instead of a rejection. */
  async load() {
    try {
      if (!this.client) {
        this.state = 'noFolder';
        this.session = undefined;
      } else {
        const { sessions, active } = await this.client.request('sessions');
        this.sessions = sessions;
        /** @param {string | undefined} id */
        const known = (id) => (this.sessions.some((row) => row.session === id) ? id : undefined);
        // Stay on the session under review; an agent starting another one must not swap it out.
        // The CLI falls back to a done session when nothing is open; here that is only shown when chosen.
        const open = this.sessions.filter((row) => row.done_at === null).map((row) => row.session);
        const id = known(this.memory.get(CHOSEN)) || known(this.session?.session) || (open.includes(active) ? active : open[0]);
        this.session = id ? await this.client.request('session', { session: id }) : undefined;
        this.state = 'ready';
      }
    } catch (error) {
      this.log.error(String(error));
      if (error instanceof ServerError || !this.session) {
        this.state = 'failed';
        this.session = undefined;
        this.failure = /** @type {Error} */ (error).message;
      }
    }
    this.diffs.clear();
    this.places.clear();
    for (const file of this.session?.files || []) {
      this.places.set(this.uri(file, 'workspace').toString(), { file, side: 'workspace' });
      if (file.staged) this.places.set(this.uri(file, 'staged').toString(), { file, side: 'staged' });
    }
    this.changed.fire();
  }

  /**
   * Loads a session and shows its page.
   * @param {string} id
   */
  async choose(id) {
    await this.memory.update(CHOSEN, id);
    await this.memory.update(PAGE, 'session');
    await this.refresh();
  }

  /** Lets go of the loaded session, so the next reload picks an open one. */
  async leave() {
    await this.memory.update(CHOSEN, undefined);
    this.session = undefined;
    await this.show('sessions');
  }

  /**
   * The sidebar page: every session, or the loaded one.
   * @returns {'sessions' | 'session'}
   */
  get page() {
    return this.session ? this.memory.get(PAGE, 'session') : 'sessions';
  }

  /** @param {'sessions' | 'session'} page */
  async show(page) {
    await this.memory.update(PAGE, page);
    this.changed.fire();
  }

  /** Whether summaries are listed under every file and session, or only under those opened one at a time. */
  get details() {
    return this.memory.get(DETAILS, false);
  }

  /** @param {boolean} on */
  async setDetails(on) {
    await this.memory.update(DETAILS, on);
    this.changed.fire();
  }

  /** Whether the files show as a folder tree instead of grouped by status. */
  get tree() {
    return this.memory.get(TREE, false);
  }

  /** @param {boolean} on */
  async setTree(on) {
    await this.memory.update(TREE, on);
    this.changed.fire();
  }

  /**
   * Sends a request about the loaded session, or another one named in the params.
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @returns {Promise<any>}
   */
  request(method, params = {}) {
    const session = params.session || this.session?.session;
    if (!this.client || !session) return Promise.reject(new Error('No staged session is loaded.'));
    return this.client.request(method, { ...params, session });
  }

  /**
   * One file's hunks, asked for once per reload.
   * @param {ProposedFile} file
   * @returns {Promise<FileDiff>}
   */
  diff(file) {
    let diff = this.diffs.get(file.path);
    if (!diff) {
      diff = this.request('diff', { file: file.path });
      this.diffs.set(file.path, diff);
      // A failure must not stay cached; callers still see it on the promise they hold.
      diff.catch(() => this.diffs.delete(file.path));
    }
    return diff;
  }

  /**
   * The document for one side of a file, whether or not it exists.
   * @param {ProposedFile} file
   * @param {Side} side
   */
  uri(file, side) {
    if (side === 'staged') return vscode.Uri.file(file.staged || file.workspace);
    return vscode.Uri.file(asOpened(file.workspace, this.realFolder || '', this.folder || ''));
  }

  /**
   * The proposed file and side a document shows, if any.
   * @param {vscode.Uri | undefined} uri
   */
  place(uri) {
    return uri && this.places.get(uri.toString());
  }

  /** @param {string} path */
  file(path) {
    return this.session?.files.find((file) => file.path === path);
  }

  dispose() {
    this.client?.dispose();
    this.changed.dispose();
  }
}

module.exports = { Model };
