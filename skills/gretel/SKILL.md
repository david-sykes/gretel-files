---
name: gretel
description: Create, edit, inspect and share versioned project folders with Gretel (the `gret` command). Use when a folder contains a `.gret/` folder, when you are given a `.gret` file, or when the user asks to version, checkpoint, restore, pack or share a project with Gretel.
---

# Working with Gretel projects

A Gretel project is an ordinary folder with a hidden `.gret/` folder that holds its version history. A `.gret` file is a packed project: the folder plus its full version history in one file.

## Before you edit

- If you have a `.gret` file, unpack it first: `gret unpack FILE [DEST]`.
- Run `gret status` and `gret history --limit 10` to see what changed and why.
- If `gret status` shows changes that are not checkpointed yet and you did not make them, ask the user before you continue. Never discard them.

## While you work

- Add and edit files with your normal tools.
- Never edit anything inside `.gret/`, and never run `git` commands on a Gretel project. Use `gret` only.

## Checkpoints

Record a checkpoint after each meaningful change that you have checked, not after every file write:

```sh
gret checkpoint -m "Clean the sales data

Removed 12 duplicate rows. Checked that totals still match the Q3 report." \
  --author YOUR-AGENT-NAME \
  --meta source="Q3 sales report"
```

- The first line of the note says what changed. Further lines say why, what you assumed and how you checked it.
- Set `--author` to your agent name.
- Use `--meta KEY=VALUE` for short facts such as sources. A key can repeat. Keys use letters, digits and hyphens.
- Do not invent sources or evidence. Do not put secrets or raw prompts in notes or metadata.
- Do not checkpoint failed or half-done work as if it were finished. If you stop with changes not checkpointed yet, tell the user.

## Restore and share

- Ask the user before `gret restore VERSION`. Restore adds a new version; it needs all changes checkpointed first.
- Run `gret verify` before you share a project and after you unpack one you do not know.
- `gret pack` writes the full version history to one `.gret` file. Pack only after every change has a checkpoint.
- A `.gret` file includes deleted files from older versions. If the history may hold sensitive material, ask the user, and use `gret export DEST` to share only the latest files.
- Add `--json` to any command when you need to read the output.
