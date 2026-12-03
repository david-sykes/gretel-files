# Gretel Files

[![test](https://github.com/david-sykes/gretel-files/actions/workflows/test.yml/badge.svg)](https://github.com/david-sykes/gretel-files/actions/workflows/test.yml)

<!-- TODO: picture of Gretel following breadcrumbs -->

Gretel Files is an open framework for portable versioning of any folder. It puts the power of version control in the hands of ordinary computer users. Any complex, multi-file project can be versioned in place and shared as a single file over email, Slack, WhatsApp or Google Drive.

> **Status:** early development. The `gret` command line tool works; see the [Roadmap](#roadmap) for what comes next.

## Problem statement

The more I work with AI agents, the more I find myself quickly producing complex projects made up of many files. This might be a small web app for exploring an idea, a presentation with lots of generated figures, a financial model spread across several spreadsheets, or a script with several large input and output CSVs.

My agents make changes to these projects faster than I can keep up with and I struggle to remember what we changed and why. When I want to share a project, I typically zip it up and in doing so lose the history and context.

The standard set of tools that worked in the past don't work as well here:

- **Zip files and shared drives** just keep the latest files and don't have the full history and context. Google Drive and Dropbox keep old copies of each file on its own, with no snapshot of the whole project and no note saying why it changed
- **GitHub** is built for code. These projects are often large (100 MB or more), full of data and images, sometimes sensitive, short-lived and so don't warrant a full GitHub repository to themselves. The people I want to share these projects with also don't use Git or have a GitHub account
- **Agent reasoning** ends up in chat logs or a pile of `.md` files, separate from the work it explains

I built Gretel Files and made it open source to try and solve for these problems. Gretel Files lets you checkpoint a whole folder in one command, with a note explaining the changes. It then packs the project and its full history into one file that you can send over email, Slack or WhatsApp, or drop in Google Drive. Whoever opens it gets the same folder with every version and every note.

## How it works

![A project folder is packed into one .gret file, sent to a colleague, and unpacked into the same folder with the same history](docs/images/how-it-works.png)

A Gretel project is an ordinary folder. You and your agents add or edit files with any app or tool.

Inside the folder, a hidden `.gret/` folder holds the history. When you run `gret checkpoint`, Gretel records every file in the folder as a new version, with your note.

![A worked example in 5 steps. You start tracking a folder, add and edit files, and record a checkpoint. Then an agent adds and edits files and records a checkpoint with its own name. At each step the folder shows which files are in the latest version and which are not checkpointed yet.](docs/images/checkpoints.png)

Between checkpoints, you and your agents add or edit files as usual. `gret status` lists the files that changed since the last checkpoint. When the work is in a good state, run `gret checkpoint` with a note that says what changed and why.

When you want to share the project, `gret pack` writes the project and its full version history to one `.gret` file next to the folder. Your colleague runs `gret unpack` and gets the same folder, with the full version history and notes.

The history is one straight line, and you can go back to any version with `gret restore`.

## Install

You need [Node.js](https://nodejs.org) 20 or later. Gretel runs on Git, and there are two ways to install it:

**Option 1: Git included (recommended).** Gretel downloads its own copy of Git (about 150 MB), so you don't need to install anything else:

```sh
npm install -g https://github.com/david-sykes/gretel-files/releases/latest/download/gretel-files.tgz
```

**Option 2: Bring your own Git.** If you already have Git 2.34 or later (run `git --version` to check), add `--ignore-scripts` to skip the download. Gretel then uses your Git:

```sh
npm install -g --ignore-scripts https://github.com/david-sykes/gretel-files/releases/latest/download/gretel-files.tgz
```

Either way, check that it works:

```sh
gret --help
```

These commands always install the [latest release](https://github.com/david-sykes/gretel-files/releases/latest). To update Gretel, run your install command again with `--prefer-online` added, so npm downloads the newest file. To remove Gretel, run `npm uninstall -g gretel-files`.

## Quick start

### Start a new project

`gret init` with a folder name creates the folder and records version 1:

```sh
gret init market-study
cd market-study
```

### Or track a folder you already have

Go into the folder and run `gret init` with no name. Version 1 holds every file that is already there:

```sh
cd market-study
gret init
```

### Then

Add or edit some files in your usual apps, then see what changed:

```sh
gret status
```

Record a checkpoint with a note:

```sh
gret checkpoint -m "Add regional sales figures"
```

See the history:

```sh
gret history
```

Pack the project into one file to share:

```sh
gret pack
```

This writes `market-study.gret` next to the folder. Send it by email, Slack or any other way. Your colleague unpacks it:

```sh
gret unpack market-study.gret
```

## Commands

| Command | What it does |
|---|---|
| `gret init [PATH]` | Start tracking a folder and record version 1. |
| `gret status` | List files added, changed or deleted since the last checkpoint. |
| `gret checkpoint -m NOTE` | Record a new version with a note. Does nothing if no files changed. |
| `gret history` | List versions, newest first, with dates, authors, notes and metadata. |
| `gret diff [FROM] [TO]` | Show what changed. With no versions given, compare the last checkpoint with the files now. |
| `gret restore VERSION` | Bring back the files from an older version, as a new version. |
| `gret pack [OUTPUT]` | Write the project and its full version history to one `.gret` file. Add `--force` to replace an existing file. |
| `gret unpack FILE [DEST]` | Turn a `.gret` file back into a project folder. |
| `gret export DEST` | Copy the latest files only, with no history. Add `--version N` for an older version. |
| `gret verify` | Check that the history is complete and not damaged. |

Every checkpoint records an author: the `--author` you give, or else the `GRET_AUTHOR` environment variable, or else your computer login name.

The output uses colour, symbols and a timeline for people. Add `--json` to any command for output that scripts and agents can read. Set `NO_COLOR=1` to turn colour off.

## Sharing a project

You can share a project in two ways:

- **`gret pack`** writes one `.gret` file that holds the full version history and notes. Use it when the other person needs the history.
- **`gret export`** copies only the latest files, with no history. Use it when the other person needs only the result.

A `.gret` file keeps the full version history, including files that you deleted later. If you ever checkpointed sensitive data, share with `gret export`, not `gret pack`.

Email and chat apps limit attachment sizes. For a large project, put the `.gret` file in Google Drive or a similar service and share the link.

## Using Gretel with AI agents

Gretel ships an agent skill in [`skills/gretel/SKILL.md`](skills/gretel/SKILL.md). It tells an agent to checkpoint after each meaningful change, to write a note that says what changed and why, and to never edit the `.gret/` folder directly.

An agent can name itself as the author and add any details it wants to keep as `key=value` metadata:

```sh
gret checkpoint -m "Clean the sales data" \
  --author cleaning-agent \
  --meta source="Q3 sales report" \
  --meta confidence=0.85
```

Each `--meta` adds one line to the version. A key can repeat, for example 2 `source` lines. Keys use letters, digits and hyphens, and each value fits on one line.

For longer reasoning, add more lines to the note. The first line of the note is the short summary.

The author, note and metadata are part of the version history, so they travel with the `.gret` file. Gretel records what the agent says, but it does not check it.

## Design principles

Gretel Files is designed to be:

- **Open:** Open source, forever. It is only valuable if lots of people adopt it.
- **Flexible:** A project can contain any type of file, text or binary.
- **Lightweight:** The goal is the minimum code and specification needed to make this work.
- **Portable:** A `.gret` file can be shared like any other file.
- **Human and agent collaborative:** Humans and agents can both add or edit files in a project, create checkpoints with notes, and read the checkpoint history.
- **Quick to pick up:** A new human or agent opening a `.gret` project can quickly learn what has been done and why by reading the checkpoint notes.
- **One simple history:** Each project has one line of versions, like the version history in Google Docs.
- **Easy to get started:** You do need to install something, but dependencies are kept to a minimum.

## Why not just use Git?

1. **Gretel is also for people who don't use Git.** Git asks users to learn staging, commits, branches, merges, remotes and many options. Gretel has 10 commands and plain words: checkpoint, version, restore, pack. Git users can use it too.
2. **A `.git` folder gets in the way.** Inside another Git repository, a project with its own `.git` folder hides its files from the outer repository. Code editors and AI agents also treat it as a code repository and may run Git commands on it. Gretel keeps its history in `.gret/`, so every other tool sees an ordinary folder.
3. **It is Git underneath, with guardrails and opinionated simplifications.** The simplifications: one line of history, every file tracked, and a restore that adds a version instead of deleting any. The guardrails: Gretel never changes a file's bytes, runs no hooks, refuses to pack work that is not checkpointed yet, and checks every `.gret` file before it unpacks it. Plain Git can always open a `.gret` file, so you lose nothing.

## Why Node.js and Electron?

I want Gretel to work for people who never open a terminal, so the end goal is a desktop app that anyone can install. Many desktop apps that run on both Mac and Windows, like Slack, VS Code and GitHub Desktop, are built with Electron, which runs on Node.js.

Writing Gretel in Node.js means:

- The command line tool, the desktop app and a VS Code extension can all share the same code
- Gretel can ship its own copy of Git using [dugite](https://github.com/desktop/dugite), the same package GitHub Desktop uses, so nobody has to install Git themselves
- Electron apps are easy to install on work laptops, usually without admin rights

The `.gret` format itself doesn't depend on Node.js. It's written down in [FORMAT.md](FORMAT.md), so anyone can build their own tools that read and write Gretel projects.

## Known limitations

Gretel is deliberately simple, so there are some things it doesn't do (yet):

- Each project has one line of history. If two people edit their own copies of the same project, Gretel can't combine their changes. Comparing and merging `.gret` files is on the [Roadmap](#roadmap)
- Gretel only records a version when you run `gret checkpoint`. It doesn't save automatically, so save your files in your apps first
- Photos, videos and zip files don't shrink between versions. Each time one changes, the `.gret` file grows by close to its full size. Text, CSVs and Office files do much better
- Empty folders, file dates and file permissions aren't kept (apart from whether a file is executable)
- Symbolic links and Git repositories inside the project aren't allowed. You'll need to move them out of the project folder first
- Don't run two `gret` commands on the same project at the same time. Gretel doesn't lock the project yet

## Advanced concepts

### Restore adds a new version

![Five versions in a line. Version 5 restores version 3, and version 4 is kept.](docs/images/history.png)

Restore works like "Restore this version" in Google Docs. When you restore version 3, Gretel copies the files from version 3 and records them as a new version (version 5 here), with the note "Restore version 3". Version 4 stays in the history, so you can still go back to it. A restore never loses anything.

### What Gretel tracks

Gretel tracks every file in the project folder, including hidden files. It leaves out only:

- its own `.gret/` folder
- `.git/` folders
- `.DS_Store` (macOS) and `Thumbs.db` (Windows) files

`.gitignore` files have no effect on Gretel. If your project contains a `.gitignore` file, Gretel versions it like any other file, and it still tracks the files that `.gitignore` lists. This keeps the rule simple: what is in the folder is in the history. A `.gretignore` file is on the [Roadmap](#roadmap).

### Built on Git

Gretel uses [Git](https://git-scm.com), the most widely used version control system, to store versions. You never need to use Git yourself.

- The hidden `.gret/` folder is a standard Git repository.
- A `.gret` file is a standard [Git bundle](https://git-scm.com/docs/git-bundle).
- Gretel brings its own copy of Git, from [dugite](https://github.com/desktop/dugite). If that copy is missing (you installed with `--ignore-scripts`, or a company network blocked the download), Gretel uses the Git on your computer (2.34 or later). If there is no Git at all, `gret` says so.
- Gretel has no branches. A project has one line of versions.

If Gretel ever disappears, plain Git can still open your files:

```sh
git clone -b main market-study.gret recovered
```

### Gretel and your own Git

Gretel keeps its Git repository separate from any Git you use yourself.

**A different folder name.** The repository is in `.gret/`, not `.git/`. Git, GitHub Desktop and code editors do not treat a Gretel project as a Git repository. Gretel names its repository in every Git command it runs (`--git-dir` and `--work-tree`), so Git never searches for a repository on its own.

**Projects inside a Git repository.** A Gretel project can be inside a folder that you manage with Git. Gretel never changes that outer repository: not its history, its branches, its staging area or its settings. The outer repository sees the project files and the `.gret/` folder as ordinary files. To keep Gretel's history out of it, add this line to its `.gitignore`:

```
.gret/
```

Large `.gret` files usually don't belong in a Git repository either, so you may also want to add `*.gret`.

Gretel refuses to start a project inside another Gretel project.

**Fixed settings.** Your own Git settings cannot change how Gretel stores your files:

- Gretel ignores your personal and system-wide Git settings. It sends its own settings with every Git command, so they win over anything in the project's `.gret/config` file too.
- Gretel turns off line-ending conversion, file filters and every other setting that can change a file's bytes. This includes rules in any `.gitattributes` file in your project. Each file comes back exactly as you saved it.
- Gretel turns off hooks (scripts that Git can run automatically) and Git's own automatic clean-up. Instead, Gretel packs the history after every checkpoint (`git gc`), so Git stores each version as the differences from the one before and the `.gret/` folder stays close to the size of a `.gret` file.

**A clean environment.** Before each Git command, Gretel removes every `GIT_*` environment variable (and `LOCAL_GIT_DIRECTORY`), because these variables can point Git at a different repository or settings. Then Gretel sets only the variables it needs, for example to block password prompts. Gretel never connects to a network.

### Using Gretel from your own code

The `gret` command is a thin layer over a small Node.js library. Apps, editor extensions and scripts can use the library directly:

```js
import { Project } from "gretel-files";

const project = Project.open("market-study");
await project.checkpoint("Clean the data", { author: "cleaning-agent", meta: { source: "Q3 report" } });
console.log(await project.history());
```

The methods return the same fields that `gret --json` prints.

## Roadmap

1. **Command line tool** (in progress). The `gret` command, as described in this README, with `--json` output for agents and scripts.
2. **Simple install.** Publish to npm (`npm install -g gretel-files`), then one download or installer that works without Node.js.
3. **Gretel Desktop.** An app for people who don't use a terminal, in the style of GitHub Desktop:
   - A list of your Gretel projects.
   - For each project, the folder with new and edited files marked, next to the version history with notes and authors.
   - Buttons to checkpoint (with a note), restore, pack and export.
   - Double-click a file to open it in its usual app. Double-click a `.gret` file in Finder or File Explorer to open it in Gretel Desktop.

   Gretel Desktop will be an Electron app in its own repository. It will use the same code as the `gret` command, so all the versioning logic stays in one place.

4. **A `.gretignore` file.** A list of files and folders that Gretel leaves out, for example a large `node_modules/` folder.

5. **Remove a file from the whole history.** A command such as `gret purge PATH` that deletes a large or sensitive file from every version, so the `.gret` file gets smaller. Git can do this, but only by rewriting history: every version after the file was added gets a new identity, and older copies of the `.gret` file no longer match. Gretel would show a clear warning first.

6. **Compare two `.gret` files.** For example, when two colleagues each work on their own copy of the same project. A command such as `gret compare THEIRS.gret` would show the last version that both copies share, then the versions and file changes that each copy added after it.

7. **Merge two `.gret` files.** For the same case: bring a colleague's versions into your project. Where both people changed different files, Gretel would combine the changes into a new version. Where both changed the same file, Gretel would keep both copies side by side (for example `data.csv` and `data (alex).csv`) and let you choose, because most project files (spreadsheets, decks, images) cannot be merged line by line. History stays one line: the merge adds a new version, as restore does.

## Contributing

Gretel Files aims to stay small. Before you add a feature or a dependency, please open an issue to discuss it.

To work on the code you need [Node.js](https://nodejs.org) 20 or later:

```sh
git clone https://github.com/david-sykes/gretel-files.git
cd gretel-files
npm install
npm test
npm link   # optional: makes `gret` run your working copy
```

The code is TypeScript, in `src/`: `project.ts` does the versioning and `cli.ts` is the `gret` command. The tests in `test/` use real Git in temporary folders. [FORMAT.md](FORMAT.md) states the rules for project folders and `.gret` files.

To make a release (for maintainers), set the new version, commit and push, then push a tag with the same version:

```sh
npm version 0.1.2 --no-git-tag-version   # then commit and push
git tag v0.1.2
git push origin v0.1.2
```

The `release` workflow then runs the tests, checks that the tag matches `package.json`, and creates the GitHub release with 2 files: `gretel-files-0.1.2.tgz` and `gretel-files.tgz`, which the install commands download. Edit the release notes on GitHub afterwards.

To report a security problem, see [SECURITY.md](SECURITY.md).

## License

Gretel Files is released under the [MIT License](LICENSE).
