# Unified staging engine and `/stage` skill specification

Version 2.0.0 · revised October 7, 2026 · package `@melchi/staged`

This specification defines the architectural and behavioral contract of `staged` and the `/stage` skill. The `/unstage` skill (`UNSTAGE.md`) is a review workflow built on reversed sessions and `compose`.

**Core Contract**: Proposed edits reside in isolated, inspectable files outside the Git working tree. The workspace remains unchanged until an explicit apply operation is executed.

---

## 1. Product Contract

`staged` enables a developer to work on a problem independently while an agent stages a proposal in parallel.

### Operational Lifecycle

1. **Initialize Session**: Create an isolated staging directory bound to a workspace path and Git branch.
2. **Stage Complete Files**: The agent writes complete proposed files outside the working tree.
3. **Inspect Changes**: View statuses, extract absolute paths, and open visual diffs in editor or terminal.
4. **Compare & Migrate**: Compare approaches across sessions; cherry-pick staged files between sessions.
5. **Apply Changes**: Explicitly copy selected files into the workspace, guarded by Git branch checks.
6. **Clean Up**: Discard staged proposals without modifying workspace files.

### Explicit Non-Goals

- **No Git Index Staging**: Does not interact with `git add` or the Git staging area.
- **No Git Worktrees**: Does not create, modify, or manage Git worktrees.
- **No Auto-Commits**: Does not generate or execute Git commits.
- **No 3-Way Auto-Merge**: Does not attempt automatic resolution of concurrent edits.

### Runtime Requirements

- **Python**: 3.8+ (standard library only; zero external pip dependencies).
- **Node.js**: 18+ (optional npm wrapper provides cross-platform command shims).

---

## 2. Storage and Ownership

All built-in adapters share a single staging root on disk.

### Default Storage Layout

| Data                | POSIX (macOS / Linux / WSL)                                                   | Windows Native                |
| ------------------- | ----------------------------------------------------------------------------- | ----------------------------- |
| Sessions            | `$XDG_DATA_HOME/staged`, otherwise `~/.local/share/staged`                    | `%LOCALAPPDATA%\staged`       |
| Global State        | `$XDG_CONFIG_HOME/staged/state.json`, otherwise `~/.config/staged/state.json` | `%APPDATA%\staged\state.json` |
| Shell State         | `shell_sessions/<id>.json` beside global state                                | Same layout                   |
| Editor Views        | `views/<id>.json` beside global state, one per running `serve`                | Same layout                   |
| TUI View            | `tui.json` beside global state                                                | Same layout                   |
| Repository Settings | `<workspace>/.staged.json`                                                    | Same layout                   |

**Root Precedence**:

1. `--root <path>` CLI flag
2. `STAGED_ROOT` environment variable
3. Repository configuration (`staging_root` in `<workspace>/.staged.json`)
4. Global configuration (`staging_root` in `state.json`)
5. Custom adapter root
6. Platform default directory

Additional discovery roots are configured via `session_roots`. Discovery is explicit; `staged` does not scan or infer staging roots from editor transcripts.

---

### Session Directory Structure

```text
<root>/<session-id>/
  .workspace          # Absolute workspace path (plain text)
  session.json        # Origin branch, creation timestamp, migration provenance
  renames.json        # Operation manifest (renames, relocations, deletions)
  summaries.json      # Agent-authored session string and per-path file summaries
  intent.json         # Original request text, PR/MR/issue references, timestamps (optional)
  staged_changes.md   # Agent-maintained review dashboard
  .index.json         # Derived file inventory (not authoritative for apply)
  .review/            # Empty placeholder files for GUI diff viewers
  .sandbox-entries.json # Non-proposal links and support files inside staging/ (optional)
  staging/            # Complete staged files, including dotfiles, plus any sandbox entries
    src/example.py
```

- `staged init [id] --json` outputs `session`, `workspace`, `directory`, `staging`, `branch`, and `intent`. `--intent <text>` with repeatable `--ref <ref>` records the intent while creating (or reusing) the session.
- Reusing an existing session ID is valid only within the same workspace and preserves the origin branch.
- The staging root must reside outside the workspace.
- Empty sessions and deletion-only sessions remain fully selectable.

---

### Operation Manifest (`renames.json`)

```json
{
  "src/new-name.py": "src/old-name.py",
  "_deletions": ["src/obsolete.py"]
}
```

- **Path Format**: Normalized relative paths with forward slashes only.
- **Mutual Exclusivity**: A path cannot be staged for writing and listed in `_deletions`.
- **Validation Constraints**: Symlinks (other than recorded sandbox entries), `.git` metadata, directory traversal (`../`), and overlapping rename chains (`A -> B` and `B -> C` in one batch) are rejected.
- **Location**: Metadata files must reside outside `staging/`.

---

## 3. State and Session Selection

### Precedence Hierarchy

1. Explicit CLI flags (`--tool`, `--session`)
2. Environment variables (`STAGED_TOOL`, `STAGED_SESSION`)
3. Shell binding saved by `staged use`
4. Repository configuration (`default_tool`, `default_session` in `.staged.json`)
5. Global defaults (`state.json`)
6. Auto-detection (newest session for active workspace, open ones before done ones; available editor)

### Shell Bindings

- `staged use --session <id>` binds to the PID of the invoking shell. The npm launcher passes its own parent PID (the shell) as `STAGED_SHELL_ID`, since the Python engine's parent is the short-lived Node process.
- The binding persists until explicitly changed or cleared via `staged use --clear`.
- Setting `STAGED_SHELL_ID` shares bindings across fresh subprocesses spawned by agent runners.
- Prefix matching resolves exact matches first, then unique prefixes. Ambiguous prefixes list candidate matches and fail safely.
- Session discovery is strictly scoped to the active repository root.

### Reversed Sessions (`init -r`)

