// Versioning logic. Every Git call goes through git(). FORMAT.md states the rules this code follows.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const GRET = ".gret";
const FALLBACK_EMAIL = "gretel@localhost";
const GIT_MISSING = "Git is missing. Reinstall Gretel, or install Git from https://git-scm.com/downloads";
const DEVNULL = process.platform === "win32" ? "nul" : "/dev/null";
// Everything in the folder is tracked except these. Pathspecs, not ignore files,
// because `git add -f` skips ignore files (so a project's .gitignore is just content).
const STAGE_PATHS = [".", ":(exclude,glob)**/.gret/**", ":(exclude,glob)**/.git/**",
  ":(exclude,glob)**/.DS_Store", ":(exclude,glob)**/Thumbs.db"];
// Turn off every Git setting that can change a file's bytes, whatever .gitattributes says.
const ATTRIBUTES = "* -text -eol -filter -ident -working-tree-encoding\n";
// Sent with every Git command (as -c), so they win over anything in .gret/config.
const SETTINGS: Record<string, string> = {
  "core.autocrlf": "false",
  "core.safecrlf": "false",
  "core.hooksPath": DEVNULL,
  "core.quotePath": "false",
  "core.fsmonitor": "false", // never start a file-watching program
  "commit.gpgSign": "false",
  "gc.auto": "0", // Gretel packs the history itself, after every checkpoint
  "trailer.ifExists": "add", // keep repeated metadata lines
  "fetch.fsckObjects": "true", // check every object when unpacking
  "maintenance.auto": "false",
  "user.name": "Gretel",
  "user.email": FALLBACK_EMAIL,
};
const META_KEY = /^[A-Za-z0-9-]+$/;
const DIFF_OPTS = ["--no-ext-diff", "--no-textconv", "--no-renames"]; // never run outside tools
const KINDS: Record<string, Kind> = { A: "added", M: "edited", T: "edited", D: "deleted" }; // Git status letters

export type Kind = "added" | "edited" | "deleted";
export type Files = Record<Kind, string[]>;
export type Meta = Record<string, string[]>;
export interface Version {
  version: number; commit: string; author: string; email: string; date: string; note: string; meta: Meta;
}

/** A Gretel error. code is the exit code: 1 operational, 3 precondition, 4 invalid project or file. */
export class GretError extends Error {
  constructor(public code: number, message: string) {
    super(message);
    this.name = "GretError";
  }
}

let dugiteGit: string | null | undefined;

/** The Git program and environment: dugite's own Git, else the computer's. Never the user's Git setup. */
function gitProgram(extra: Record<string, string> = {}) {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    const key = k.toUpperCase();
    if (v !== undefined && !key.startsWith("GIT_") && key !== "LOCAL_GIT_DIRECTORY") clean[k] = v;
  }
  let file = "git";
  let env: Record<string, string | undefined> = clean;
  try {
    // dugite may be missing, or installed without its Git (npm install --ignore-scripts). Then Gretel uses the computer's Git.
    const { setupEnvironment } = require("dugite") as typeof import("dugite");
    const setup = setupEnvironment({}, clean);
    if (dugiteGit === undefined) dugiteGit = fs.existsSync(setup.gitLocation) ? setup.gitLocation : null;
    if (dugiteGit) ({ env } = setup), (file = dugiteGit);
  } catch {
    dugiteGit = null;
  }
  return { file, env: { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: DEVNULL, GIT_TERMINAL_PROMPT: "0", ...extra } };
}

/** Run Git on the project at root, isolated from the user's Git setup. Resolves to stdout as text. */
export function git(root: string, args: string[], opts: { env?: Record<string, string>; ok?: number[] } = {}): Promise<string> {
  const { file, env } = gitProgram(opts.env);
  const settings = Object.entries(SETTINGS).flatMap(([key, value]) => ["-c", `${key}=${value}`]);
  const cmd = [`--git-dir=${path.join(root, GRET)}`, `--work-tree=${root}`, ...settings, ...args];
  return new Promise((resolve, reject) => {
    const child = spawn(file, cmd, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", (e: NodeJS.ErrnoException) =>
      reject(e.code === "ENOENT" ? new GretError(1, GIT_MISSING) : e));
    child.on("close", (code) => {
      if ((opts.ok ?? [0]).includes(code ?? -1)) resolve(Buffer.concat(out).toString("utf8"));
      else reject(new GretError(1, Buffer.concat(err).toString("utf8").trim() || `git ${args[0]} failed`));
    });
  });
}

