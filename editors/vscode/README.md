# Staged for VS Code

Review the changes an agent staged with [`/stage`](../../README.md), next to your own code.

- **Inline hunks**: open a workspace file and every proposed hunk is marked, with **Apply**, **Keep Mine** and **Comment** above it.
- **Peek or full diff**: click a hunk's summary to peek at it in place, or **Peek Changes** on a file to open all of its hunks. **Open Full Diff** is on every peek.
- **Comments**: select code and press `Cmd+' C`, or use the `+` in the gutter. Edit, resolve, reopen and delete comments where they are. They follow their lines when the agent revises the file.
- **Copy for the agent**: copy one comment, one file's, or all open feedback as a prompt.
- **Sessions**: switch from the status bar or the Staged sidebar. Everything refreshes when the agent changes the session.
- **Everything else**: apply all, undo, discard, summaries, and the remaining CLI commands from **Run CLI Command…**.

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
| `A` / `O` | Apply the hunk at the cursor / keep your side of it |
| `V` / `F` | Peek at the hunk / at every hunk in the file |
| `D` | Open the full diff |

## Settings

| Setting | Default | Use |
| --- | --- | --- |
| `staged.path` | `staged` | The CLI to run |
| `staged.inlineHunks` | `true` | Mark hunks in workspace files |

The extension also makes the input of VS Code's comment boxes transparent by default, so it is one flat colour while you edit. This applies to every extension's comment boxes; set `editorCommentsWidget.replyInputBackground` in `workbench.colorCustomizations` to change it.

## Limits

- Only the first folder of a multi-root workspace is used.
- Hunks are hidden while a workspace file has unsaved edits, because they describe the file on disk.
- VS Code gives extensions no way to put a diff editor between lines, so a peek is a read-only diff block in a comment widget. The first one may open the Comments panel; set `comments.openView` to `never` to stop that.

## Development

```bash
npm install
npm run typecheck
npm test              # line logic and the client, against this checkout's CLI
npm run test:vscode   # the extension in a real VS Code window with a throwaway profile
```

There is no build step. `lib/client.js` talks to `staged serve`; [SPEC.md](../../SPEC.md) documents the protocol, which any other editor can use.