- `staged init <id> -r` saves `reverse: true` in `session.json`. A reversed session stages the code from before a change that is already in the workspace; the change under review runs from staging to the workspace.
- Storage, statuses used for apply, manifests and apply itself are unchanged. What is shown is reversed: the overview, `--sessions`, `--summary` and the TUI show `NEW FILE` for a staged deletion and `DELETED` for a staged file absent from the workspace; line counts swap added and removed; `diff` passes the staged copy as the left (old) file. Overview, `--sessions` and `init --json` report `reverse`.
- `staged init -r --since <ref>` stages the code at git revision `<ref>` for every path that differs from it in the workspace, untracked files included: old contents for edits and removals, a staged deletion for files the change added, and a rename from the old path for renames. It needs a workspace that is a git repository root and a session without proposals; an unknown revision or an empty change creates no session. `session.json` records `since: {ref, commit}`, which the overview and `--sessions` JSON report. Paths that are not regular files are listed as skipped.
- `staged apply` (and `diff -a`) in a reversed session asks for confirmation, honouring `--yes`, because it undoes the change in the workspace. TUI apply prompts and hints say `undo`.
- `diff --left staged|workspace` and `tui --left staged|workspace` choose the side shown on the left; the default is the old side (the workspace, or the staged copy when reversed). In the TUI `s` swaps the columns. Placement never changes which side is drawn as removed (red, `-`): that is the workspace, or the staged copy when reversed. The unified view lists a hunk's old lines first, and line apply and pull keep that order. Comments default to the workspace side in a reversed session.

### Session Base (`use --base`)

- `staged use [<id>] --base <ref>` pins the session's merge baseline to git revision `<ref>`, resolved once to a commit and saved in `session.json` as `base: {ref, commit, set_at}`. It changes the session, not the shell binding; with an ID it also binds that session to the shell.
- Every path the session already touches (base snapshots, staged files, rename sources, deletions) has its base snapshot reset to its `<ref>` contents through git's checkout filters, absent when the path does not exist there. Paths that are not regular files at `<ref>` keep their existing snapshot, with a note.
- While a base is pinned, first-touch snapshots come from the pinned commit instead of the workspace, and `apply` records missing snapshots from it before planning, so files written directly into staging merge against it too. Snapshots reset after an apply or undo still record the workspace.
- Requires a session whose workspace is a git repository root. An unknown or invalid revision fails without changing the session or the shell binding. `--base` cannot be combined with `--clear`.
- `staged reset-base [-s <id>] [--json]` removes `base` from `session.json` and resets the base snapshot of every path the session touches to the current workspace (absent when the file does not exist). Without a pinned base it changes nothing and says so. `--json` prints `{session, removed, base, reset}`.

---

## 4. Commands and Observable Behavior

Global selection options (`-s`, `-t`, `--root`, `-v`, `-h`) are accepted before or after subcommands.

### Command Specifications