/** Delete a folder, ignoring errors. (Node clears Git's read-only flags on Windows for us.) */
function removeTree(p: string) {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
  } catch {}
}

/** An absolute path with symbolic links resolved, even if the end of it does not exist yet. */
function real(p: string): string {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync.native(abs);
  } catch {
    const parent = path.dirname(abs);
    return parent === abs ? abs : path.join(real(parent), path.basename(abs));
  }
}

function ancestors(p: string): string[] {
  const all = [p];
  while (path.dirname(all[all.length - 1]) !== all[all.length - 1]) all.push(path.dirname(all[all.length - 1]));
  return all;
}

function isEmptyOrMissing(p: string) {
  return !fs.existsSync(p) || fs.readdirSync(p).length === 0;
}

function folderSize(p: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
    const full = path.join(p, entry.name);
    total += entry.isDirectory() ? folderSize(full) : entry.isFile() ? fs.statSync(full).size : 0;
  }
  return total;
}

/** $GRET_AUTHOR, else the computer login name, else 'Gretel'. */
export function defaultAuthor(): string {
  try {
    return process.env.GRET_AUTHOR || os.userInfo().username || "Gretel";
  } catch {
    return "Gretel";
  }
}

/** 'Name' or 'Name <email>' (default: defaultAuthor()) -> Git author environment variables. */
function parseAuthor(author?: string): Record<string, string> {
  author = author || defaultAuthor();
  const m = /^\s*(.*?)\s*<(.+)>\s*$/.exec(author);
  const [name, email] = m ? [m[1], m[2]] : [author.trim(), FALLBACK_EMAIL];
  if (!name) throw new GretError(1, `Bad author: '${author}'`);
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email };
}

/** Metadata as (key, value) pairs, or an error if a key or value is not allowed. */
function checkMeta(meta: Record<string, string | string[]> = {}): [string, string][] {
  const pairs: [string, string][] = [];
  for (const [key, values] of Object.entries(meta)) for (const value of [values].flat()) pairs.push([key, String(value)]);
  for (const [key, value] of pairs) {
    if (!META_KEY.test(key)) throw new GretError(1, `Metadata key '${key}' may use only letters, digits and hyphens`);
    if (key.toLowerCase().startsWith("gret-")) throw new GretError(1, `Metadata keys starting with 'gret-' are reserved: '${key}'`);
    if (/[\r\n]/.test(value)) throw new GretError(1, `Metadata value for '${key}' must be one line`);
  }
  return pairs;
}

/** A folder whose history Gretel keeps in .gret/. */
export class Project {
  readonly root: string;

  constructor(root: string) {
    this.root = real(root);
  }

  git(args: string[], opts?: { env?: Record<string, string>; ok?: number[] }) {
    return git(this.root, args, opts);
  }

  // Opening and creating

  /** Find the project that contains p. */
  static open(p = "."): Project {
    const start = real(p);
    for (const folder of ancestors(start)) {
      if (fs.statSync(path.join(folder, GRET), { throwIfNoEntry: false })?.isDirectory()) return new Project(folder);
    }
    throw new GretError(4, `Not in a Gretel project: ${start} (run 'gret init' first)`);
  }

  /** Start tracking a folder and record version 1. */
  static async init(p = ".", author?: string) {
    const root = real(p);
    for (const folder of ancestors(root)) {
      if (fs.existsSync(path.join(folder, GRET))) throw new GretError(3, `Already inside a Gretel project: ${folder}`);
    }
    fs.mkdirSync(root, { recursive: true });
    const project = new Project(root);
    try {
      await project.createRepo();
      return await project.checkpoint("Initial files", { author, allowEmpty: true });
    } catch (e) {
      removeTree(path.join(project.root, GRET)); // leave the folder as it was
      throw e;
    }
  }

