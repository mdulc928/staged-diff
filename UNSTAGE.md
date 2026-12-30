---
name: unstage
description: Split a change that is already in the workspace (a checked-out PR/MR or branch, or the user's own edits) into reversed staged sessions, one per intent, so a reviewer can review each flow on its own with the staged CLI. Use when the user asks to unstage, untangle, decompose or split a large change for review. This is the reverse of /stage, not Git index unstaging (git restore --staged).
---

# Review a finished change with `/unstage`

`/stage` keeps a change out of the workspace until it is approved. `/unstage` starts from a change that is already in the workspace, such as a large pull or merge request the reviewer has checked out. It splits that change into one **reversed** session per intent. A reversed session (`staged init -r`) stages the workspace *without* its intent, so `staged tui` and `staged diff` show exactly that intent as the change from staging to the workspace.

Never create, modify, rename or delete files in the workspace, and never change its branch or index. Everything this workflow writes goes into staged sessions. Never run `staged apply` on these sessions unless the user asks: applying a reversed session **undoes** its intent in the workspace. If the workspace does not yet contain the change (for example the PR is not checked out), ask the user to check it out; do not do it yourself.

## Discover available commands

Run `staged --help` and `staged help <command>` (especially `init`, `compose` and `tui`) before relying on a command or flag; never guess syntax. The `/stage` skill describes `read`, `write`, `create`, `copy`, `rename`, `delete` and `summarize` in full; this skill uses them the same way.

## 1. Get the change

You need the change as a diff and, ideally, the code from before it to verify the split against. Any source works, and none has to be git:

- a PR/MR: `gh pr diff <n>` or `glab mr diff <n>`, plus its description (`gh pr view <n>`, `glab mr view <n>`)
- a branch or revision: `git diff <base>...` (the workspace side is the current files)
- a patch file the user gives you
- the user's uncommitted edits: `git diff` against `HEAD`, or a copy of the files from before

Note what the "before" side is: a revision (`--base-rev`) or a directory holding the old code (`--base`). Step 5 uses it. If there is none, say so; the check is then weaker.

## 2. Plan the intents

Read the whole change before grouping it: the description, the commit messages if any, the list of files and the diff itself.

An intent is a part a reviewer can judge on its own: one behavior change, one flow, one refactor. Commits are a hint, not the answer, because they often mix concerns. Give each of these its own intent so it does not bury the logic:

- pure refactors and renames with no behavior change
- mechanical edits: formatting, import order, lint fixes
- generated files, lockfiles and snapshots
- tests that only follow a change elsewhere (or keep them with that change, whichever reads better)

Every hunk belongs to exactly one intent. If a hunk serves two, put it where a reviewer needs it first and mention it in the other intent's summary. Two to seven intents is typical. If the change is really one intent, say so and stop; one session adds nothing over the PR view.

Order the intents for review: foundations first (types, schema, helpers), then the flows that use them, then mechanical and generated changes. Note dependencies, for example that intent 3 calls a function added in intent 1.

## 3. One reversed session per intent

Use descriptive session IDs, unlike `/stage`: a shared prefix, the review order and a slug, such as `pr42-1-schema` and `pr42-2-checkout-flow`. The intent says what that part of the change does and why, in the author's terms where the description gives them. Add the PR/MR as a reference.

```bash
staged init pr42-1-schema -r --json --intent 'Add the orders.status column and backfill it.' --ref <PR/MR URL>
```

`init` selects the new session in this shell. Then, for each file the intent touches, stage the file as it was **before this intent only**: the current workspace contents with this intent's hunks undone and every other intent's hunks left in.

- **File the intent modified**: `staged copy --workspace -f <path>`, then undo each of this intent's hunks with `staged write -f <path> --start-line <a> --end-line <b> --stdin`, putting back the hunk's old lines (the `-` side of the diff). Read the staged copy with `staged read -f <path> --json` first and guard writes with `--expect-sha256`. Work from the last hunk to the first so earlier line numbers stay valid. Omit `--end-line` to insert old lines the intent removed.
- **File the intent added**: `staged delete -f <path> --workspace`. This records it; nothing is deleted.
- **File the intent deleted**: `staged create -f <path> --stdin` with its old contents.
- **File the intent renamed from `<old>` to `<new>`**: `staged copy --workspace -f <new>`, `staged rename -f <new> --to <old>`, then undo the intent's edits to the contents as above.
- **File one intent added and another edited**: the first records the addition with `delete --workspace`; the second stages the workspace copy minus its own hunks.

The session's overview and diffs read as the intent: a file the intent added shows as `NEW FILE`, one it deleted as `DELETED`.

Right after each file, summarize it for the reviewer. Say what this intent does in this file and what to check, not just what changed:

```bash
staged summarize -f <path> -m 'Adds the status column; check the default for existing rows.' --session-message 'Schema change for order status, with backfill.'
```

Then write `staged_changes.md` with `staged write --meta -f staged_changes.md --stdin`. Include:

- the PR/MR link and title;
- where the change and its "before" side came from;
- every session of this review, in order, with its one-line intent;
- this session's dependencies;
- your own notes on what deserves a close look, labelled as yours (the reviewer decides).

## 4. Check each session reads right

For each session, `staged diff -v --all --tool cli` must show only that intent, running from staging to the workspace. Anything else in it is a hunk that belongs to another intent, or a mistake in undoing one.

## 5. Verify the split

`staged compose` undoes every reversed session's intent at once. It reports lines that two sessions change (`OVERLAP`) or change the same way (`TWICE`). Given the "before" side, it also reports files where the combined result differs from it (`MISMATCH`) and changed files that no session has (`MISSING`):

```bash
staged compose pr42- --base-rev <base revision>     # the before side is a git revision
staged compose pr42- --base <directory>             # the before side is a directory with the old code
staged compose pr42-                                # overlaps only, when there is no before side
```

`--base` skips version-control directories and dependency and build trees such as `node_modules`. Fix the sessions and run it again until it passes. Do not present the split until it passes, or until you have told the user exactly which paths fail and why.

## 6. Hand over the review

Give the user the sessions in review order, each with its intent, file count and dependencies, and the commands:

```text
staged --sessions                       # every intent, with its summary
staged use --session pr42-1-schema      # pick one
staged --intent                         # what this part of the change is for
staged tui                              # review it
staged diff -v --all --tool cli         # or read it in the terminal
```

In the TUI the side before the intent is on the left by default.

- **Swap the columns:** press `s`, or choose at start with `staged tui --left workspace` (or `--left staged`). `staged diff --left` does the same for editor and terminal diffs.
- **Comments:** they target the workspace side by default, so their line numbers are the real line numbers of the checked-out change and can be posted to the PR/MR as they are. `staged feedback --prompt` collects them per session.
- **Addressing comments:** when you change the code for one, mark it `staged feedback --addressing <id>`, then add a new line to it with a short description of what was done. `--edit` replaces the whole text, so repeat the reviewer's words above your line. Keep it to one short, plain sentence: what you did, never why. Use `--resolve` only if all of it is handled.

Two TUI actions change files. Both ask first and can be reversed with `staged undo`:

- `o` pulls a hunk's workspace side into the session, so the hunk drops out of this intent's diff. Use it to clear reviewed hunks from view. `staged compose --base…` then reports the file, because no session holds that hunk anymore.
- `a` undoes the hunk in the workspace itself. Use it only to try the code without that part.

## Refresh after new pushes

When the user updates the workspace to a newer version of the change:

1. Diff the old version against the new one.
2. Assign each new hunk to an intent, or to a new session.
3. Rebuild every affected file in every session from the new workspace contents, minus that session's intent.
4. Update the summaries.
5. Run `staged compose` again.

## Clean up when asked

Keep the sessions until the user is done. Remove them only once they ask:

```bash
staged clean -s pr42-1-schema --yes    # repeat for each session of this review
```

`staged clean -s <id>` deletes the whole session, including its intent and feedback, and asks for confirmation unless `--yes` is given. It never changes the workspace. Export feedback the user still wants first.