| Command                  | Action                   | Contract                                                                    |
| ------------------------ | ------------------------ | --------------------------------------------------------------------------- |
| `staged`, `staged diff`  | Overview                 | Print workspace, session ID, tool, branch, and status summary               |
| `staged -v`              | Verbose Overview         | Include session/file summaries, absolute paths, sizes, and timestamps             |
| `staged --sessions`      | Local List               | List sessions associated with current workspace, including session summaries                             |
| `staged --list`          | File List                | Print proposed file paths, one per line                                     |
| `staged --help-all`      | Full Help                | Show every manual page, top level first                                     |
| `staged help [command]`, `staged [command] --help` | Manual | Show one BSD-style manual page (see Help Format) |
| `staged --json`, `staged diff --json` | Overview JSON | `session`, `workspace`, `staging`, `tool`, `branch`, `origin_branch`, `intent`, `summary`, and `files` (`path`, `status`, `summary`, `staged`, `workspace`, `added`, `removed`) |
| `staged --sessions --json` | Session List JSON | One object per session: `session`, `workspace`, `workspace_exists`, `staging`, `changes`, `branch`, `summary`, `intent` |
| `staged --list --json`   | File List JSON           | JSON array of proposed paths                                                |
| `staged -R`              | Global List              | List all sessions across all configured workspaces and roots. A missing workspace is listed as not found and does not abort the command |
| `read -f <path> [--meta]` | Read File | Read exact byte or line ranges; `--workspace` selects originals; `--meta` selects a session file |
| `write -f <path> [--meta]` | Write File | Replace, insert, or append contents inside staging, or in a session metadata file with `--meta` |
| `create -f <path> [--meta]` | Create File | Create an empty or populated staged file, or a new session metadata file with `--meta`, without replacement |
| `copy -f <source> [--workspace] [--to <path>] [--meta]` | Copy File | Copy staged, workspace, or metadata contents to a new destination |
| `rename -f <source> --to <path> [--meta]` | Rename File | Move a staged file and preserve its origin and summary, or rename a metadata file with `--meta` |
| `delete -f <path> [--workspace] [--meta]` | Delete Proposal | Discard a proposal by default; with `--workspace`, record deletion for later apply; with `--meta`, delete a metadata file |
| `summarize [-f <path>] [-m <message>]` | Write Summaries | Update concise session or exact-path file summaries |
| `staged --summary [-f <path>]` | Read Summaries | Print the intent (when recorded), the session summary and file summaries, or one file selected with `-f` |
| `intent [-m <text>\|--stdin\|--clear] [--ref <ref>]... [--remove-ref <ref>]...` | Write Intent | Record the original request and related PR/MR/issue references |
| `staged --intent [--json]` | Read Intent | Print the original request, references, recorded time and origin branch |
| `diff -v`, `diff --verbose` | Verbose Review | Show session and file summaries in the overview or before selected diffs |
| `init [id] [-r [--since <ref>]]` | Initialize       | Create or reuse session; bind to active shell; `-r`/`--reverse` marks it reversed (refused for a session with proposals); `--since` fills it with what changed since a git revision |
| `compose [prefix ...]`   | Compose                  | Undo every reversed session's change at once; report `OVERLAP`, `TWICE`, and with `--base <dir>`/`--base-rev <rev>` also `MISMATCH` and `MISSING`; exit 1 on any |
| `serve`                  | Editor Server            | Speak JSON-RPC 2.0 over stdio until standard input closes (see Editor Server) |
| `serve --view [-R] [--json]` | Editor View          | Print what the editor windows show, without serving or changing anything (see Editor View) |
| `diff -f <f>`            | File Diff                | Open visual diff in configured editor                                       |
| `diff --all`             | Bulk Diff                | Open visual diff sequentially for all pending changes                       |
| `diff -f <f> -a`         | File Apply               | Apply single file immediately instead of opening diff                       |
| `diff --all -a`          | Bulk Apply               | Apply all staged additions, edits, and deletions                            |
| `diff -f <f> -c`         | File Discard             | Discard single staged file instead of opening diff                          |
| `diff --all -c`          | Bulk Discard             | Discard all staged files in session                                         |
| `apply -f <f> \| --all`  | Explicit Apply           | Copy staged files to workspace (requires `-f` or `--all`)                   |
| `path -f <f> [-w\|--meta\|--sandbox]` | Print Path          | Print the absolute path of the staged copy (default), workspace original, session file or sandbox entry |
| `open -f <f> [-w\|--meta\|--sandbox]` | Open File           | Open the same locations in the configured editor; the file must exist |
| `open [--meta] -f <f>`   | Open File                | Open staged file (or session root metadata with `--meta`)                   |
| `clean -f <f> \| --all`  | Discard Changes          | Discard staged changes; prompts unless `-y` is passed                       |
| `clean (-f <path>\|--all) [-s <id>]` | Discard Proposals | Discard files from the active or named session; the session remains |
| `clean -s [<id>]`        | Delete Session           | Without `-f`/`--all`: remove the named (or active) session folder and clear shell bindings |
| `sandbox [--auto\|--clear]` | Sandbox Entries | List, auto-create, or remove recorded links and support files inside `staging/` at mirrored workspace paths; entries are never proposals, and entries and proposals never overwrite each other |
| `link --sandbox -f <path> [--target <path>]` | Sandbox Link | Symlink a workspace (or absolute) target at `staging/<path>` as a sandbox entry |
| `copy --sandbox -f <path> [--to <path>]` | Sandbox Clone | Copy-on-write clone a workspace file or directory to `staging/<path>` as a writable, isolated entry; relative symlinks leaving a cloned directory are repointed at their real targets. `sandbox --auto --clone` clones `node_modules` instead of linking |
| `read\|write\|create\|delete\|path\|open --sandbox -f <path>` | Sandbox Files | Operate on sandbox support files; cannot be combined with `--meta` or `--workspace`; `write --sandbox --from-workspace` seeds from the workspace; writes inside clone entries are allowed, through links they are not |
| `exec --staging [--cwd <path>] [--sync] -- <cmd>` | Staging Run | Run in `staging/` with only sandbox entries; afterwards discard created non-entry files and revert proposal edits unless `--sync`; incompatible with `--keep-sandbox` |
| `use --session <id>`     | Bind Shell               | Bind session to current shell process                                       |
| `done [--reopen]`        | Finish Session           | Record in `session.json` (`done_at`) that the review is finished, or remove it; proposals and feedback stay. Default selection prefers open sessions; `init` on the ID reopens it |
| `reset-base`             | Reset Base               | Remove the base pinned with `use --base`; baselines come from the workspace again |
| `migrate --from <id>`    | Migrate                  | Copy staged files and manifest entries between sessions; without `--to`, target the active session in the current workspace or create one |
| `set [--repo]`           | Save Settings            | Store persistent configuration                                              |
| `set-tool <id>`          | Register Tool            | Register custom editor CLI adapter                                          |
| `install-skill`          | Install Skill            | Copy `SKILL.md` and `UNSTAGE.md` to `<registry>/stage/SKILL.md` and `<registry>/unstage/SKILL.md`; `--skill` selects one; `--target-dir` holds one skill (`stage` unless `--skill unstage`) |
| `install-completion`     | Install Shell Completion | Configure Bash, Zsh, or PowerShell tab-completion; no launcher installation |
| `uninstall` | Uninstall | Confirm tool/integration removal; separately opt into deleting sessions across known roots and repositories. `--yes` alone keeps sessions in noninteractive runs. |
| `install-launcher`       | Install Windows Launcher | Write `staged.cmd`; leave PATH unchanged                                    |
| `install-highlighting`   | Install Highlighting     | Install pygments into staged's Python: directly in a virtual environment, otherwise with `pip --target` into `<data>/.vendor`, which the engine adds to `sys.path` |

---

### Selection Rules

