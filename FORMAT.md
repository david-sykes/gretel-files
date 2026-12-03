# Gretel format

This file states what a Gretel project folder and a `.gret` file contain. Any program that follows these rules can read and write Gretel projects, whatever language it uses.

Format version: 1.

## 1. Project folder

A project is a folder with a `.gret/` folder at its top level.

- `.gret/` is a Git directory (SHA-1 object format), with the project folder as its working tree.
- Gretel passes these settings to Git with every command (`git -c KEY=VALUE`), so they win over anything in `.gret/config`. It does not store them in `.gret/config`, which holds only what `git init` writes:

  | Setting | Value | Why |
  |---|---|---|
  | `core.autocrlf`, `core.safecrlf` | `false` | Never change line endings |
  | `core.hooksPath` | the null device | Run no hooks |
  | `core.quotePath` | `false` | Show non-ASCII file names as they are |
  | `core.fsmonitor` | `false` | Never start a file-watching program |
  | `commit.gpgSign` | `false` | Never ask for a signing key |
  | `gc.auto`, `maintenance.auto` | `0`, `false` | Gretel packs the history itself, after every checkpoint |
  | `trailer.ifExists` | `add` | Keep repeated metadata keys |
  | `fetch.fsckObjects` | `true` | Check every object when unpacking |
  | `user.name`, `user.email` | `Gretel`, `gretel@localhost` | The committer of every version |

- `.gret/info/attributes` holds one line: `* -text -eol -filter -ident -working-tree-encoding`. This stops Git from changing any file's bytes, whatever a `.gitattributes` file in the project says.
- Gretel ignores the user's own Git setup: it removes every `GIT_*` environment variable (and `LOCAL_GIT_DIRECTORY`), and it reads no system or global Git config.

## 2. What a version holds

A version holds every file in the project folder, byte for byte, except:

- anything inside a folder named `.gret` or `.git`, at any depth
- files named `.DS_Store` or `Thumbs.db`, at any depth

Other rules:

- `.gitignore` files are ordinary files. Their rules do not apply.
- Symbolic links (Git mode `120000`) and nested Git repositories (mode `160000`) are not allowed.
- Git records empty folders as nothing, and records the executable flag (`100755` or `100644`).

## 3. History

- There is one branch, `refs/heads/main`, and no other refs. `HEAD` is a symbolic ref to `refs/heads/main`.
- The history is one line: there is exactly one root commit, and no commit has more than one parent.
- No version contains a path with a part named `.gret` or `.git` (compared without case), or a mode `120000` or `160000`.
- **Version numbers** are positions in this line: the root commit is version 1, its child is version 2, and so on. The numbers are not stored. A program works them out from the history.
- **Version 1** has the note `Initial files`. It may hold no files.

## 4. A version's note, author and metadata

Each version is one Git commit:

- **Note:** the commit message. The first line says what changed. Further lines say why.
- **Author:** the Git author name and email. When no email is given, the email is `gretel@localhost`.
- **Date:** the Git author date.
- **Metadata:** Git trailers at the end of the commit message, one `Key: value` per line.
  - Keys use only `A–Z`, `a–z`, `0–9` and `-`.
  - A key may repeat. The order is kept.
  - A value is one line.
  - Keys that start with `gret-` (compared without case) are reserved for Gretel.

Reserved keys:

| Key | Meaning |
|---|---|
| `gret-restored-from` | The full commit hash of the version that this version restores. The note of a restore is `Restore version N`. |

## 5. The `.gret` file

A `.gret` file is a Git bundle (the format that `git bundle create` writes, version 2) with:

- exactly 2 refs: `HEAD` and `refs/heads/main`, both naming the latest version
- no prerequisites: the bundle holds the full history

Plain Git can open it: `git clone -b main project.gret project`.

A program that unpacks a `.gret` file must:

1. Refuse the file if it has any ref other than `HEAD` and `refs/heads/main`.
2. Check every object (as `fetch.fsckObjects` does).
3. Check the history rules in section 3.
4. Build the project in a temporary folder, and move it into place only after every check passes.

## 6. Command line contract

Programs such as Gretel Desktop call `gret` with `--json`.

- On success, `gret` prints one JSON object with `"ok": true` and the command's results.
- On failure, it prints `{"ok": false, "error": "...", "code": N}`.
- Exit codes: `0` success, `1` operational error, `2` bad arguments, `3` precondition failed (changes not checkpointed yet, or the target already exists), `4` invalid project or `.gret` file.
- `gret` never asks a question and never waits for input.