  private async createRepo() {
    await this.git(["init", "-q", "-b", "main", "--template="]);
    await this.git(["config", "--unset", "core.worktree"], { ok: [0, 5] }); // 5: not set
    const info = path.join(this.root, GRET, "info");
    fs.mkdirSync(info, { recursive: true });
    fs.writeFileSync(path.join(info, "attributes"), ATTRIBUTES);
  }

  // Working with versions

  /** Make Gretel's private index match the folder. Refuse symlinks and nested repositories. */
  private async stage() {
    await this.git(["add", "-A", "-f", "--", ...STAGE_PATHS]);
    for (const line of (await this.git(["ls-files", "-s", "-z"])).split("\0")) {
      const mode = line.split(" ", 1)[0];
      if (mode === "120000" || mode === "160000") {
        const file = line.slice(line.indexOf("\t") + 1);
        const kind = mode === "120000" ? "a symbolic link" : "a separate Git repository";
        await this.git(["reset", "-q"], { ok: [0, 1, 128] }); // 128: no version yet
        throw new GretError(1, `${file} is ${kind}. Gretel can't version it; move it out of the folder.`);
      }
    }
  }

  /** The number of the latest version. */
  async version(): Promise<number> {
    return parseInt(await this.git(["rev-list", "--count", "HEAD"]), 10);
  }

  /** List files added, edited or deleted since the last checkpoint. */
  async status() {
    await this.stage();
    const files = await this.changes("--cached", "HEAD");
    return { version: await this.version(), changed: Object.values(files).some((f) => f.length > 0), files };
  }

  /** Files added, edited and deleted between two points (git diff arguments). */
  private async changes(...target: string[]): Promise<Files> {
    const out = (await this.git(["diff", ...DIFF_OPTS, "--name-status", "-z", ...target])).split("\0");
    const files: Files = { added: [], edited: [], deleted: [] };
    for (let i = 0; i + 1 < out.length; i += 2) files[KINDS[out[i][0]]].push(out[i + 1]);
    return files;
  }

  /** Record the folder as a new version with a note. */
  async checkpoint(note: string, opts: { author?: string; meta?: Record<string, string | string[]>; allowEmpty?: boolean } = {}) {
    if (!note || !note.trim()) throw new GretError(1, "A checkpoint needs a note (-m)");
    const pairs = checkMeta(opts.meta);
    const env = parseAuthor(opts.author);
    let files: Files;
    if ((await this.git(["rev-parse", "-q", "--verify", "HEAD"], { ok: [0, 1] })).trim()) {
      const status = await this.status();
      if (!status.changed && !opts.allowEmpty) return { changed: false as const, version: status.version, files: status.files };
      files = status.files;
    } else { // the first version
      await this.stage();
      files = { added: (await this.git(["ls-files", "-z"])).split("\0").slice(0, -1), edited: [], deleted: [] };
    }
    return this.commit(note, pairs, env, files);
  }

  private async commit(note: string, pairs: [string, string][], env: Record<string, string>, files: Files) {
    const args = ["commit", "-q", "--no-verify", "--allow-empty", "-m", note];
    for (const [key, value] of pairs) args.push("--trailer", `${key}: ${value}`);
    await this.git(args, { env });
    // Pack the history: Git stores each version's changes as differences, and drops the
    // unused copies that status and diff leave behind. Keeps .gret/ near the size of a .gret file.
    await this.git(["gc", "--quiet", "--prune=now"]);
    return { changed: true as const, ...(await this.history(1))[0], files };
  }

  /** A version number (1, 2, ...) or full hash -> full hash. */
  async commitFor(version: string | number): Promise<string> {
    const commits = (await this.git(["rev-list", "--reverse", "HEAD"])).split(/\s+/).filter(Boolean);
    const v = String(version).trim();
    if (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= commits.length) return commits[Number(v) - 1];
    if (commits.includes(v)) return v;
    throw new GretError(1, `No version '${v}'. Versions run from 1 to ${commits.length}.`);
  }