- **Strict Flags**: File operations require `-f <file>` / `--file <file>`. Bulk operations require `--all`. Session deletion is `clean -s [<id>]` with no `-f`/`--all`; with `-f` or `--all`, `-s <id>` only selects the session, and a bare `-s` there is a usage error. `clean` with none of the three is a usage error.
- **Uniform Metadata Flag**: Every interface that accepts `-f` also accepts `--meta`. Commands that operate on session files (`read`, `write`, `create`, `copy`, `rename`, `delete`, `path`, and `open`) switch `-f` and `--to` to the metadata namespace. Proposal-only commands (`--summary`, `summarize`, `diff`, `apply`, `clean`, `migrate`, `tui`, `feedback`, `fmt`, and `check`) accept but ignore `--meta` and omit it from help; their behavior and completions remain proposal-based.
- **Common Options**: `-s`/`--session`, `--root`, `-t`/`--tool`, `--shell`, and `-v`/`--verbose` are accepted by every command (on `clean`, `-s [<id>]` without `-f`/`--all` deletes that session). A command's help lists only the common options that affect it: `--session` everywhere except `init`, `clean`, `set`, `set-tool`, `install-*`, and `uninstall`; `--root` except `set`, `set-tool`, `install-completion`, `install-launcher`, and `uninstall`; `--tool` for `diff`, `open`, `use`, `set`, and `install-skill`; `--shell` for `init` and `install-completion`; `--verbose` for the top level and `diff`. The rest are accepted silently.
- **JSON Placement**: `--json` follows the command it applies to. The top-level `--json` covers the overview, `--sessions`/`-R`, `--list`, `--summary`, and `--intent`; `staged --json <command>` is a usage error. `apply --json` prints `session`, `backup`, and `applied` (`path`, `status`); `clean --json` prints `session` and `cleaned`, or `deleted_session`; `migrate --json` prints `from`, `to`, and `migrated`; `diff -a/-c --json` merges the apply and clean objects. `diff --json` with `-f`, `--all`, `--tui`, or a comparison but without `-a`/`-c` is a usage error.
- **Positional Rejection**: Positional filenames and positional `all` are rejected.
- **Combined Flags**: `-ac`, `-ca`, `-a -c`, and `-c -a` apply first, then clean. Clean runs only if apply succeeds.
- **Locations for `path` and `open`**: `-w`/`--workspace`, `--meta`, and `--sandbox` are mutually exclusive; with none, the staged copy is used. `--staged` is a hidden no-op kept for old scripts. `-f` resolves the same way for all four: exact, case-insensitive, file name, subsequence, then the closest spelling (edit distance up to a quarter of the query, at most 3). Ambiguous queries list the candidates and fail. Staged and workspace lookups search proposals (`--workspace` also finds deletions; plain lookup of a deletion fails and suggests `--workspace`). `--meta` searches files beside `staging/` after applying the `staging.md`/`diff.md` aliases; for `path`, a name matching nothing is treated as a new file. `--sandbox` searches recorded sandbox entries. `open` requires the resolved file to exist.
- **Missing workspace**: Discovery does not abort when a recorded workspace directory is gone. `staged -R` lists that session and marks the workspace not found. Commands that use the session fail with the missing-workspace error. `clean --session <id>` can delete it. A live session from another workspace stays out of reach.

---

### File Access Contract

- **Scope**: Exact normalized relative paths. Reads select staging or workspace; writes select staging only. `--meta` selects a top-level file beside `staging/` for read, write, create, copy, rename, delete, path, and open. Symlinks, reparse points, special files, traversal, and Git metadata are rejected.
- **Ranges**: Zero-based bytes or one-based inclusive lines. Modes cannot be mixed. Invalid write ranges fail without replacing the target.
- **Write Modes**: No range replaces the file. `--offset` inserts unless `--delete-count` is supplied. `--start-line` inserts unless `--end-line` is supplied. `--append` writes at EOF.
- **Input**: Explicit `--text` (UTF-8) or `--stdin` (bytes). Newlines are preserved, never synthesized; lines are LF-delimited.
- **Workspace Seed**: `--from-workspace` copies a missing staged file before editing. Existing staged files and deletion entries are not overwritten implicitly.
- **Integrity**: Atomic target replacement; preserve existing file permissions. Optional `--expect-sha256` rejects stale content. No cross-process locking guarantee.
- **Machine Output**: Raw read bytes or `--json` with the full-file SHA-256. JSON reads return UTF-8 text or Base64 with an encoding marker. No setup prompts or binding updates.
- **Permissions**: Host filesystem rules remain authoritative. The skill describes usage; it does not grant access or restrict other CLI commands.

---

### Managed File Operations

- **Boundaries**: `create`, `copy`, `rename`, and `delete` accept exact `-f` paths and `--json`. Physical writes and deletions are confined to staging and session metadata. `copy --workspace` reads workspace contents; its destination remains staged. There is no option to copy into the workspace. All workspace writes use authorized apply.
- **Create**: Optional, mutually exclusive `--text` or `--stdin` supplies contents; neither means empty. Refuse an existing staged destination or pending operation, but allow creating a staged replacement for a workspace file.
- **Copy**: Source defaults to staging; `--workspace` reads from the workspace. Optional `--to` names the new staged destination and defaults to the source path. Preserve bytes and permission bits; leave the source intact. Do not copy rename mappings or summaries.
- **Rename**: Require a staged source and `--to`. Refuse existing staged destinations, unrelated workspace destination files, and operation conflicts. Preserve the original workspace source in `renames.json`; chained staging moves collapse to that original. Moving back to the original path removes the mapping. New files without an original stay additions. Move the file summary to the new path.
- **Delete**: Without `--workspace`, discard the exact staged proposal or cancel a pending deletion, remove its manifest entry and file summary, and clear the session summary if no proposals remain. With `--workspace`, require an existing regular workspace file, discard any staged replacement, and record its path in `_deletions` for later apply. Never unlink the workspace file in this command. Reject overlaps with pending renames. Summarize deletion proposals afterward; revise the session summary after discarding a proposal.
- **Validation**: Reject traversal, symlinks/reparse points, special files, staging inside the workspace, and relevant malformed metadata before mutation. Create/copy publish completed files using hard links without overwriting existing destinations; rename uses link/unlink to avoid clobbering a destination. The staging filesystem must support hard links. Atomicity does not extend across file and metadata updates, and concurrent edits to one session are unsupported.
- **Output**: JSON contains `operation` and `path`; create/copy/rename include `size` and `sha256`; copy/rename also include `source` and `source_root` (`staged` or `workspace`). Delete includes `mode` (`discard` or `propose`). Commands emit no setup prompts.
- **Session metadata**: `--meta` on `read`, `write`, `create`, `copy`, `rename`, `delete`, and `path` addresses one basename in the session directory, never a path inside `staging/` and never a dotfile. `write --meta` creates a missing file. `create`, `copy`, and `rename` refuse an existing destination; `copy --meta` requires `--to`. `--meta` cannot be combined with `--workspace` or `--from-workspace`. Writes to `session.json`, `renames.json`, `summaries.json`, `intent.json`, and `feedback.json` are rejected, including case variants; read them with `read --meta` or the summary commands. JSON results include `"meta": true`. Delete mode is `meta`. Copy and rename report `source_root: "meta"`. `path --meta` prints the absolute path even when the file does not exist yet. Apply never copies these files into the workspace.

---

### Summary Contract

