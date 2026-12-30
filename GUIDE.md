# Guide to staged

`staged` isolates an AI agent's proposed edits in a dedicated directory outside your Git working tree.

The workflow is straightforward:

- **Isolate**: The agent writes complete proposed files to a session directory on disk.
- **Engage**: You work through your own solution in your editor, unblocked and uninterrupted.
- **Review & Apply**: When you are ready, review a side-by-side diff in your IDE and apply only the files you want.

For a high-level summary, see [README.md](README.md). This guide covers the complete workflow, CLI commands, and configuration options.

---

## Contents

- [Installation and Setup](#installation-and-setup)
- [Preparing Proposals](#preparing-proposals)
- [Managing Sessions](#managing-sessions)
- [Reviewing Changes](#reviewing-changes)
- [Interactive Terminal Diff TUI](#interactive-terminal-diff-tui)
- [Reviewing in VS Code](#reviewing-in-vs-code)
- [Managing Feedback & AI Agent Handoff](#managing-feedback--ai-agent-handoff)
- [Zero-Replication Formatting, Linting & Ephemeral Sandbox](#zero-replication-formatting-linting--ephemeral-sandbox)
- [Applying Changes, 3-Way Merge & Rollback (Undo)](#applying-changes-3-way-merge--rollback-undo)
- [Renames, Moves, and Deletions](#renames-moves-and-deletions)
- [Cross-Session Comparison & Migration](#cross-session-comparison--migration)
- [Cleaning Up](#cleaning-up)
- [Editor & Storage Configuration](#editor--storage-configuration)
- [Shell Completion](#shell-completion)
- [Command Reference](#command-reference)
- [Troubleshooting](#troubleshooting)
- [Development and Testing](#development-and-testing)

---

## Installation and Setup

### Prerequisites

- **Python 3.8+** (standard library only; no pip packages or virtual environment required).

---

### Installing the CLI

#### Quick Setup (npm)

If you prefer managing command shims automatically through Node/npm:

```bash
# Clone the repository
git clone https://github.com/mdulc928/staged-diff.git
cd staged-diff

# Install global launcher shim pointing to local engine
npm install -g .

# Verify CLI is available on PATH
staged --help
```

Requires Node.js 18+ and Python 3.8+. The wrapper locates Python on your PATH (or `py -3` on Windows) and forwards commands to the Python engine.

#### Manual Setup: macOS or Linux

```bash
# Clone the repository
git clone https://github.com/mdulc928/staged-diff.git
cd staged-diff

# Create user bin directory if needed
mkdir -p ~/.local/bin

# Symlink staged executable into user PATH
ln -s "$(pwd)/staged" ~/.local/bin/staged

# Verify CLI is available on PATH
staged --help
```

> [!NOTE]
> Ensure `~/.local/bin` is in your shell `PATH`. Keep the cloned repository intact; the symlink references this directory, and skill installation reads `SKILL.md` directly from it.

#### Manual Setup: Windows (PowerShell)

Windows uses a small `staged.cmd` launcher rather than a symlink. PowerShell is the supported Windows shell:

```powershell
# Clone the repository
git clone https://github.com/mdulc928/staged-diff.git
cd staged-diff

# Install the Windows launcher (%APPDATA%\staged\bin)
py -3 .\staged install-launcher

# Install PowerShell completions
py -3 .\staged install-completion --shell powershell
```

1. Add the printed launcher folder (usually `%APPDATA%\staged\bin`) to your user **Path** environment variable.
2. To use `staged` immediately in your active PowerShell session:
   ```powershell
   $env:Path += ";$env:APPDATA\staged\bin"
   ```
3. Add the printed completion loader command to your `$PROFILE` to load completions automatically.

> [!NOTE]
> On Windows, `--shell powershell` also offers launcher setup once if no launcher is available. Declines are remembered; PATH changes remain manual.

---

### Installing the Agent Skill

The `stage` skill teaches your AI harness how to create and manage proposal files outside your working tree. The `unstage` skill does the reverse for review: it splits a change already in your workspace into one reversed session per intent (see [Reviewing a Change Already in Your Workspace](#reviewing-a-change-already-in-your-workspace-unstage)). `install-skill` installs both; pass `--skill stage` or `--skill unstage` for one. Install them for your editor:

```bash
# Cursor: install skill, set default review tool, and configure sandbox permissions
staged install-skill --tool cursor --default --configure-sandbox

# Codex: install skill into ~/.agents/skills/stage (terminal diff fallback)
staged install-skill --tool codex

# Claude Code: install skill into ~/.claude/skills/stage (terminal diff fallback)
staged install-skill --tool claudecode

# Windsurf / Cascade: install skill into ~/.codeium/windsurf/skills/stage
staged install-skill --tool windsurf

# Antigravity: install skill into ~/.gemini/config/skills/stage
staged install-skill --tool antigravity

# Zed: install skill into ~/.agents/skills/stage
staged install-skill --tool zed
```

- `--default`: Sets the selected harness as your default review tool.
- Codex and Claude Code default to terminal review (`--tool cli`).

| Harness          | Skill Destinations                                   |
| ---------------- | ---------------------------------------------------- |
| Cursor           | `~/.cursor/skills/stage`, `unstage`                  |
| Codex            | `~/.agents/skills/stage`, `unstage`                  |
| Claude Code      | `~/.claude/skills/stage`, `unstage`                  |
| Windsurf/Cascade | `~/.codeium/windsurf/skills/stage`, `unstage`        |
| Antigravity      | `~/.gemini/config/skills/stage`, `unstage`           |
| Zed              | `~/.agents/skills/stage`, `unstage`                  |

For VS Code, PyCharm, or custom harnesses, pass `--target-dir` pointing to the exact directory that will contain `SKILL.md`. It holds one skill, `/stage` unless `--skill` says otherwise:

```bash
# Custom harness or VS Code: install SKILL.md into custom directory
staged install-skill --tool vscode --target-dir /absolute/path/to/skills/stage
staged install-skill --tool vscode --skill unstage --target-dir /absolute/path/to/skills/unstage
```

---

### Sandbox & Storage Permissions

The installer prints the absolute path to your staging root. Your AI agent requires write permissions to this directory.

- **Cursor**: `--configure-sandbox` automatically adds the staging root to `~/.cursor/sandbox.json` and `~/.cursor/cli-config.json`.
- **Other harnesses**: Add the printed staging root to the harness's writable directory settings manually.

> [!IMPORTANT]
> Installing a skill instructs the agent to isolate files, but does not enforce a read-only workspace. Your editor's sandbox settings control filesystem permissions.

---

### Uninstalling

```bash
staged uninstall
```

Confirms removal of the CLI and installed integrations, then asks separately whether
to permanently delete sessions across all known roots and repositories. Sessions
are kept by default; deleting them discards unapplied proposals too.

For scripts, choose explicitly:

```bash
staged uninstall --yes --keep-sessions
staged uninstall --yes --remove-sessions
```

`--yes` confirms uninstall only. Without a terminal, it keeps sessions unless
`--remove-sessions` is supplied. Use `--root <path>` for an old session root that
is no longer configured. Session paths are listed before cleanup.

Uninstall removes the matching global npm package or manual command symlink,
the Windows launcher, completion hooks, installed skills, global settings, and
shell bindings. It preserves source checkouts, workspace files, unrelated files,
and modified installed skills. New installations record custom skill/profile
locations and sandbox permissions they add so uninstall can undo them. Older
unrecorded custom skills and sandbox permissions need manual cleanup.
Uninstall also removes the exact PowerShell loader from standard profile locations
and the dedicated Windows launcher directory from user PATH. Custom profile locations
need manual cleanup. Open a new terminal afterward to refresh PATH and completions.

## Preparing Proposals

### Using an AI Agent

In your editor or chat panel, instruct the agent:

> Use /stage to prepare these changes for review before applying them.

The agent initializes a session, writes complete proposed files to the staging directory, and reports the session ID.

Bind the session in your terminal:

```bash
cd /path/to/project
staged use --session <id>
staged
```

The agent maintains a `staged_changes.md` dashboard alongside the staged files with summary notes, file links, and test results.

---

### Manual Staging (Without an Agent)

You can also use `staged` manually to sandbox experimental changes or refactors:

```bash
staged init my-experiment --json
```

1. Write complete files to the returned `staging/` path, matching workspace-relative paths (e.g. `<staging-path>/src/example.py`).
2. Staging copies only the files you specify. It does not duplicate your entire repository, build artifacts, or dependencies.

---

### Reading & Writing Staged Files

Use `read` and `write` when an agent needs file access through the CLI:

```bash
# Read lines from the workspace original, including its full-file hash
staged read --workspace -f src/example.py --start-line 10 --end-line 20 --json

# Stage the original and replace those lines with input from a file
staged write -f src/example.py --from-workspace --start-line 10 --end-line 20 --stdin < replacement.txt

# Insert text before a staged line
printf '# Review this section\n' | staged write -f src/example.py --start-line 10 --stdin

# Read bytes, then replace a byte range in the staged file
staged read -f src/example.py --offset 0 --length 128
staged write -f src/example.py --offset 0 --delete-count 12 --text 'replacement'

# Replace a complete staged file, or append to it
staged write -f notes.txt --text 'Draft notes'
staged write -f notes.txt --append --text ' — revised'
```

- **Paths**: Exact relative paths; no fuzzy matching. Reads default to staging; `--workspace` reads originals. Writes stay inside `staging/`.
- **First Edit**: `--from-workspace` copies a missing staged file before editing and preserves permissions. Omit it for later edits.
- **Byte Ranges**: Offsets start at 0. `--length` limits reads; `--delete-count` selects bytes to replace. An offset without a delete count inserts bytes.
- **Line Ranges**: Lines start at 1; end lines are inclusive. Reads without an end line continue to EOF. Writes without an end line insert before the start line.
- **Input**: Supply `--text` or `--stdin`. No range replaces the entire file; empty input clears it. Newlines are never added automatically.
- **Conflict Check**: Pass `--expect-sha256 <hash>` from `read --json` to reject stale edits. This checks content; it does not lock other writers.
- **Output**: Reads emit raw bytes. `--json` adds range information and the full-file SHA-256; non-UTF-8 slices use Base64 with `encoding: "base64"`.
- **Preservation**: Edits preserve bytes outside the selected range, including CRLF. Line boundaries use LF; byte ranges can split UTF-8 characters.
- **Session metadata**: Add `--meta` to read or write a top-level session file such as `staged_changes.md`. `write --meta` creates the file when it is absent. `--meta` cannot be combined with `--workspace` or `--from-workspace`, and it cannot modify `session.json`, `renames.json`, or `summaries.json`.
- **Consistent selection**: Any command that accepts `-f` also accepts `--meta`. On metadata-capable commands it switches completion and file access to session metadata. On proposal-only commands (`--summary`, `summarize`, `diff`, `apply`, `clean`, `migrate`, `tui`, `feedback`, `fmt` and `check`) it is accepted as a no-op, left out of their help, and `-f` continues to complete proposal paths.

```bash
staged write --meta -f staged_changes.md --text '# Session notes'
staged read --meta -f staged_changes.md
```

The bundled skill teaches agents these commands. Approve the staging directory for writes and workspace reads in the host sandbox; command approval alone does not grant filesystem access. Session setup and review metadata also need access to the session directory and staged configuration. Limit agent command approvals to the intended subcommands: approving all of `staged` also permits commands such as `apply`.

---

### Creating, Copying, Renaming, and Deleting Proposals

Use managed exact-path operations instead of direct filesystem access:

```bash
staged create -f src/new.py                          # New empty staged file
staged create -f src/new.py --stdin < contents.py    # Alternative: create with bytes
staged copy --workspace -f src/example.py            # Workspace → staging
staged copy --workspace -f src/example.py --to src/variant.py
staged copy -f src/example.py --to src/second.py      # Staging → staging
staged rename -f src/example.py --to src/renamed.py
staged delete -f src/second.py                       # Discard the staged proposal
staged delete -f src/obsolete.py --workspace          # Propose a workspace deletion
staged create --meta -f notes.md --text 'Review notes'
staged rename --meta -f notes.md --to review.md
staged delete --meta -f review.md
```

These examples are alternatives. `--meta` keeps the same commands on session files beside `staging/`. `copy --meta` requires `--to`. Metadata destinations that already exist must be edited with `write --meta`. After each operation, agents update summaries before making another modification. All four commands accept `--json`; create accepts `--text` or `--stdin`, or creates an empty file when neither is provided. JSON results identify `operation` and `path`; create/copy/rename also return `size` and `sha256`, with `source` and `source_root` for copy/rename. Delete returns `mode: "discard"`, `"propose"`, or `"meta"`.

All destinations are staged. `copy` reads from staging unless `--workspace` is present; `--to` defaults to the source's relative path. There is no staging-to-workspace copy option: use an explicitly authorized `apply` for workspace writes. Copies preserve bytes and permission bits, do not inherit rename mappings or summaries, and leave their source intact. `create` can stage a replacement for a real workspace file if that path is not already staged. To edit an existing proposal, use `write`.

`rename` requires a staged source and a new `--to` path. It moves the file's summary and preserves the original workspace path in the rename manifest, including across repeated renames. Renaming back to the original path removes the rename mapping. New proposals without a workspace original remain new files. The real workspace file stays in place until an authorized apply.

`delete` without `--workspace` discards the exact staged proposal, removes its file summary and manifest entry, or cancels a pending deletion. `delete --workspace` instead records `_deletions` for an existing real file and removes any staged replacement; the real file remains untouched until apply. It rejects overlaps with pending renames: discard those proposals first. After plain delete, revise only the session summary because the file summary was removed; after `delete --workspace`, summarize the deletion path and session as usual.

Create, copy, and rename refuse staged destination collisions and pending-operation conflicts. Rename also refuses unrelated workspace destination collisions. These APIs reject traversal, symlinks, special files, and staging inside the workspace. They validate relevant metadata before editing. Publishing new files uses filesystem hard links to avoid replacing an existing destination, so the staging filesystem must support hard links. There is no multi-file transaction or cross-process locking guarantee; do not run simultaneous edits to the same session.

---

### Maintaining Change Summaries

Immediately after each modification, update that file's summary and the session summary before making another edit. Summaries describe the cumulative proposal in one sentence when possible, with at most three short sentences each. Keep detailed review notes and validation in `staged_changes.md`.

```bash
staged summarize -f src/example.py -m 'Handle empty input without raising an error.' --session-message 'Make input handling tolerate empty values.'
staged summarize -m 'Make input handling tolerate empty values.'
staged summarize -f src/example.py --stdin < summary.txt
staged summarize -f src/example.py --clear
staged --summary                         # Read every summary
staged --summary -f src/example.py       # Read one file summary
staged --summary --json                  # Read the stored summaries object
```

`summarize` writes. `staged --summary` reads. `-m` is short for `--message`. Omit `-f` to update the session summary; use an exact relative path to update or read a file summary. For a rename, use the destination; for a deletion, use the original path. Pair a file update with `--session-message` to update both atomically. `--message`, `--stdin`, and `--clear` are mutually exclusive, and one of them is required. `--stdin` expects UTF-8 text on every platform; invalid bytes leave the summaries unchanged. Empty text clears the selected summary. Reading with `--summary` does not create metadata. `--json` after a write returns the complete object. `staged --summary --json` returns that same object; add `-f <path>` to return `session`, `path`, and `summary` for that file. File and path arguments consistently use `-f` / `--file` and support completion. Session metadata file access additionally requires `--meta`.

`staged --summary` prints the intent (when recorded), the session summary, then each file with its status. Files are grouped by status (`MISSING`, `NEW FILE`, `MODIFIED`, `RENAMED`, `RELOCATED`, `DELETED`, `APPLIED`), with a blank line between groups. Each summary is indented and wrapped, with a blank line after it, so several summaries do not run together. Status tokens and paths are colored when the terminal supports color. The overview uses the same status groups, with a blank line between them.

All human-readable views share one layout:

```text
Repository:  /path/to/repo          labels end in a colon and line up within a block
Session:     4f2a

Intent 4f2a                         headings at column 0
    Make the parser tolerate...     text under a heading: 4 columns in
    Refs:      https://.../pull/42

  [NEW FILE]  notes.md              file rows: 2 columns in, status padded after the bracket
      Add release notes.            text under a row: 4 columns deeper (6)
```

Paths are never wrapped, so they stay copyable. Listings (`apply`, `undo`) use the same `[STATUS]  path` rows. When stdout is closed early (for example `staged --help-all | head`), staged exits quietly.

The CLI stores agent-authored summaries in `summaries.json` beside `staging/`, preserving unrelated entries:

```json
{
  "session": "Make input handling tolerate empty values.",
  "files": {
    "src/example.py": "Handle empty input without raising an error."
  }
}
```

The CLI does not generate summaries or enforce sentence counts. Older sessions display `(no summary yet)` until summaries are supplied. Agents using an older CLI can maintain this JSON directly after each edit.

Cleaning a file removes its summary; cleaning all changes or the last file also clears the session summary. Applying leaves summaries available for review. Migration carries the selected file summaries and removes stale destination summaries when an incoming file has none. A full migration into an empty session also copies the source session summary if the destination has none; partial migrations preserve the destination session summary. After partial cleanup or migration, revise the session summary immediately to describe the current proposal.

---

## Managing Sessions

### Shell Binding

Bind a session to your active terminal to avoid specifying `--session` on each command:

```bash
staged use --session my-conversation  # Bind session to current shell
staged                                # Overview of active session
staged diff -f src/example.py         # Diff file in active session
staged use --clear                    # Clear session and tool bindings
```

- **Prefix matching**: You can pass a unique prefix (e.g., `staged use --session abc`). Ambiguous prefixes list candidate sessions and exit safely.
- **Repository scoping**: Sessions are strictly scoped to the current repository root.

### Session Base (`--base`)

When a tool writes proposals against a git revision rather than your workspace as it is now (say an agent worked from `main` while you kept committing), pin the session's base to that revision:

```bash
staged use --base main                # Pin the active session's merge baseline to main
staged use my-conversation --base main  # Bind the session to this shell and pin its base
staged reset-base                     # Unpin it; baselines come from the workspace again
```

- Like [`apply --inverse --keep`](#moving-workspace-changes-into-a-session---inverse), it sets the session's base snapshots to the revision's contents. Files the session touches later, including files written straight into staging, take their baseline from it too.
- `staged apply` then 3-way merges the session's changes since the revision into the workspace, keeping your edits made since; overlapping edits stop as conflicts.
- The base is saved with the session, not the shell, and shows as `Base` in `staged`. Run it again to move it.
- `staged reset-base` removes the pin. Every file the session touches records the current workspace as its baseline again, as in a session created now without a base, so applies stop merging against the revision.

---

### Session Discovery

```bash
staged --sessions                       # List sessions with their change summaries
staged -R                               # List all sessions across all workspaces, including removed workspaces
staged --session other-id diff -f f.py  # One-time session override
```

Session IDs from `staged -R` are global: pass the full UUID (or at least eight hex characters) to `--session`, `--from`, or `--to` from any directory. Short names like `foreign` still resolve only in the current workspace.

---

### Persistent Defaults

```bash
staged set --default-session <id>         # Set global default session
staged set --repo --default-session <id>  # Set repository-level default
```

**Selection Precedence** (first match wins):

1. Command-line flag (`--session <id>`)
2. Environment variables (`STAGED_SESSION`, `STAGED_TOOL`)
3. Active shell binding (`staged use`)
4. Repository configuration (`<workspace>/.staged.json`)
5. Global configuration (`state.json`)
6. Auto-detection (newest session for the active workspace)

> [!TIP]
> If an AI agent creates a new subshell for each tool call, set a consistent `STAGED_SHELL_ID` environment variable across calls, or run `staged use --session <id>` at the beginning of each command.

---

## Reviewing Changes

### Inspecting Status & Diffs

```bash
staged                          # Concise overview
staged diff -v                  # Session and file summaries, paths, sizes, timestamps
staged diff -f src/example.py   # Open visual diff in configured editor
staged diff --all -v            # Print summaries and review all pending changes
staged diff -f src/example.py --tool cli # Open terminal diff
```

- `staged diff` without a selection shows the overview; add `-v` / `--verbose` for session and per-file summaries. With `-f <path>` or `--all`, it opens diffs in your configured editor, and `-v` prints summaries before each diff. Cross-session verbose review labels both sessions and their file summaries. It does not modify workspace files unless `-a` is passed.
- Additions and deletions are compared against an empty placeholder file so GUI editors can display a two-sided diff.
- `--tool cli` invokes `difft` (Difftastic) if available, falling back to `git diff --no-index`, then standard `diff`.

---

### Status Indicators

| Status      | Color    | Meaning                                                                  |
| ----------- | -------- | ------------------------------------------------------------------------ |
| `MODIFIED`  | Yellow   | Staged file differs from workspace file                                  |
| `NEW FILE`  | Cyan     | File exists only in staging                                              |
| `RENAMED`   | Magenta  | File is renamed in manifest                                              |
| `RELOCATED` | Magenta  | File is moved to another folder without renaming                         |
| `DELETED`   | Red      | Workspace file is marked for deletion                                    |
| `APPLIED`   | Green    | Workspace file matches staged file byte-for-byte (and POSIX permissions) |
| `MISSING`   | Bold Red | Rename recorded in manifest, but staged destination file is missing      |

Color support follows `NO_COLOR=1` (disable) and `FORCE_COLOR=1` (force enable).

---

### File Matching

When targeting a file (`-f <query>`), matching resolves in order:

1. Exact relative path
2. Exact filename (`Button.svelte`)
3. Subsequence or distinctive substring (`Btn.sve`, `nested/btn`)
4. Bounded typo match

Ambiguous queries display all candidate matches and exit without making changes. Quote paths containing spaces.

---

### Extracting Raw Paths and Opening Files

`path` prints an absolute path and `open` opens the same file in your editor. Both take one location flag; with none, they use the staged copy:

```bash
staged path -f example              # Staged copy in staging/ (the default)
staged path -w -f example           # Workspace original (for a rename, the original path)
staged path --meta -f changes       # Session file beside staging/, e.g. staged_changes.md
staged path --sandbox -f vite       # Sandbox entry inside staging/
staged path -s 4f2a -f example      # Same, in session 4f2a
staged open -w -f example           # open takes the same flags
```

`-f` matches the same way for every location: exact path, case-insensitive path, file name, letters in order (`chg` finds `staged_changes.md`), then a close misspelling. Ambiguous names list the candidates. `--meta` also accepts the aliases `staging.md` and `diff.md`. With `path --meta`, a name that matches nothing prints the path a new session file would have; `open` needs an existing file. Deletions have only a workspace path. `-s` selects the session, as on every command; `--staged` is still accepted for old scripts but does nothing.

### Recording the Original Intent

Summaries describe what the proposal does now. The intent records why the session exists: the original request, plus any PR/MR, issue, ticket or feature it belongs to. It is what you read weeks later to remember what you were doing.

```bash
staged init <id> --intent 'Make the parser tolerate empty input (review feedback).' --ref https://github.com/acme/app/pull/42
staged intent -m 'Make the parser tolerate empty input (review feedback).'   # Set or replace the text
staged intent --ref ACME-123                                                # Add a reference (repeatable)
staged intent --remove-ref ACME-123                                         # Remove one reference
staged intent --stdin < request.txt                                         # Multi-line request
staged intent --clear                                                       # Remove text and references
staged --intent                                     # Read it (colorized)
staged --intent --session <id>                      # ...for another session
staged --intent --json                              # Structured: text, refs, timestamps, session, branch
```

`intent` writes and `staged --intent` reads, the same way `summarize` and `--summary` pair up. `--message`, `--stdin`, and `--clear` are mutually exclusive. `--ref` and `--remove-ref` can be repeated and can be used alone or with them. References keep their order and duplicates are dropped. The intent is stored in `intent.json` beside `staging/`. Like `summaries.json`, `--meta` writes cannot change it.

The intent also appears at the top of `staged --summary`, in `staged -v`, in `staged --sessions` (truncated), and in the TUI header and info panel (`i`). Cleaning proposals keeps it. Migrating into a session that has no intent copies it across.

Agents record the intent once, at the start of a session, in the requester's words where possible. If the work clearly belongs to a PR/MR or issue (for example the current branch has an open PR), they add it with `--ref`. If they can't tell what feature or change prompted the request, they ask instead of guessing.

---

### Reviewing a Change Already in Your Workspace (`/unstage`)

`/stage` keeps a change out of your tree until you approve it. `/unstage` works the other way round, for a change that is already in your workspace, such as a large pull or merge request you have checked out. It splits the change into one **reversed** session per intent, so you can review each flow on its own. Ask the agent:

> Use /unstage to split PR 42 into its separate changes for review.

A reversed session (`staged init -r` / `--reverse`) stages the workspace *without* one intent. Its diffs, line counts and statuses describe that intent: they run from the staged copy (before the intent) to your workspace (with it). A file the intent added shows as `NEW FILE`, and one it deleted as `DELETED`. Git is not required.

The agent:

1. Gets the change as a diff, from the PR/MR, a branch, a patch file or your own edits.
2. Groups every hunk into intents, such as a schema change, a new flow, a refactor or generated files, and orders them for review.
3. Creates one reversed session per intent, for example `pr42-1-schema` and `pr42-2-checkout-flow`. Each has an intent, file summaries and a `staged_changes.md` that lists the other sessions and their dependencies.
4. Runs `staged compose` to check that the sessions split the change cleanly.

Review them like any session:

```bash
staged --sessions                     # every intent, in review order
staged use --session pr42-1-schema
staged tui                            # or: staged diff -v --all --tool cli
```

In the TUI the staged copy, which is the side before the intent, is on the left. `s` swaps the columns, and `--left staged|workspace` on `tui` and `diff` chooses at start. Comments go on the workspace side by default, so their line numbers match the checked-out change. `o` pulls a reviewed hunk into the session, which clears it from the diff. Applying a reversed session undoes its intent in your workspace, so `staged apply` asks first and `a` in the TUI is labelled `undo`.

#### Without an agent

`staged init -r --since <revision>` puts everything that changed since a git revision into one reversed session, uncommitted and untracked files included:

```bash
staged init -r --since origin/main --intent 'Review PR 42'
```

Review it whole, or split it by hand in the [VS Code extension](https://github.com/mdulc928/melchi-shared-useful/tree/main/packages/staged-vscode): **Review Workspace Changes…** creates the session, **Move to Another Session…** sorts files, hunks or selected lines into one session per intent, and **Check the Split** runs `staged compose`.

#### Checking the split (`staged compose`)

`staged compose [prefix ...]` undoes every reversed session's intent at once and reports:

- `OVERLAP`: two sessions change the same lines.
- `TWICE`: two sessions make the same change.

Give it the code from before the change to check completeness as well:

- `--base <directory>` takes a directory with the old code.
- `--base-rev <revision>` takes a git revision.

It then also reports:

- `MISMATCH`: undoing every intent does not give that code.
- `MISSING`: a changed file no session has.

It exits 1 when there is a problem, and `--json` prints the result.

```bash
staged compose pr42- --base-rev origin/main
staged compose pr42- --base ../app-before
```

---

## Interactive Terminal Diff TUI

Launch the built-in, zero-dependency interactive terminal diff viewer:

```bash
staged tui                    # Open TUI for all files in active session
staged tui -f src/example.py  # Open TUI focused on a specific file
staged diff --tui             # Alias via diff command
```

### Layout

- **Header**: session, branch, file count, open comments, diff mode, and the recorded intent.
- **File list** (left, `b` hides it): files grouped by status, with `+added -removed` counts and open comment counts (`●2`). The list scrolls to keep the selected file visible.
  - `t` shows the files as a folder tree instead, so you can see where each change lives. Folders come before files, a chain of folders that each hold only one folder shares a row (`src/staged/`), and each file starts with its status: `M` modified, `N` new, `D` deleted, `R` renamed or relocated, `✓` applied, `!` missing.
  - Folders and status groups fold. In the file list, Enter on one folds or unfolds it, Left folds (on a file: its folder), and Right unfolds. A folded row shows its file count and the combined `+added -removed` and comment counts. `j`/`k` stop on folder and group rows; `J`/`K` skip them and unfold the folder of the file they open.
  - `B` hides the diff so the file list fills the screen, with each file's summary beside it. Enter on a file, `Tab`, `B`, or a diff key such as `n` brings the diff back.
- **Diff** (right): a title line (status, path, counts, current hunk), the file summary, then the diff. By default it is side by side, with `Workspace Original` on the left and `Staged Proposal` on the right; `u` switches to unified, and `s` swaps the two columns (`staged tui --left staged|workspace` picks at start). A reversed session puts the staged copy, the side before its change, on the left.
  - Changed lines get a tinted background, green for added and red for removed. The words that changed get a stronger tint. A line that was mostly rewritten keeps just the line tint.
  - When a line exists on only one side, the other side shows a shaded blank.
  - Unchanged runs fold into one `⋯ N unchanged lines` row, keeping 3 lines of context around each hunk. Enter or `z` on a fold opens that fold; `z` anywhere else expands every fold in the file, and pressed again folds the unchanged runs back.
  - Fold any stretch yourself: select it with `v` and `j`/`k`, then press `z`. Only the unchanged lines in the selection fold, so changed lines between them stay in view. In a file with no unchanged lines (a new or deleted file), the whole selection folds and the row reads `⋯ N folded lines (N changed)`. Your folds last until you open them or expand the file, including across `u`.
  - Lines that have comments are never folded.
  - Long lines wrap at word boundaries; `W` truncates them instead.
  - Syntax highlighting colours the text of every line when `pygments` is installed (`H` toggles it). On 256-colour terminals changes are shown by background alone: a tint for each changed line and a stronger tint behind the changed words, so the text keeps its syntax colour. On 8-colour terminals changed lines stay green or red and only unchanged lines get syntax colours. To get `pygments`, accept the first-run offer or run `staged install-highlighting`: it installs into the Python staged runs on, which is `STAGED_PYTHON` when set and otherwise the first `python3` on PATH. A virtual environment gets pygments directly; any other Python gets it in staged's own data folder (`~/.local/share/staged/.vendor`), so the system Python is not changed and Homebrew or Debian Pythons that refuse `pip install` still work. If `pygments` already lives in a separate environment (a venv or uv environment), point the npm launcher at that interpreter with `STAGED_PYTHON`, e.g. `export STAGED_PYTHON=~/.venvs/staged/bin/python`.
- **Footer**: status messages on the left and the main keys for the focused pane on the right, starting with `? all keys`. When they don't fit on one line, the keys wrap onto lines above the status instead of being cut off. Confirmation prompts and comment input also appear here.
- **Key reference** (`?`): every key, using the full width, with long descriptions wrapped. On a short terminal it scrolls with `j`/`k`, `Ctrl-d`/`Ctrl-u`, and `g`/`G`, and a marker line shows how much is above or below.
- **Info panel** (`i`): the intent with its references, the session summary, and the current file's summary, paths, and comment counts. It scrolls like the key reference.

Terminals with 256 colors get the tinted palette. Others fall back to colored text.

The TUI remembers your view between runs: the tree or status-grouped file list (`t`), side-by-side or unified (`u`), wrapping (`W`), syntax highlighting (`H`), and whether the file list is shown (`b`). It saves them to `tui.json` beside the global preferences when you quit, and only if you changed one. Full-width file list (`B`), folds, and focus always start fresh. `staged uninstall` removes the file.

### Keys

| Keys | Action |
| --- | --- |
| `j` / `k` (Down / Up) | Move one line (in the file list: move to the next file, folder or group) |
| `Ctrl-d` / `Ctrl-u` (PgDn / PgUp) | Move half a page |
| `g` / `G` | First / last line |
| `n` / `p` | Next / previous hunk (wraps) |
| `J` / `K` | Next / previous file from anywhere |
| `Tab` / `Shift-Tab` | Move focus between the file list and the diff; the focused pane marks your place with `▶`, the other with `▷` |
| `Enter` | Open the selected file or fold / unfold the folder (file list), expand a fold, or comment on a selection |
| Left / Right (file list) | Fold / unfold the folder or group; Left on a file folds its folder |
| `u` | Side-by-side / unified |
| `s` | Swap the workspace and staged columns |
| `z` | Fold all unchanged lines / open every fold in the file; on a fold, open just that one |
| `v` … `z` | Fold the selected unchanged lines (in a new or deleted file: any selected lines) |
| `W` | Wrap / truncate long lines |
| `[` / `]` (Left / Right) | Choose the side comments attach to; while a token is selected, cycle tokens |
| `b` | Show / hide the file list |
| `B` | File list alone at full width with summaries (hides the diff) |
| `t` | File list as a folder tree / grouped by status |
| `i` | Info panel: intent, summaries, paths |
| `H` | Syntax highlighting (needs `pygments`) |
| `R` | Reload files, summaries, intent and comments from disk (for example after the agent revises) |
| `v` (Space) | Start / clear a multi-line selection |
| `w` | Select a token or expression on the line (`snippet_focus`) |
| `c` | Comment on the selection; saved to `feedback.json`. Long comments wrap, both while typing and inline in the diff. While typing, `←`/`→` move the cursor, `Home`/`End` (or `Ctrl-A`/`Ctrl-E`) jump to the start or end, and `Backspace`/`Delete` remove the character before or under the cursor |
| `e` | Edit the comment at the cursor: the input starts with its text, `Ctrl-U` clears it, `Enter` saves, `Esc` keeps the old text |
| `m` | Mark the comment at the cursor as being addressed / open again |
| `r` | Resolve / reopen the comment at the cursor |
| `x` | Delete the comment at the cursor (asks first) |
| `y` | Copy open comments to the clipboard as an agent prompt |
| `a` | Apply the hunk at the cursor (in the file list: the whole file); asks first |
| `A` | Apply the whole current file; asks first |
| `Ctrl-A` | Apply every pending file at once, like `staged apply --all`; asks first, and one `staged undo` reverts it all |
| `U` | Unpin the session base, like `staged reset-base`; asks first. The header shows a pinned base. |
| `E` | Edit the file in your editor at the cursor line: the side comments target (the staged copy, or the workspace in a reversed session). Asks first, naming the copy, editor and line. A terminal editor (`$EDITOR` with `--tool cli`) takes over the screen until you quit it; a windowed editor (PyCharm, VS Code, Zed, …) opens beside the TUI, and `R` reloads once you have saved. `staged undo` reverts the edit |
| `Ctrl-C` | Cancel a comment being typed or a pending question; otherwise quit (while `E`'s terminal editor is open, Ctrl-C goes to the editor). The terminal is restored on Ctrl-C, hangup and kill signals alike. |
| `o` | Pull the workspace side of the hunk at the cursor into the session (in the file list: the whole file); asks first |
| `v` … `a` / `o` | Apply or pull only the changed lines in the selection; asks first |
| `O` | Replace the whole current proposal with its workspace copy; asks first |
| `?` | Key reference with every key (scroll it with `j`/`k`, `Ctrl-d`/`Ctrl-u`, `g`/`G`) |
| `q` / `Esc` | Close a panel or clear a selection; `q` quits |

TUI applies use the same safeguards as `staged apply`. Protected branches are refused (use `staged apply --force` from the shell when you mean it). Branch drift is named in the confirmation prompt. File applies use the 3-way merge and conflict checks, and every apply, including a single hunk, records a backup so `staged undo` can roll back the latest one. Hunk applies work in place only: renames, deletions and non-UTF-8 files have to be applied as whole files. Errors appear in the footer instead of closing the TUI.

To take less than a hunk, select lines with `v` and press `a` (or `o` to pull). Only the changed lines in the selection move: in the side-by-side view, selecting a row takes its replacement; in the unified view, you can pick `-` and `+` lines separately, and a `-` line you leave out stays in the workspace. If either file changed on disk since the diff was drawn, the TUI refuses the selection; press `R` and select again.

`o` and `O` run apply the other way, from the workspace into the session, much like vimdiff's `do`. Use them to drop part of a proposal, or to carry edits you made in the workspace into the session before the agent revises it. They change only the staged file. The workspace and the merge baseline stay as they are, so pulls skip the branch checks. Each pull records a backup, so `staged undo` puts the proposal back. Proposed deletions and new files have nothing to pull from; clean those instead. To move whole git changes into a session, use [`staged apply --inverse`](#moving-workspace-changes-into-a-session---inverse).

---

## Reviewing in VS Code

The [VS Code extension](https://github.com/mdulc928/melchi-shared-useful/tree/main/packages/staged-vscode) reviews sessions inside the editor: hunks marked in workspace files, a peek or a full diff for each, inline comments, a session switcher, checks in the Problems panel, apply, pull, undo and discard, and splitting a change you already have. It runs `staged serve` for the open folder and reloads when the session changes on disk. Comments are the same `feedback.json` that `staged tui` and `staged feedback` use.

### Letting the agent see what you are looking at

The extension tells its `staged serve` which session, file, side and lines each window shows. An agent can ask for that, so "why is this here?" needs no path or session ID:

```bash
staged serve --view              # Windows on this workspace, the focused or last focused one first
staged serve --view --json       # The same for an agent, with the file's path and the comments at the cursor
staged serve --view -s 4f2a      # Only windows showing this session, in any workspace
staged serve --view --all-repos  # Every open window
```

Each window reports its own view, so windows can show different sessions. This only reads: it starts no server and never moves what is on your screen. Positions are recorded, not file contents.

---

## Managing Feedback & AI Agent Handoff

Review comments created via `staged tui` or the CLI are persisted in `<session>/feedback.json` (a managed session metadata file).

### Inspecting & Exporting Feedback

```bash
staged feedback                           # List comments grouped by file with line ranges & quotes
staged feedback -f src/example.py         # Filter comments for one file
staged feedback --json                    # Machine-readable JSON
staged feedback --prompt                  # Format as copy-pasteable Markdown prompt for AI agents
staged feedback --copy                    # Copy prompt directly to system clipboard
```

### Adding & Managing Comments from CLI

```bash
# Add a comment anchored to lines 10-14 and specific expression
staged feedback --add -f src/app.py --start-line 10 --end-line 14 --select 'return 42' -m 'Avoid magic number 42'

# Edit a comment's text (lines, side and status stay as they are)
staged feedback --edit fb-1 -m 'Name the constant instead'

# Track progress: open, addressing, resolved
staged feedback --addressing fb-1         # Being worked on, or only partly handled
staged feedback --reopen fb-1             # Back to open
staged feedback --resolve fb-1            # Mark comment fb-1 resolved
staged feedback --resolve-all             # Mark all comments resolved

# Delete comments
staged feedback --delete fb-1             # Remove comment fb-1
staged feedback --clear                   # Delete all comments
```

With `--side workspace`, `-f` can also name a workspace file the session does not change, by its exact path. The prompt tells the agent that file is not staged yet.

Comments keep the lines they were written on. When the code has changed since, the list, the prompt and the TUI show where the quoted lines are now, or `outdated` when they are gone. An `addressing` comment still counts as open in totals and prompts.

`feedback` uses action flags rather than subcommands: `--add`, `--edit`, `--addressing`, `--resolve`, `--resolve-all`, `--reopen`, `--delete` and `--clear` are exclusive, and with none of them it lists comments (`--prompt` and `--copy` format them for an agent). Line numbers are one-based like `read` and `write`, so 0 and negative values are rejected. Comment IDs complete after `--addressing`, `--resolve` and `--reopen` (comments not in that state yet), `--edit` and `--delete` (all comments).

---

## Zero-Replication Formatting, Linting & Ephemeral Sandbox

Verify code quality, syntax, and builds in staging without copying or mutating the working tree.

### 1. In-Place Formatting (`staged fmt`)

Formats staged files using the project's exact workspace configuration (`.prettierrc`, `biome.json`, `pyproject.toml`, `.clang-format`, `rustfmt.toml`) via the virtual stdin trick (`--stdin-filepath <workspace_file>`):

```bash
staged fmt -f src/index.ts                # Format a single staged file in-place
staged fmt --all                          # Format all staged files in-place
staged fmt --all --check                  # Dry-run check: exit 0 if formatted, exit 1 if changes needed
staged fmt --cmd 'ruff format --stdin-filename {workspace_file} -' # Custom formatter template
```

### 2. Linting & Typechecking (`staged check`)

Runs syntax, type, and import checks using virtual workspace overlays:

```bash
staged check -f src/app.py                # Python AST syntax check + workspace import validation
staged check --all                        # Check all staged files
staged check --sandbox                    # Force check to run in Tier 3 overlay sandbox
```

- **Python**: Zero-dependency `ast.parse` validates syntax immediately; imports are checked against workspace files and staged deletions; when `ruff`/`flake8`/`mypy` are available, `PYTHONPATH` and `MYPYPATH` overlays allow staged modules to override workspace modules.
- **TypeScript**: Generates `.review/tsconfig.staged.json` extending workspace `tsconfig.json` with `compilerOptions.rootDirs: [staging, workspace]`, resolving cross-file imports without copying. Diagnostics paths are rewritten to clean relative paths.
- **C/C++**: Virtual include flags (`-I<staging> -I<workspace>`) ensure staged headers shadow workspace headers cleanly.
- **Java**: `-sourcepath <staging>:<workspace>` allows staged and workspace classes to compile together seamlessly.

### 3. Ephemeral Copy-on-Write Sandbox (`staged exec`)

Runs arbitrary build commands, compilers, or test suites inside `<session>/.sandbox/`:

```bash
staged exec -- npm test                   # Run full test suite against proposed code
staged exec -- cargo check                # Check Rust project
staged exec -- make test                  # Run Makefile test targets
staged exec -- pytest tests/              # Run Python test suite
staged exec --sync -- npm run lint:fix    # Sync modified files back into staging/
staged exec --keep-sandbox -- make build  # Retain .sandbox/ directory for debugging
staged exec --staging --cwd apps/web -- tsc -p tsconfig.json   # Run in staging/ with only sandbox entries (see below)
```

- **Isolated, Deduplicated Materialization**: Nothing in the sandbox shares storage with the workspace, so in-place edits, installs, and build output never reach it. Unchanged files are copy-on-write clones; dependency and build directories (`node_modules`, `.venv`, `dist`, `build`, `target`, `.gradle`, …) are cloned wholesale, in a single `clonefile` call on APFS. Clones share disk blocks until written, so a 2 GB `node_modules` costs about two seconds and almost no space. On filesystems without copy-on-write (for example ext4 or NTFS) these become full copies: slower, but still isolated. Relative symlinks (including pnpm's) resolve inside the sandbox; absolute symlinks into the workspace are redirected into the sandbox, except inside wholesale-cloned directories; staged files are copied; deletions are omitted.
- **Transparent Output**: Sandbox directory paths in stdout/stderr are rewritten back to clean relative paths so build diagnostics match your workspace.
- **Automatic Teardown**: The sandbox is moved aside and deleted in the background after command execution, unless `--keep-sandbox` is passed.

### 4. Sandbox Entries for Editors and Tools (`staged sandbox`)

Staged files live outside the workspace, so an editor opening `<session>/staging/apps/web/src/App.tsx` cannot find the workspace's `node_modules` or `tsconfig.json`. JSX then fails with `JSX element implicitly has type 'any' because no interface 'JSX.IntrinsicElements' exists`. Sandbox entries are links and support files placed inside `staging/` at the workspace-relative path they mirror, so anything that walks up from a staged file finds them where it expects. They are recorded in `<session>/.sandbox-entries.json` and are never proposals: they stay out of diffs, apply, `fmt`, `check`, and `--list`.

```bash
staged sandbox                                         # List entries
staged sandbox --auto                                  # Link every node_modules above each staged file; wrap the nearest tsconfig/jsconfig
staged sandbox --auto --clone                          # Same, but node_modules become copy-on-write clones
staged link --sandbox -f libs/ui/node_modules          # Link the same workspace path at its mirrored location
staged copy --sandbox -f .oxlintrc.json                # Clone a workspace file or directory (writable, isolated)
staged copy --sandbox -f configs/lint.json --to apps/web/.lintrc   # Clone to a different staging path
staged link --sandbox -f src/generated --target /abs/codegen/out   # Link a different target
staged create --sandbox -f apps/web/vite.config.ts --stdin < config.ts   # Support file only the sandbox uses
staged write --sandbox -f apps/web/vite.config.ts --from-workspace --append --text '...'  # Seed from the workspace, then edit
staged read --sandbox -f apps/web/vite.config.ts --json  # Read, path and open also accept --sandbox
staged delete --sandbox -f apps/web/vite.config.ts     # Remove one entry; staged sandbox --clear removes all
```

- **`auto` wrappers**: the generated `tsconfig.json` extends the workspace config, includes the staged files beside it, and sets `rootDirs` so imports of unstaged workspace files resolve. A staged `tsconfig.json` is a proposal and is used as-is.
- **Project-specific setups**: agents can add whatever a project needs, such as a Vite or Vitest config with `resolve.alias` entries pointing at workspace sources, or links to generated code.
- **Links versus clones**: a link is free, but anything written through it lands in the workspace. A clone (`copy --sandbox`, `--auto --clone`) shares disk blocks until written, takes a few seconds for a large `node_modules`, and keeps writes in `staging/`. Relative symlinks that leave a cloned directory (pnpm workspace packages) are repointed at their workspace targets. Clone anything a command writes to, such as tool caches under `node_modules`.
- **Running in staging (`exec --staging`)**: runs the command directly in `staging/` with only the entries you added, so there is no workspace materialization and checks start immediately. `--cwd` picks the directory and local `node_modules/.bin` and virtualenv bins from it upward are on `PATH`. Afterwards, files the command created outside entries are discarded and proposal edits are reverted unless `--sync` is passed; writes into clone entries persist until the entry is removed. Use the full `exec` sandbox when a check needs the whole workspace.
- **Safety**: entries and proposals never overwrite each other; writing a proposal at an entry path fails until the entry is removed. `remove` and `clean --session` unlink entries without following them into the workspace.
- **Limits**: editor ESLint still lints with default rules; use `staged check` for the project's lint configuration.

---

## Applying Changes, 3-Way Merge & Rollback (Undo)

### Applying Proposals

```bash
staged apply -f src/example.py     # Apply a single file
staged apply --all                 # Apply all staged additions, edits, and deletions
```

**Shortcuts via `diff`**:

```bash
staged diff -f src/example.py -a   # Apply directly instead of opening diff
staged diff --all -a              # Apply all changes
staged diff -f src/example.py -ac  # Apply file, then clean its staged copy
```

### Moving Workspace Changes Into a Session (`--inverse`)

`staged apply --inverse` runs apply the other way. Every file that differs between a git base and your workspace moves into the active session as a proposal, and those workspace files are restored to the base:

```bash
staged apply -i --all                     # Move everything changed since HEAD (untracked files included)
staged apply -i -f src/example.py         # Move one changed file
staged apply -i --base main --all         # Move everything that differs from main, committed work included
staged apply -i --keep --all              # Copy the changes into the session; the workspace stays as is
staged apply --all                        # Later: bring the changes back
```

- `-i` / `--inverse` takes an optional version-control system (`git`, the default). `--base REF` picks the revision to diff against and restore (default `HEAD`).
- Modified files, new files (indexed or untracked, respecting `.gitignore`), deletions, and renames git detects become the matching `MODIFIED`, `NEW FILE`, `DELETED`, and `RENAMED` proposals. Symlinks, submodules, and type changes are skipped with a note; `.staged.json` never moves.
- Your changes are copied into staging before any workspace file is restored, and the restore records a backup, so `staged undo` puts the workspace back the way it was.
- `-k` / `--keep` copies the changes into the session without touching the workspace or the git index, and records no backup. Later applies merge against `--base`, so `staged apply` onto the untouched workspace changes nothing, and after you reset the workspace it brings the changes back.
- Moved paths are unstaged in the git index (reset to `HEAD`), so with the default base `git status` comes back clean. `staged undo` restores file contents but not that index state.
- It asks for confirmation (pass `-y` in scripts), refuses unmerged paths, and refuses paths that already have a proposal in the session. `--force` and `--no-merge` do not apply.

---

### Conflict Safety & Automatic 3-Way Merge

- **Base Snapshots**: The first time an existing workspace file is touched by a staging command (`write`, `create`, `copy`, `rename`, `delete --workspace`), `staged` records a base snapshot in `<session>/.base/` and `<session>/.base.json`. A session pinned with [`staged use --base <ref>`](#session-base---base) records the file's contents at `<ref>` instead.
- **Automatic 3-Way Merge**: If you edit a workspace file concurrently after staging begins, `staged apply` detects the drift. If the changes do not overlap with the staged proposal, it automatically performs a clean 3-way merge (`[MERGED]`) using `git merge-file -p` (or pure-Python `difflib.SequenceMatcher` fallback). The merged file keeps the workspace file's line endings, so an LF proposal for a CRLF file merges normally.
- **Conflict Preflight Guard**: If changes overlap and conflict, `staged apply` halts during preflight before mutating any workspace files, warning you of the conflict. Pass `--force` to overwrite or `--no-merge` to disable automatic merging.

---

### Instant Rollback (`staged undo`)

Before any file in the workspace is modified, `staged apply` records an atomic snapshot in `<session>/.backups/`:

```bash
staged undo                               # Atomically roll back the most recent apply
staged undo --force                       # Roll back even if workspace files were edited after apply
staged undo --json                        # Output machine-readable JSON result
```

- Restores modified, merged, and deleted files to their exact pre-apply state and unlinks files that were newly created by the apply.
- If files were modified in the workspace *after* the apply, `staged undo` guards against accidental data loss and prompts for confirmation unless `--force` or `-y` is passed.
- After a TUI pull (`o` / `O`), `staged undo` restores the staged file instead of the workspace, with the same guard for staged edits made since.

---

### Git Branch Guards

Two distinct checks prevent applying changes to unintended branches:

1. **Protected Branches**: Opt-in (empty list by default). If your current branch matches a protected pattern, apply is blocked unless overridden with `--force`.
2. **Changed Branches (Drift)**: If you staged changes on `feature/a` but your workspace is now on `feature/b`, apply pauses for confirmation. In scripts, pass `--yes`.

```bash
staged apply -f src/example.py --force # Override protected branch
staged apply -f src/example.py --yes   # Confirm applying on drifted branch
```

**Configuring Branch Protection**:

```bash
staged set --repo --protected-branch main --protected-branch 'release/*'
staged set --repo --branch-protection true
```

---

## Renames, Moves, and Deletions

Tracked in `<session-directory>/renames.json` beside `staging/`:

```json
{
  "src/new-name.py": "src/old-name.py",
  "lib/helper.py": "src/helper.py",
  "_deletions": ["src/obsolete.py"]
}
```

- **Renames & Moves**: Put the complete new file under `staging/` (e.g. `staging/src/new-name.py`). Map destination to original workspace path in `renames.json`. Apply writes the destination before deleting the original.
- **Deletions**: Add the relative workspace path to `_deletions`. Do not remove the workspace file while staging.
- **Constraints**: Normalized relative paths with forward slashes only. No symlinks, `.git` metadata, traversal (`../`), or overlapping rename chains (`A -> B` and `B -> C` in the same batch).

---

## Cross-Session Comparison & Migration

### Comparing Sessions

Compare the same file across two independent approaches:

```bash
# Compare two specific sessions
staged diff --between approach-a approach-b -f src/example.py

# Compare active session against another
staged diff -f src/example.py --compare-session approach-b
```

Pass `-f <file>` or `--all`. Deletions cannot be compared across sessions. Cannot be combined with `--apply` or `--clean`.

---

### Migrating Staged Files

Copy staged files, renames, and deletions from one session to another:

```bash
staged migrate --from approach-a --to approach-b -f src/example.py
staged migrate --from approach-a --to approach-b -f 'src/*.py'      # Quote globs
staged migrate --from approach-a --to approach-b --all             # All files
```

- If `--to` is omitted, targets the active session; if the current workspace has none, `staged` creates a new session there (same as `staged init` with a generated id).
- Source session and workspace files remain unchanged.
- If destination files exist or workspace files are newer, migration pauses. Pass `--force` to deliberately overwrite. _(Timestamp checks flag potential staleness; they do not perform a 3-way merge)._

---

## Cleaning Up

```bash
staged clean -f src/example.py     # Discard one staged file
staged clean --all                 # Discard all staged files in this session
staged clean --all -s <id>         # Discard all staged files in session <id>
staged clean -s                    # Delete the active session folder from disk
staged clean -s <id>               # Delete session <id>
staged clean -f src/example.py -y  # Confirm discard noninteractively
```

- `clean -f` / `clean --all`: Clear staged files and their manifest entries, keeping the session, its intent and its origin branch. `-s <id>` / `--session <id>` picks the session, as on every other command.
- `clean -s [<id>]` without `-f` or `--all`: Removes that whole session folder (the active one when no ID is given) and clears shell bindings and default-session settings that point at it.
- A bare `-s` cannot be combined with `-f` or `--all`, because it doesn't name a session; `clean` with no selection is an error.
- **Safety**: `clean` only removes files under the staging area; it **never** modifies workspace files.

---

## Editor & Storage Configuration

### Selecting a Review Editor

```bash
staged use --tool cursor              # Set for current shell
staged set --tool cursor --default     # Set global default
staged set --repo --tool zed          # Set repository-level default
staged diff -f file.py --tool pycharm # One-time override
```

Built-in tools: `cursor`, `antigravity`, `windsurf`, `vscode`, `pycharm`, `zed`, `codex`, `claudecode`, `cli`.

---

### Editor Compatibility

| Adapter       | CLI Command                             | Documentation / Evidence                                                                           |
| ------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `vscode`      | `code -r -d original staged`            | [VS Code CLI Docs](https://code.visualstudio.com/docs/configure/command-line)                      |
| `pycharm`     | `pycharm diff original staged`          | [PyCharm Diff Viewer](https://www.jetbrains.com/help/pycharm/command-line-differences-viewer.html) |
| `zed`         | `zed --diff original staged`            | [Zed CLI Reference](https://zed.dev/docs/reference/cli)                                            |
| `cursor`      | `cursor -r --diff original staged`      | Verified in local CLI parser                                                                       |
| `antigravity` | `antigravity-ide -r -d original staged` | Verified in local CLI parser                                                                       |
| `windsurf`    | `windsurf -r --diff original staged`    | Standard vendor CLI flags                                                                          |

Codex, Claude Code, and CLI use terminal diffs (`difft`, `git diff`, `diff`). For PyCharm, `staged` checks standard PATH names, JetBrains Toolbox scripts, macOS application bundles, and Linux Snap packages.

---

### Custom Editor Configuration

Register any diff tool that supports a command-line interface:

```bash
staged set-tool my-editor --name 'My Editor' \
  --diff-cmd 'my-editor --diff {orig} {staged}' \
  --open-cmd 'my-editor {staged}'
staged use --tool my-editor
```

Both `{orig}` and `{staged}` are required for `--diff-cmd`; `{staged}` is required for `--open-cmd`. Custom IDs cannot overwrite built-in adapters.

---

### Storage Locations

| Data                   | macOS / Linux / WSL           | Windows Native                |
| ---------------------- | ----------------------------- | ----------------------------- |
| Sessions               | `~/.local/share/staged`       | `%LOCALAPPDATA%\staged`       |
| Global preferences     | `~/.config/staged/state.json` | `%APPDATA%\staged\state.json` |
| TUI view               | `~/.config/staged/tui.json`   | `%APPDATA%\staged\tui.json`   |
| Repository preferences | `<workspace>/.staged.json`    | Same layout                   |

POSIX systems respect `XDG_DATA_HOME` and `XDG_CONFIG_HOME`.

```bash
staged set --root /path/to/root               # Override default staging root
staged init my-conv --root /path/to/root      # Override root for this session only
staged set --session-root /extra/root         # Add additional discovery directory
```

---

## Shell Completion

Interactive `staged` and `staged init` offer completion setup on first use. You can also install it manually:

```bash
# Bash: configure ~/.bashrc and ~/.bash_profile
staged install-completion --shell bash

# Zsh: link completion script and configure ~/.zshrc
staged install-completion --shell zsh

# PowerShell: link completion script
staged install-completion --shell powershell
```

- **Bash & Zsh**: Symlinks completion scripts into your configuration folder and adds a managed block to `~/.bashrc` or `~/.zshrc`.
- **PowerShell**: Links the completion script and prints a loader for `$PROFILE`.
- **Activation**: Run the printed activation command or restart your shell after setup.
- **Setup Prompt**: Remembers declines per shell. Skips CI, redirected streams, help, and machine output. Set `STAGED_NO_PROMPT=1` to disable it.
- **Suggestions**: Commands, supported options, session IDs, and editor IDs.
- **Substring Matching**: Tab-completion matches any case-insensitive substring on `-f` (e.g., `staged diff -f btn<Tab>`).
- **Ambiguous Zsh Matches**: The first Tab lists matching files without replacing the typed query. Press Tab again to select the first match, and further Tabs to cycle. A unique match completes immediately.

---

## Command Reference

Syntax: `<value>` is required, `[value]` is optional, `|` indicates alternatives. Quote paths containing spaces.

```text
staged [common options] [command] [command options]
staged help [command]          # same as staged [command] --help
staged --help-all
```

Help is formatted like a BSD manual page (`man tr`): NAME, SYNOPSIS, DESCRIPTION with each option and an indented explanation, COMMON OPTIONS, EXAMPLES and SEE ALSO. The top-level page adds the grouped command list, ENVIRONMENT and EXIT STATUS. Section headings are bold, flags are bold cyan and arguments are underlined when the terminal supports color. Help longer than the terminal opens in `$PAGER` (default `less -R`). Usage errors print the synopsis and point to `--help`.

### Common Options

Every command accepts these, but a command's help lists only the ones that change what it does. The others are still accepted, so existing scripts keep working.

| Option                      | Meaning                                                         | Listed for |
| --------------------------- | --------------------------------------------------------------- | ---------- |
| `-s <id>`, `--session <id>` | Select session by ID or prefix; with `use`, binds to shell      | Commands that act on a session |
| `--root <dir>`              | Override staging root; with `set`, saves as default             | Commands that find sessions |
| `-t <id>`, `--tool <id>`    | Select editor adapter (also selects that editor's staging root) | `diff`, `open`, `use`, `set`, `install-skill` |
| `--shell <name>`            | Select Bash, Zsh, or PowerShell for setup                       | `init`, `install-completion` |
| `-v`, `--verbose`           | Include the intent and summaries; the overview also shows paths, line counts, sizes and times | top level, `diff` |
| `-h`, `--help`              | Show the command's manual without running an operation          | all |


### Top-Level Options

| Option              | Meaning                                    |
| ------------------- | ------------------------------------------ |
| `--sessions`        | List sessions for the current repository   |
| `-R`, `--all-repos` | List sessions across repositories          |
| `--list`            | Print proposed file paths, one per line    |
| `--summary`         | Print session and file summaries; use `-f` for one file |
| `--intent`          | Print the original request and its PR/MR/issue references |
| `--json`            | Structured output for the overview, `--sessions`/`-R`, `--list`, `--summary` or `--intent` |
| `--help-all`        | Show the full command and option reference |

---

### Overview & Subcommands

| Command              | Key Options                                                          | Description                                                       |
| -------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `staged`             | `[-v]`, `[--sessions]`, `[-R]`                                       | Show overview of active session, workspace sessions, or all roots |
| `read` | `-f <path>`, `[--workspace\|--meta]`, `[--offset <n>]`, `[--length <n>]`, `[--start-line <n>]`, `[--end-line <n>]`, `[--json]` | Read exact file contents or ranges |
| `write` | `-f <path>`, `(--text <text>\|--stdin)`, `[--meta]`, `[--offset <n>]`, `[--delete-count <n>]`, `[--start-line <n>]`, `[--end-line <n>]`, `[--append]`, `[--from-workspace]`, `[--expect-sha256 <hash>]`, `[--json]` | Write complete files or edit ranges inside staging or session metadata |
| `create` | `-f <path>`, `[--meta]`, `[--text <contents>\|--stdin]`, `[--json]` | Create a new staged or metadata file, refusing existing destinations |
| `copy` | `-f <source>`, `[--workspace\|--meta]`, `[--to <destination>]`, `[--json]` | Copy workspace, staged, or metadata contents |
| `rename` | `-f <source>`, `--to <destination>`, `[--meta]`, `[--json]` | Move a staged proposal or a metadata file |
| `delete` | `-f <path>`, `[--workspace\|--meta]`, `[--json]` | Discard a staged proposal, propose a workspace deletion, or delete metadata |
| `summarize` | `[-f <path>]`, `(-m <message>\|--stdin\|--clear)`, `[--session-message <message>]`, `[--json]` | Write session and file summaries |
| `intent` | `[-m <text>\|--stdin\|--clear]`, `[--ref <ref>]...`, `[--remove-ref <ref>]...`, `[--json]` | Record the original request and related references |
| `init`               | `[id]`, `[-r]`, `[--since <ref>]`, `[--json]`, `[--root <p>]`        | Initialize or reuse a staging session; `-r` makes it reversed, and `--since` fills it with what changed since a git revision |
| `use`                | `--session <id>`, `--tool <id>`, `--base <ref>`, `--clear`           | Bind session or tool to current shell, or pin its base            |
| `done`               | `[-s <id>]`, `[--reopen]`, `[--json]`                                | Mark a session as reviewed, or open it again                      |
| `reset-base`         | `[-s <id>]`, `[--json]`                                              | Remove the base pinned with `use --base`                          |
| `diff`               | `-f <f>`, `--all`, `-a`, `-c`, `-ac`, `--between <a> <b>`, `[--left <side>]`, `[--json]` | Review or apply visual diffs in editor; `--left` picks the side shown first; `--json` with the overview, `-a` or `-c` |
| `compose`            | `[prefix ...]`, `[--base <dir>\|--base-rev <rev>]`, `[--json]`       | Check that reversed sessions split one change cleanly             |
| `serve`              | `[-s <id>]`, `[--root <p>]`, `[--view [-R] [--json]]`                | Serve sessions, diffs and feedback to an editor extension over stdio; `--view` prints what the editor windows show |
| `apply`              | `-f <f>`, `--all`, `[--force]`, `[-y]`, `[--json]`                   | Apply complete staged files to workspace                          |
| `path`               | `-f <f>`, `[-w\|--meta\|--sandbox]`, `[-s <id>]`                      | Print the absolute path of the staged copy, workspace original, session file or sandbox entry |
| `open`               | `-f <f>`, `[-w\|--meta\|--sandbox]`, `[-s <id>]`                      | Open the same files in your editor                                |
| `clean`              | `(-f <f>\|--all) [-s <id>]`, or `-s [<id>]` alone, `[-y]`, `[--json]` | Discard staged files, or delete a whole session folder           |
| `migrate`            | `--from <id>`, `[--to <id>]`, `(-f <q>\|--all)`, `[--force]`, `[--json]` | Copy staged files and metadata between sessions               |
| `set`                | `[--repo]`, `--tool`, `--default-session`, `--root`                  | Save persistent preferences                                       |
| `set-tool`           | `<id>`, `--name`, `--diff-cmd`, `--open-cmd`                         | Register custom editor adapter                                    |
| `install-skill`      | `[--tool]`, `[--default]`, `[--target-dir]`, `[--skill]`, `[--configure-sandbox]` | Install `/stage` and `/unstage` skills for agent harness |
| `install-completion` | `[--shell bash\|zsh\|powershell]`                                    | Install tab completion                                            |
| `uninstall` | `[--yes] [--keep-sessions\|--remove-sessions]` | Remove the CLI and integrations; optionally delete known sessions |
| `install-launcher`   |                                                                      | Install the standalone Windows launcher                           |
| `install-highlighting` |                                                                    | Install pygments for syntax highlighting in `staged tui`          |

---

## Troubleshooting

| Situation                           | Resolution                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `staged` command not found          | Add `~/.local/bin` (or `%APPDATA%\staged\bin`) to your shell `PATH`.                         |
| No staging session found            | Confirm current directory is in the workspace. Check `staged --sessions` or `staged -R`.     |
| Session workspace does not exist    | The workspace directory was removed. `staged -R` still lists the session and marks the workspace not found. `staged clean --session <id> -y` removes that session only. |
| Session selection ignored           | Environment variables (`STAGED_SESSION`) or CLI flags take precedence over shell bindings.   |
| Session lost between agent calls    | Use persistent shells or pass `STAGED_SHELL_ID` across agent subprocess calls.               |
| File or session is ambiguous        | Provide exact relative path or full session ID.                                              |
| Unknown session from `staged -R`    | Use the full session UUID (or ≥8 hex chars), not a local alias, when the session belongs to another workspace. |
| `JSX.IntrinsicElements` or missing package types in editor | Run `staged sandbox --auto` (the VS Code extension offers this when you open such a file), or add project-specific entries with `staged link --sandbox` / `staged write --sandbox`. |
| Editor launcher missing             | Ensure editor CLI is in `PATH`, switch with `staged use --tool`, or use `--tool cli`.        |
| Agent denied write access           | Add printed staging root path to harness writable directory permissions.                     |
| Protected or changed branch warning | Use `--force` for protected branches; use `-y` for drifted branches.                         |
| `MISSING` status                    | Staged file missing for a tracked rename. Add destination file or clean the entry.           |
| Migration refuses to copy           | Destination file exists or workspace file is newer. Pass `--force` to overwrite.             |
| Apply fails mid-batch               | Inspect `staged`. Apply is atomic per-file, not a transaction; earlier files remain applied. |

---

## Development and Testing

```bash
python3 -m unittest discover -s tests -v
npm pack --dry-run
```

Tests execute against isolated temporary directories without modifying your user configuration or active working tree. See [SPEC.md](SPEC.md) for behavioral contracts and [IMPLEMENTATION.md](IMPLEMENTATION.md) for roadmap items.