  /** What changed. No versions: last checkpoint to now. One: that version to now. Two: a to b. */
  async diff(a?: string | number, b?: string | number) {
    let target: string[];
    if (b !== undefined) {
      target = [await this.commitFor(a ?? "HEAD"), await this.commitFor(b)];
    } else {
      await this.stage(); // so new files show up in the diff
      target = ["--cached", a !== undefined ? await this.commitFor(a) : "HEAD"];
    }
    return { files: await this.changes(...target), patch: await this.git(["diff", ...DIFF_OPTS, ...target]) };
  }

  /** Bring back an older version's files as a new version. Nothing is deleted from the history. */
  async restore(version: string | number, author?: string) {
    const status = await this.status();
    if (status.changed) throw new GretError(3, "Some changes are not checkpointed yet. Run 'gret checkpoint' first.");
    const target = await this.commitFor(version);
    const number = (await this.git(["rev-list", "--reverse", "HEAD"])).split(/\s+/).indexOf(target) + 1;
    if ((await this.git(["rev-parse", `${target}^{tree}`])) === (await this.git(["rev-parse", "HEAD^{tree}"]))) {
      return { changed: false as const, version: status.version, restored: number };
    }
    const files = await this.changes("HEAD", target);
    await this.git(["read-tree", "-m", "-u", "HEAD", target]); // refuses to overwrite files Gretel doesn't track
    const result = await this.commit(`Restore version ${number}`, [["gret-restored-from", target]], parseAuthor(author), files);
    return { ...result, restored: number };
  }

  /** Versions, newest first. */
  async history(limit?: number): Promise<Version[]> {
    const fmt = "%H%x00%an%x00%ae%x00%aI%x00%B%x00%(trailers:only,unfold)%x1e";
    const records = (await this.git(["log", "--reverse", `--format=${fmt}`, "HEAD"])).split("\x1e").filter((r) => r.trim());
    const versions = records.map((record, i): Version => {
      const [commit, author, email, date, message, trailers] = record.replace(/^\n+/, "").split("\0");
      const meta: Meta = {};
      for (const line of trailers.split("\n").filter(Boolean)) {
        const at = line.indexOf(": ");
        const [key, value] = at < 0 ? [line, ""] : [line.slice(0, at), line.slice(at + 2)];
        (meta[key] ??= []).push(value);
      }
      let note = message.trimEnd();
      const block = trailers.trim();
      if (block && note.endsWith(block)) note = note.slice(0, -block.length).trimEnd();
      return { version: i + 1, commit, author, email, date, note, meta };
    });
    versions.reverse();
    return limit ? versions.slice(0, limit) : versions;
  }

  // Sharing

  private async requireClean() {
    const status = await this.status();
    if (status.changed) throw new GretError(3, "Some changes are not checkpointed yet. Run 'gret checkpoint' first.");
    return status.version;
  }

  private outside(p: string, what: string) {
    const resolved = real(p);
    if (resolved === this.root || resolved.startsWith(this.root + path.sep)) {
      throw new GretError(1, `The ${what} must be outside the project folder: ${resolved}`);
    }
    return resolved;
  }

  /** Write the project and its full version history to one .gret file. */
  async pack(output?: string, force = false) {
    const version = await this.requireClean();
    const file = this.outside(output ?? path.join(path.dirname(this.root), `${path.basename(this.root)}.gret`), "packed file");
    if (fs.existsSync(file) && !force) throw new GretError(3, `${file} already exists. Use --force to replace it.`);
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
    try {
      await this.git(["bundle", "create", tmp, "HEAD", "main"]);
      await this.git(["bundle", "verify", tmp]);
      fs.renameSync(tmp, file); // the old file stays until the new one is complete
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return { file, size: fs.statSync(file).size, version };
  }

  /** Turn a .gret file back into a project folder. */
  static async unpack(file: string, dest?: string) {
    file = real(file);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new GretError(4, `No such file: ${file}`);
    const target = real(dest ?? path.join(process.cwd(), path.basename(file).replace(/\.gret$/, "")));
    if (!isEmptyOrMissing(target)) throw new GretError(3, `${target} already exists and is not empty`);
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.unpacking`);
    fs.mkdirSync(tmp, { recursive: true });
    try {
      const project = new Project(tmp);
      await project.createRepo();
      const listed = await project.git(["bundle", "list-heads", file], { ok: [0, 128] });
      const heads = listed.split(/\s+/).filter(Boolean).filter((_, i) => i % 2 === 1);
      if (!heads.includes("refs/heads/main") || heads.some((h) => h !== "HEAD" && h !== "refs/heads/main")) {
        throw new GretError(4, `${path.basename(file)} is not a Gretel file (it must hold one line of versions)`);
      }
      await project.git(["fetch", "-q", "--update-head-ok", file, "refs/heads/main:refs/heads/main"]);
      await project.checkHistory();
      await project.git(["read-tree", "-u", "--reset", "HEAD"]);
      if (fs.existsSync(target)) fs.rmdirSync(target);
      fs.renameSync(tmp, target);
    } catch (e) {
      removeTree(tmp);
      if (e instanceof GretError && e.code === 1 && e.message !== GIT_MISSING) throw new GretError(4, `Can't unpack ${path.basename(file)}: ${e.message}`);
      throw e;
    }
    const project = new Project(target);
    return { root: project.root, version: await project.version(), commit: (await project.git(["rev-parse", "HEAD"])).trim() };
  }