- **Storage**: Optional `summaries.json` beside `staging/`, with `{"session": "...", "files": {"relative/path": "..."}}`. Missing fields default to an empty string/object. Session and file summaries must be strings; paths follow the same normalized, symlink-free relative-path rules as proposals. Malformed metadata is reported rather than silently replaced. Unrelated keys and file entries survive updates.
- **Editing**: `staged summarize -m <message>` updates the session; `staged summarize -f <path> -m <message>` updates a file. `--message` aliases `-m`; `--stdin` reads UTF-8 text and rejects invalid bytes without changing metadata; `--clear` or empty text clears the selected summary. One of `--message`, `--stdin`, or `--clear` is required. `-f` must name an existing proposal exactly, including rename destinations and deletion originals. `--session-message <message>` may accompany a file update to replace both summaries in one atomic metadata write. No cross-process locking guarantee.
- **Reading**: `staged --summary` prints the session summary and every file summary. `staged --summary -f <path>` prints one file summary; the path is exact when it matches a proposal or stored summary, otherwise it uses the same matching rules as review. File and path selection always uses `-f` / `--file`, with shell completion; session metadata file access always additionally requires `--meta` on the command performing that access. `--json` returns the stored summaries object. With a file, `--json` returns `session`, `path`, and `summary`. Reading does not create `summaries.json`. `--summary` cannot be combined with a command or with `--sessions`, `-R`, or `--list`. A bare `--json` prints the overview as JSON.
- **Layout**: Human output uses one layout everywhere. Headings (`Intent <id>`, `Session <id>`) start at column 0, and text under a heading is indented 4. File rows are indented 2 and read `[STATUS]` padded after the bracket to the widest status, then the path; text under a row is indented 4 more (6). Label/value blocks (`Repository:`, `Staged:`, `Refs:`) end labels in a colon, align values within the block, and continue lists under the first value. Prose wraps to the terminal (at most 100 columns); paths and URLs never wrap. Messages after a write read `Verb object` (`Updated intent: <id>`, `Cleaned 2 staged change(s).`). A closed stdout (`| head`) ends the command quietly with status 141.
- **Display**: `staged --summary` prints the intent when one is recorded, the session summary, then file summaries grouped by status in this order: `MISSING`, `NEW FILE`, `MODIFIED`, `RENAMED`, `RELOCATED`, `DELETED`, `APPLIED`. Each summary is an indented, wrapped block in cyan, with a blank line after it, and a further blank line separates status groups. Empty summaries are dim. The overview lists those same groups with a blank line between the header and the files and between status groups. `staged -v` keeps each file's summary with its paths and leaves a blank line after the file, plus a further blank line between status groups. The session id, file paths, and status tokens are colored when color is enabled. `--sessions` and `-R` always show session summaries in the same wrapped style. `diff -v` / `--verbose` includes session and per-file summaries, including with `-f` or `--all`; cross-session comparisons label both sides. Normal diffs remain unchanged. Missing or blank summaries display `(no summary yet)`. Completion remains machine-readable. Color follows the terminal: it is on for a TTY, off when `NO_COLOR` is set, and forced when `FORCE_COLOR` is set.
- **Intent**: `intent.json` beside `staging/` stores `{"text": "...", "refs": ["..."], "recorded_at": <epoch>, "updated_at": <epoch>}`. `text` is a string and `refs` is a list of strings. Malformed data is reported. Writing empty text with no refs removes the file. `staged intent` requires at least one of `--message`, `--stdin`, `--clear`, `--ref`, or `--remove-ref`; the first three are mutually exclusive. `--clear` runs first, then text, then reference removal (an unknown reference is an error), then additions; additions keep their order and skip duplicates. `staged --intent` honors `--session`, `STAGED_SESSION`, and shell bindings like every read. It prints a magenta wrapped block with references underlined and a dim line giving the recorded/updated time and origin branch. With `--json` it prints the stored object plus `session` and `branch`. `--intent` cannot be combined with a command or listing; `--intent --summary` prints the summary view (which already starts with the intent); `--json` cannot be combined with both. The intent leads `--summary` and `-v` output, appears truncated in `--sessions`, and shows in the TUI header and info panel. `intent.json` is managed metadata and `--meta` writes to it are rejected. Clean keeps the intent. Migration copies it only when the destination has none.
- **Lifecycle**: Apply retains summaries. Clean removes selected file summaries and clears the session summary when all changes are removed. Migration copies selected file summaries, removing replaced destination entries if the source has none. A full migration into an empty destination copies the session summary only when the destination has no summary; partial or merged migrations retain the destination summary for the author to revise.
- **Agent Workflow**: Immediately after every file modification or rename/deletion manifest change, update the affected file summary and the session summary before any further modification. Summaries reflect the current cumulative proposal, generally in one sentence and at most three short sentences each; do not defer them to a batch at the end. Immediately revise session summaries after partial cleanup or migration. Sentence length guidance belongs to the skill; the CLI does not infer summaries or enforce sentence counts.

---

### Status Definitions and Terminal Colors

| Status      | Color    | Criteria                                                                    |
| ----------- | -------- | --------------------------------------------------------------------------- |
| `MODIFIED`  | Yellow   | Staged file content differs from workspace file                             |
| `NEW FILE`  | Cyan     | Staged file does not exist in workspace                                     |
| `RENAMED`   | Magenta  | File is renamed in manifest                                                 |
| `RELOCATED` | Magenta  | File is moved to a different directory without renaming                     |
| `DELETED`   | Red      | Manifest specifies deletion of workspace file                               |
| `APPLIED`   | Green    | Workspace file matches staged file byte-for-byte (and permissions on POSIX) |
| `MISSING`   | Bold Red | Manifest records rename/move, but staged destination file is missing        |

Terminal output respects `NO_COLOR=1` and `FORCE_COLOR=1`. Machine-readable output (`--json`, `path`) remains uncolored.

### Help Format

