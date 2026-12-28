# /stage

Below is my insight, and everything else following that is syntax.

💡 For things that I want to know and understand (like when I'm accountable to someone for the code I'm generating):

- Have the agent work outside the working tree.
- I pursue my own understanding during that time.
- _Later_, bring the changes.

This is how we learned to code in the first place, and I imagine this is how we get better too when using AI a lot.

_`staged` gives the agent its own working space outside my git working tree. My IDE stays mine and I apply only what I want to keep._

My hope is that you can use this as **a starting point** for your own workflow setup. Part of the reason I just provide the code is so that you can set it up to your desire with the model of your choice.

Let's get to it.

## The "Syntax"

- **Agent SKILL:** `/stage` - Informs agent of this workflow
- **Agent SKILL:** `/unstage` - The reverse: splits a change already in your workspace, such as a checked-out PR/MR, into one reversed session per intent so you can review each flow on its own

- **CLI Tool:** `staged`
  - Tracks an agent's proposed edits in real files outside your working tree.
  - `staged diff` - open a visual diff with your working tree in your favorite IDE.
  - `staged apply` - apply the changes you like.

> **Note:** I recommend pairing `staged` with an editor that can open a visual two-file diff from the command line: VS Code(-ish), PyCharm, or Zed. See [editor setup](GUIDE.md#editor-compatibility). Your diff tool does not need to be the same as your agent.

**P.S.** I would love to learn what you think, if you'll just leave a comment or send me a message on the social platform of your choice. You can find my links in my profile 🙏.

## In VS Code

The [VS Code extension](https://github.com/mdulc928/melchi-shared-useful/tree/main/packages/staged-vscode) shows proposed hunks in your workspace files, with inline comments for the agent, a session switcher and buttons to apply, keep or undo.

## Install and Setup

> Requires **Python 3.8+**.

#### First

```bash
# clone the repository
git clone https://github.com/mdulc928/staged-diff.git
cd staged-diff
```

#### Second

> Requires `Node.js >= 18` / `npm`

Installs the cross-platform command launcher automatically:

```bash
npm install -g .
```

#### Manual Setup

If you prefer not using `npm`, configure the CLI manually for your platform:

##### macOS or Linux

```bash
mkdir -p ~/.local/bin
ln -sf "$(pwd)/staged" ~/.local/bin/staged
```

⭐️ Ensure `~/.local/bin` is in `PATH`.

##### Windows

⭐️ Use `PowerShell`

```powershell
# Create the command launcher (%APPDATA%\staged\bin):
py -3 .\staged install-launcher

# Add to user PATH permanently:
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$env:APPDATA\staged\bin", "User")
```

### Shell Completion (Optional)

Enable tab-completion for commands and staged filenames (also prompted to install on first run):

```bash
staged install-completion --shell zsh        # macOS / Linux (Zsh)
staged install-completion --shell bash       # Linux / Git Bash
staged install-completion --shell powershell # Windows (PowerShell)
```

### Syntax Highlighting (Optional)

`staged tui` highlights syntax when `pygments` is available (also offered on first run):

```bash
staged install-highlighting
```

It installs pygments for the Python staged runs on (`STAGED_PYTHON` when set). A virtual environment gets it directly; any other Python gets it in a folder only staged uses, so the system Python is not changed.

### Install Agent Skill

Install the `/stage` and `/unstage` skills into your AI agent harness (e.g. Cursor, Antigravity, Claude Code, Windsurf, Codex, Zed):

```bash
# Example with Cursor:
staged install-skill --tool cursor --default --configure-sandbox
```

For other editors and agent harnesses, see [setup in the guide](GUIDE.md#installation-and-agent-setup).

### Uninstalling

```bash
staged uninstall
```

Cleanly removes the CLI, shell completion hooks, installed agent skills, and global settings.

- **Safe by default**, so no need to worry about accidentally deleting things you didn't want to. Your source checkout and git workspace files are never touched.
- **Script-friendly**: Run `staged uninstall --yes --keep-sessions` (or `--remove-sessions`) for non-interactive cleanup.

See [GUIDE.md](GUIDE.md#uninstalling) for detailed options.

## Use

In your agent, enter **“/stage solve all of life's mysteries”**. It will stage the changes, and report its session ID.

```bash
# staged use --session <id>               # if you need to switch sessions
staged                                    # see everything the AI staged
staged --sessions                         # list sessions with their change summaries
staged diff -v                            # see session and per-file summaries
staged diff -f example.py                 # review a file in your editor
staged diff -f example.py -a              # apply that file when you're ready
staged diff -f example.py -c              # clean/discard that file if not needed


# Useful

staged open -f example.py                 # edit the staged file
staged open --meta -f staged_changes.md   # edit review notes or dashboards
staged diff --all -v                      # review remaining changes with summaries
staged apply --all                        # apply all staged changes
staged apply -i --all                     # move your git changes into the session (workspace back to HEAD)
staged apply -i --keep --all              # copy them into the session, leaving the workspace as is
staged clean --session                    # discard the active session directory

# Prefer reviewing in the terminal?
staged diff -f src/example.py --tool cli
staged open --meta -f staged_changes.md --tool cli
```

> [!TIP]
>
> - **File vs. bulk selection**: Use `-f` / `--file <path>` for a single file and `--all` for bulk operations (or `--session` with `clean` to discard an entire session). Positional filenames and positional `all` are no longer accepted.
> - **Actions require a target**: `apply`, `clean`, `migrate`, and `diff` actions/comparisons require an explicit selection; running `staged diff` alone shows the overview.
> - **Metadata files**: `read`, `write`, `create`, `copy`, `rename`, `delete`, `path`, and `open` accept `--meta` for session files such as `staged_changes.md`. `staged open` searches staged files unless `--meta` is set.

Agents can also manage proposal files directly through the CLI without touching your working tree:

```bash
staged create -f src/new.py --text 'initial contents'
staged copy --workspace -f src/example.py
staged copy -f src/example.py --to src/variant.py
staged rename -f src/example.py --to src/renamed.py
staged delete -f src/variant.py                  # Discard staged proposal
staged delete -f src/obsolete.py --workspace     # Propose deletion for later apply
staged write --meta -f staged_changes.md --text '# Review notes'
```

All staged modifications stay isolated in staging until applied. `--meta` reads and writes session notes beside `staging/` (for example `staged_changes.md`) so agents do not need a separate file tool for them. Agents attach concise explanations with `summarize`, and read them back with `--summary`:

```bash
staged summarize -f example.py -m 'Handle empty input without raising an error.' --session-message 'Make input handling tolerate empty values.'
staged --summary
staged --summary -f example.py
```

`staged --summary` prints the session summary and each file summary, grouped by status with a blank line between groups. Those summaries also surface in `staged --sessions` and `staged diff -v`.

**The tool does more:** compare sessions, migrate staged changes, clean up files, configure your favorite editor, and more.

See [GUIDE.md](GUIDE.md) for detailed instructions, examples, and troubleshooting, or run `staged --help`. Use `staged <command> --help` for one command or `staged --help-all` for the complete option reference.

## License

[MIT](LICENSE) © 2026 [Melchisedek Dulcio](https://github.com/mdulc928). See [LICENSE](LICENSE) for details.

#### Ways to Say Thank You and Support

> **(ABSOLUTELY OPTIONAL)**: _My intention is for as many people as possible to use this to help themselves because this workflow has helped me SOO much! But I also acknowledge the need to give people a way to reciprocate, so here are the ways🙏._

- Follow on Socials (check out [GitHub profile](https://github.com/mdulc928))
- [Say Thank you: $3 (Stripe)](https://buy.stripe.com/14AdR91jf8Vj2wu7ur1Jm01)
- [Say Big Thank you: $10 (Stripe)](https://buy.stripe.com/bJe7sL6Dz2wVb30bKH1Jm02)
- [Go Crazy: (you choose) (Stripe)](https://buy.stripe.com/8x2fZhfa5gnL5IG9Cz1Jm03)