  /** Copy one version's files (default: the latest) to dest, with no history. */
  async export(dest: string, version?: string | number) {
    const commit = version !== undefined ? await this.commitFor(version) : (await this.git(["rev-parse", "HEAD"])).trim();
    const target = this.outside(dest, "export folder");
    if (!isEmptyOrMissing(target)) throw new GretError(3, `${target} already exists and is not empty`);
    fs.mkdirSync(target, { recursive: true });
    const index = path.join(this.root, GRET, "export-index");
    const env = { GIT_INDEX_FILE: index }; // a separate index, so the project's own is untouched
    try {
      await this.git(["read-tree", commit], { env });
      await this.git(["checkout-index", "-a", "-f", `--prefix=${target.split(path.sep).join("/")}/`], { env });
    } finally {
      fs.rmSync(index, { force: true });
    }
    const files = (await this.git(["ls-tree", "-r", "--name-only", "-z", commit])).split("\0").length - 1;
    return { dest: target, version: parseInt(await this.git(["rev-list", "--count", commit]), 10), files };
  }

  /** Check that the history is complete, undamaged and follows Gretel's rules. */
  async verify() {
    try {
      await this.git(["fsck", "--full", "--no-progress", "--no-dangling"]);
    } catch (e) {
      throw e instanceof GretError && e.message !== GIT_MISSING ? new GretError(4, `The history is damaged: ${e.message}`) : e;
    }
    await this.checkHistory();
    const size = folderSize(path.join(this.root, GRET));
    return { version: await this.version(), size, changed: (await this.status()).changed };
  }

  /** Refuse anything a Gretel project must not contain. */
  private async checkHistory() {
    const bad = (reason: string) => new GretError(4, `Not a valid Gretel history: ${reason}`);
    const refs = (await this.git(["for-each-ref", "--format=%(refname)"])).split(/\s+/).filter(Boolean);
    if (refs.length !== 1 || refs[0] !== "refs/heads/main") {
      throw bad(`expected only the main line of versions, found ${refs.join(", ") || "none"}`);
    }
    if ((await this.git(["symbolic-ref", "-q", "HEAD"], { ok: [0, 1] })).trim() !== "refs/heads/main") throw bad("HEAD does not point to main");
    if ((await this.git(["rev-list", "--min-parents=2", "HEAD"])).trim()) throw bad("it contains merges");
    if ((await this.git(["rev-list", "--max-parents=0", "HEAD"])).split(/\s+/).filter(Boolean).length !== 1) {
      throw bad("it has more than one first version");
    }
    const out = (await this.git(["log", "--raw", "--root", "--no-renames", "-z", "--format=", "HEAD"])).split("\0");
    for (let i = 0; i + 1 < out.length; i += 2) {
      const change = out[i].replace(/^\n+/, "");
      const file = out[i + 1];
      const mode = change.startsWith(":") ? change.split(" ")[1] : "";
      const parts = file.toLowerCase().split("/");
      if (mode === "120000" || mode === "160000" || parts.includes(".gret") || parts.includes(".git")) {
        throw bad(`it contains a path Gretel does not allow: ${file}`);
      }
    }
  }
}