Help follows the BSD manual layout of POSIX utilities such as `tr(1)`. Each page has a title line (`STAGED-INTENT(1)  staged manual  STAGED-INTENT(1)`), then NAME (`staged intent – <one line>`), SYNOPSIS, DESCRIPTION ending in "The options are as follows:", the options, COMMON OPTIONS, EXAMPLES when defined, and SEE ALSO. The top-level page adds COMMANDS (grouped), OPTIONS, ENVIRONMENT and EXIT STATUS.

- **Synopsis**: generated from the parser. Short flags are preferred, arguments are lowercase, optional items are in `[ ]`, required alternatives in `( | )`, repeatable options end in `...`. As in BSD manual pages, single-letter flags without values (including `-h`) share one cluster such as `[-hy]`, other options follow in definition order, the common options a command accepts are spelled out rather than summarized, and operands come last. Every visible option appears in the synopsis. An unrecognized option prints the usage of the command it was given to. Continuation lines align under the first option.
- **Options**: flags at column 5 (`-m text, --message text`); the explanation at column 13, capitalized and ending in a period. An entry whose flags fit in 6 columns keeps its explanation on the same line. Entries are separated by a blank line.
- **Color**: headings bold, flags bold cyan, arguments underlined yellow, example commands green with dim `#` notes; none when color is off.
- **Paging**: help longer than an interactive terminal goes through `$PAGER` (default `less -R`, `LESS=FRX`).
- **Errors**: usage errors print `usage: <synopsis>`, `staged <command>: <message>`, and `Run staged <command> --help for details.`, then exit 2.

### Completion

Shell completions ask the CLI for candidates, so every public command and option completes. Options hidden from help do not complete. When the cursor is on an option's value, `--complete-options` returns values instead of flags: the option's choices (for example `--side`, `--shell`, `--branch-protection`), recorded references for `intent --remove-ref`, the comment IDs not yet in that state for `feedback --addressing`, `--resolve` and `--reopen`, and all comment IDs for `feedback --edit` and `feedback --delete`. Free-text values (`-m`, `--ref`) get no candidates. Sessions, tools and files keep their dedicated lookups.

---

### File Matching Order

1. Exact workspace-relative path
2. Case-insensitive relative path
3. Exact basename
4. Subsequence match
5. Bounded Levenshtein typo match

If a query matches multiple files at any step, resolution halts and outputs all candidate matches. Mutating operations always bypass the `.index.json` inventory cache to inspect active filesystem state.

---

## 5. Apply and Clean Safety

### Git Branch Protections

- **Protected Branches**: Opt-in (default list is empty). Configured with `staged set --protected-branch <pattern>`. Applying on a matching branch requires `--force`.
- **Branch Drift**: If the current Git branch differs from the session origin branch, apply pauses for confirmation. In automated scripts, pass `--yes`.
- `--force` and `--yes` serve distinct functions; neither flag satisfies the other.

### Apply Guarantees

- **Atomic Replacement**: Files are replaced atomically, preserving file mode and permissions.
- **Ordered Rename Operations**: Renamed destinations are written before source files are deleted.
- **No Multi-File Transaction**: Batch apply does not provide an all-or-nothing filesystem transaction. If an error occurs mid-batch, previously written files remain in the workspace.

### Inverse Apply (`apply --inverse`)

- `staged apply -i|--inverse [git] (-f <file> | --all) [--base <ref>] [-k|--keep] [-y] [--json]` moves the files that differ between `<ref>` (default `HEAD`) and the working tree (tracked changes plus untracked, non-ignored files) into the active session.
- Contents are written to staging, and renames and deletions are recorded in `renames.json`, **before** any workspace file is restored. Workspace files are then restored to `<ref>` through git's checkout filters, with a backup that `staged undo` can roll back, and base snapshots are reset to the restored contents.
- With `--keep`, the workspace and git index are left untouched and no backup is recorded; base snapshots are set to the `<ref>` contents (absent for new files and rename destinations) as if the workspace had been restored. `--keep` requires `--inverse`.
- Moved paths are reset to `HEAD` in the git index. Undo does not restore the previous index state.
- Refuses unmerged paths, paths that already have a proposal or are rename sources in the session, `--force`, and `--no-merge`. Symlinks, submodules, type changes, and `.staged.json` are skipped. Requires confirmation or `--yes`.

### TUI Apply All (`Ctrl-A`)

- `Ctrl-A`, in the diff or the file list, asks once and then applies every pending file through the same path as `staged apply --all`: branch protection, 3-way merge for drifted files, deletions and renames, and a single backup that one `staged undo` reverts. With nothing pending it only says so. In a reversed session the prompt and hint say it undoes the change.

### TUI Signals

- While the TUI runs it handles SIGINT, SIGTERM, SIGHUP and SIGQUIT itself, so the terminal is always restored (echo, line mode, main screen). A signal interrupts only the wait for a key; during an action such as an apply it takes effect once the action finishes.
- SIGINT (Ctrl-C) cancels a comment being typed or a pending question, like Esc, and otherwise quits with status 0. While a terminal editor opened with `E` has the screen, SIGINT is left to the editor.
- SIGTERM and SIGHUP leave curses, save view preferences and are then re-raised with their default action. SIGQUIT exits with status 131 instead of dumping core. Suspend (Ctrl-Z) and resize are left to curses.
- A terminal that disappears without a SIGHUP (a closed window revokes it) makes every key read fail. The TUI then checks that stdin is still a terminal, and stops as on SIGHUP when it is not, or after 100 failed reads in a row, instead of retrying forever.

### TUI Base Reset (`U`)

- The TUI header shows a pinned base as `base <ref> (<commit>)`. `U` asks, then does what `staged reset-base` does; without a pinned base it only says so.

### TUI Edit (`E`)

