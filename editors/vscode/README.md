# Staged for VS Code

Review the changes an agent staged with [`/stage`](../../README.md), next to your own code.

- **Inline hunks**: open a workspace file and every proposed hunk is marked, with **Apply**, **Keep Mine** and **Comment** above it.
- **Peek or full diff**: click a hunk's summary to peek at it in place, or **Peek Changes** on a file to open all of its hunks. **Open Full Diff** is on every peek.
- **Edit the proposal**: type in the staged side of a full diff and save, or use **Edit** on a hunk to change its proposed lines in the peek.
- **Selected lines**: select part of a hunk, on either side of a diff, to apply or keep only those lines.
- **Comments**: select code and press `Cmd+' C`, or use the `+` in the gutter. Edit, resolve, reopen and delete comments where they are. They follow their lines when the agent revises the file.
- **Copy for the agent**: copy one comment, one file's, or all open feedback as a prompt.
- **Sessions**: the sidebar lists this worktree's sessions by the request behind them. Open one to see its intent and files, and go back with **All Sessions**. The status bar switches too. Everything refreshes when the agent changes the session.
- **Mark as done**: finish a session and choose whether to keep it, clear its proposals or delete it. Done sessions move to their own group and can be reopened.
- **Tree or status**: show a session's files as a folder tree or grouped by status, as `t` does in `staged tui`.
- **Summaries**: expand a file or session to read its summary, or use **Show Summaries** to expand them all.
- **Check and format**: **Check Proposal** runs the project's linters and type checkers on the staged files and lists what they find in the Problems panel. **Format Proposal** runs its formatter. **Run Command on Proposal…** runs your tests, or anything else, in a throwaway copy with the proposal applied.
- **Intent and summaries**: edit them like files; saving writes them to the session.
- **Your own changes**: start a session, add a file from the explorer, propose deleting or renaming one, or bring your git changes in.
- **Between sessions**: move or copy files to another session, or move a single hunk or selected lines.
- **Merge base**: pin the revision applies merge against, or remove it.

## Review a change you already have

This is the other direction, [`/unstage`](../../GUIDE.md#reviewing-a-change-already-in-your-workspace-unstage): the change is in your workspace, such as a checked-out pull request, and you want to review it in parts.

1. Choose **Review Workspace Changes…** above the list of sessions, and what to compare with: `HEAD`, or the branch yours started from.
2. Review the whole change in one session, or copy a request for your agent to split it by intent.
3. To split it yourself, use **Move…** above a hunk, or **Move to Another Session…** on a file or selected lines. Each new session is named by its intent.
4. **Check the Split** confirms that the sessions together are exactly the change, and lists what overlaps or is missing.

Reviewing and splitting never change workspace files. Undo a move by moving the change back.

## Try it

From a checkout, open your project with the extension loaded:

```bash
code --extensionDevelopmentPath="$PWD/editors/vscode" /path/to/your/project
```

To install it:

```bash
cd editors/vscode && npm install && npm run package
code --install-extension staged-vscode-0.1.0.vsix
```

An installed extension runs `staged` from `PATH`, which must have the `serve` command. Set `staged.path` to use another copy.

## Keys

On macOS press `Cmd+'`, elsewhere `Ctrl+'`, then:

| Key | Action |
| --- | --- |
| `S` | Switch session |
| `C` | Comment on the selection |
| `Y` | Copy all open feedback for the agent |
| `N` / `P` | Next / previous hunk |
| `A` / `O` | Apply the hunk at the cursor, or only the selected lines / keep your side |
| `E` | Edit the proposed lines of the hunk |
| `V` / `F` | Peek at the hunk / at every hunk in the file |
| `D` | Open the full diff |
| `T` | Files as a folder tree / grouped by status |
| `K` | Check the proposal |
| `M` | Move the hunk at the cursor, or only the selected lines, to another session |

## Settings

| Setting | Default | Use |
| --- | --- | --- |
| `staged.path` | `staged` | The CLI to run |
| `staged.inlineHunks` | `true` | Mark hunks in workspace files |

The extension also makes the input of VS Code's comment boxes transparent by default, so it is one flat colour while you edit. This applies to every extension's comment boxes; set `editorCommentsWidget.replyInputBackground` in `workbench.colorCustomizations` to change it.

## Limits

- Only the first folder of a multi-root workspace is used.
- Hunks that touch the same lines cannot be moved into one session separately; move them together.
- Hunks are hidden while a workspace file has unsaved edits, because they describe the file on disk.
- VS Code gives extensions no way to put a diff editor between lines, so a peek is a diff block in a comment widget, and editing one uses the plain comment editor, without the file's syntax colours. The first one may open the Comments panel; set `comments.openView` to `never` to stop that.

## Development

```bash
npm install
npm run typecheck
npm test              # line logic and the client, against this checkout's CLI
npm run test:vscode   # the extension in a real VS Code window with a throwaway profile
```

There is no build step. `lib/client.js` talks to `staged serve`; [SPEC.md](../../SPEC.md) documents the protocol, which any other editor can use.