- `E` opens the current file in the session's editor tool (the one `staged open` uses, so `$EDITOR` for `cli`, `codex` and `claudecode`), at the line under the cursor where the editor takes one: `+N` for vi, vim, nvim, nano, emacs and similar; `file:N` for Helix, Zed and Sublime; `-g file:N` for VS Code and its forks; `--line N` for JetBrains IDEs.
- It edits the side comments target (`[`/`]`): the staged copy in a normal session, the workspace in a reversed one. A proposed deletion has no staged copy to edit.
- It asks first, naming the copy, the editor and the line (`Edit the staged copy of src/app.py in vim at line 12?`), so a stray keypress opens nothing; only `y` goes ahead.
- The file is snapshot first; once it changes the snapshot becomes a backup, so `staged undo` restores the file as it was (a staging backup for the staged copy, a workspace backup otherwise). An edit that changes nothing leaves no backup.
- A terminal editor gets the screen; the TUI waits, then redraws and reloads the diff. While it runs, SIGINT belongs to the editor and the TUI ignores it; other signals still stop the TUI. A windowed editor opens in the background; `R` (or leaving the TUI) records the backup once the edit is saved.

### TUI Pull (`o` / `O`)

- The inverse of the TUI's hunk and file apply, for files the session already proposes. `o` replaces the hunk at the cursor in the staged file with the workspace side; `O` (or `o` in the file list) replaces the whole staged file with its workspace copy. Both ask first.
- The workspace, the git index and base snapshots are never touched. The source is the file's original workspace path, so a rename stays proposed.
- Each pull records a backup with `"target": "staging"` in `backup.json`; `staged undo` restores the staged file from it, guarding against staged edits made after the pull. Backups without a target restore the workspace, as before.
- Refuses proposed deletions and new files (no workspace file to pull). Hunk pulls need UTF-8 text and keep each line's terminator. A file pull that would change nothing records no backup.

### TUI Line Apply and Pull (`v` … `a` / `o`)

- With a `v` selection in the diff, `a` applies and `o` pulls only the changed lines in the selected rows, folded rows included, instead of the hunk at the cursor. Unchanged lines in the selection are ignored; a selection with no changed lines does nothing. `A`, `O` and the file list still act on the whole file.
- Applying removes the selected workspace lines and adds the selected staged lines; unselected removals stay in the workspace and unselected additions stay only proposed. Pulling does the reverse to the staged file. Within a hunk, lines keep the order the diff shows them in: row by row side by side, removed lines before added ones in the unified view.
- The same checks, backups and `staged undo` as hunk applies and pulls apply (in place only, UTF-8 text, line terminators kept). The selection is refused, changing nothing, when either file differs from the lines the diff was drawn from.

### Editor Server (`serve`)

`staged serve` is the interface for editor extensions, so none of them reimplements a rule of this document. Messages are JSON-RPC 2.0 objects, one per line, on standard input and output; logs go to standard error. It opens no port and exits with status 0 when standard input closes. Requests are answered in order.

| Method | Params (`session` is required except for `hello` and `sessions`) | Result |
| --- | --- | --- |
| `hello` | | `protocol` (1), `workspace`, `staging_root` |
| `sessions` | `all_repos` | `sessions` as in `--sessions --json` plus `open_comments`; `active`, the session the CLI would select, or null |
| `session` | | The overview JSON plus each file's `original` path, `comments`, `directory`, `undo` (`target`, `paths`) or null, and `sandbox_missing`, the entries `sandbox --auto` would add for the staged JavaScript and TypeScript files |
| `diff` | `file` | `hunks` (`index`, `workspace_start`, `workspace_lines`, `staged_start`, `staged_lines`; 1-based), `binary`, `partial`, `version` |
| `apply` | `file`, `hunk` or `lines`, `version`, `yes` | Apply everything, one file, one hunk, or chosen lines |
| `pull` | `file`, `hunk` or `lines`, `version` | Copy the workspace side of a file, hunk or chosen lines into staging |
| `edit` | `file`, `hunk`, `version`, `text` | Replace the staged lines of a hunk; `undo` reverts it |
| `move` | `file`, `hunk` or `lines`, `version`; `to` or `intent` | Move a file, hunk or chosen lines to session `to`, or to a new session with `intent`. Result: `to`, and `left`, whether the file left this session |
| `undo` | `yes` | Undo the last apply or pull |
| `done` | `done` (default true) | Mark the session done or open again |
| `clean` | one of `file`, `all`, `whole`; `yes` | Discard proposals or the whole session |
| `comment.add` | `file`, `start_line`, `end_line`, `side`, `select`, `comment` | The new comment |
| `comment.edit`, `comment.delete` | `id`; `comment` to edit | The changed comments |
| `comment.resolve` | `id`, `resolved` (default true) | Resolve or reopen one comment; without `id`, resolve all |
| `comment.status` | `id`, `status` (`open`, `addressing` or `resolved`) | Set one comment's status; `comments` is empty if it already had it |
| `view` | `editor`, `focused`, `page`, `file`, `side`, `start_line`, `end_line`, `unsaved`; `session` is optional | Report what the window shows now, for `serve --view`. Result: an empty object |
| `prompt` | `id`, `file`, `resolved` | `text`, as `feedback --prompt` prints it; `id` selects one comment whatever its status |

- **Protocol**: `protocol` goes up when a change to the server would break an existing client. Clients check it with `hello` first and refuse a number they do not know.
- **Paths** are exact proposed paths. The server never matches partial names.
- **Errors** use code 1 for a refusal, 2 for a question to put to the user and repeat with `yes`, and the JSON-RPC codes otherwise. Branch protection and merge conflicts are refusals; there is no `force`.
- **Lines** are `[side, line]` pairs, spliced as the TUI's side-by-side selection is (see TUI Line Apply and Pull). Lines outside every hunk are ignored; the result's `lines` counts the ones that moved.
- **Hunks and lines** need the `version` from the `diff` they were read from. If either side has changed since, the request is refused and changes nothing. `partial` is false for binary files, renames and deletions, which apply only as whole files.
- **Moves** need two sessions that are both reversed or both not. The target keeps its own changes to the file; when they touch the same lines, or either session renames, adds or removes the file, the move is refused and changes nothing. A whole file takes its summary, comments and merge baseline along. A new session copies `reverse`, `since`, `base` and the intent's references. A move has no `undo`: move the change back.
- **Comments** can be on either side of a proposed file, or on the `workspace` side of any other file in the workspace. They carry `current_start` and `current_end`, where their quoted lines are now, and `outdated` when those lines are gone. `feedback.json` keeps the lines they were written on. An `addressing` comment is unresolved: `open_comments` and `prompt` include it.
- **Changes**: the server sends a `changed` notification, with `what` (`sessions`, `session`) and `session`, within about a second of a change on disk to what it last reported. The client then asks again.

### Editor View (`serve --view`)

`staged serve --view` answers "what is the user looking at?" for an agent. It reads what each editor reported with `view`, starts no server and changes nothing.

- **Windows**: every `serve` process keeps one record, so windows on different sessions or worktrees do not overwrite each other. The focused window comes first, then the last focused.
- **Scope**: windows on the current workspace; `--all-repos` includes the others, and `-s` selects the windows showing one session in any workspace. `other_windows` counts the open ones left out.
- **Fields** (`--json`, in `views`): `workspace`, `editor`, `focused`, `focused_at`, `page`, `session`, `file`, `side`, `start_line` and `end_line` (1-based, the selection or the cursor's line), `unsaved`. Read from the session when asked: `path`, the absolute path of that side; `status`, null for a file the session does not propose; `comments`, the IDs of open comments at those lines.
- **Unsaved edits**: with `unsaved`, line numbers are those of the editor's text, which can differ from the file on disk.
- **Lifetime**: `serve` removes its record when it exits and refreshes it on every poll. A record not refreshed for 10 seconds belongs to an editor that was killed and is ignored.
- **Contents**: positions only. No file contents or selected text are recorded.

### Clean Guarantees

- `clean` operations **never** modify or revert workspace files.
- `staged clean -f <file>` removes the staged file and its corresponding manifest entry.
- `staged clean --all` clears all staged files and manifest entries while preserving the session directory, ID, and origin branch.
- `staged clean -s [<id>]` (no `-f`/`--all`) removes the session directory from disk, unbinds shell bindings, and clears default session preferences.

---

## 6. Adapter and Installation Contract

### Supported Review Adapters

| Adapter                      | Diff Command Line                                                 |
| ---------------------------- | ----------------------------------------------------------------- |
| `cursor`                     | `cursor -r --diff original staged`                                |
| `antigravity`                | `antigravity-ide -r -d original staged`                           |
| `windsurf`                   | `windsurf -r --diff original staged`                              |
| `vscode`                     | `code -r -d original staged`                                      |
| `pycharm`                    | `pycharm diff original staged` (with platform launcher detection) |
| `zed`                        | `zed --diff original staged`                                      |
| `codex`, `claudecode`, `cli` | `difft`, then `git diff --no-index`, then `diff -u`               |

- Templates use `{orig}` and `{staged}` placeholders. Arguments are passed directly as argument vectors without subshell evaluation.
- GUI additions and deletions use an empty placeholder file in `.review/` so GUI diff viewers can render a two-sided view.

### Harness Skill Directories

| Harness                        | Default Destination Directory      |
| ------------------------------ | ---------------------------------- |
| Cursor                         | `~/.cursor/skills/stage`           |
| Codex                          | `~/.agents/skills/stage`           |
| Claude Code                    | `~/.claude/skills/stage`           |
| Windsurf/Cascade               | `~/.codeium/windsurf/skills/stage` |
| Antigravity                    | `~/.gemini/config/skills/stage`    |
| Zed                            | `~/.agents/skills/stage`           |
| Other editor or custom harness | `--target-dir <path>` required     |

`--configure-sandbox` configures Cursor permissions (`~/.cursor/sandbox.json` and `cli-config.json`). For other harnesses, `staged` prints the staging root path for manual configuration.

---

## 7. Skill Behavior Contract

The bundled `SKILL.md` requires agents to:

1. Initialize or reuse a staging session and record returned paths.
2. Write complete proposal files to `staging/`, matching workspace-relative paths.
3. Record file renames, relocations, and deletions in `renames.json`.
4. Maintain `staged_changes.md` with session ID, origin branch, file links, and verification output, using `write --meta` rather than a host file tool.
5. Present the proposal and await explicit authorization before applying.
6. Run tests or formatters against an isolated copy during staging, or in the workspace only after authorization.

---

## 8. Shells, Operating Systems, and Distribution

- **Completions**: Public options follow the CLI parser. Bash, Zsh, and PowerShell support session/tool IDs and case-insensitive substring completion on `-f`. When `--meta` is present, `-f` and `--to` complete session metadata names instead of proposal paths, and `--workspace` / `--from-workspace` are not offered. In Zsh, the first Tab on an ambiguous file query lists matches while preserving the input; subsequent Tabs start menu selection and cycle through matches. Unique matches complete immediately.
- **Completion Setup**: Interactive `staged` and `init` offer missing completion setup once per shell. Bash/Zsh update startup files; PowerShell prints a profile loader.
- **Launcher Setup**: On Windows, explicit `--shell powershell` offers `staged.cmd` once when no launcher is available. Installation requires acceptance or `install-launcher`; PATH is unchanged.
- **Highlighting Setup**: Interactive `staged`, `init` and the TUI offer pygments once when it does not import. The offer names the interpreter (marked `STAGED_PYTHON` when set) and where pygments will go. A missing pip or failed install prints how to retry and never stops the command. `uninstall` removes `<data>/.vendor`; pygments installed into a virtual environment stays.
- **Setup Prompts**: Remember declines. Skip help, machine output, CI, redirected streams, and `STAGED_NO_PROMPT=1`.
- **Subprocesses**: Argument vector execution. Windows batch scripts execute via `cmd.exe` with safe metacharacter quoting. WSL translates paths for Windows binaries via `wslpath`.
- **Distribution**: Packaged as `@melchi/staged` with a Node binary launcher wrapping the Python engine. The engine runs standalone with Python 3.8+.
- **Test Suite**: Comprehensive automated test coverage validating branch protections, manifest handling, prefix matching, cross-session diffs, and shell completion parsing.
