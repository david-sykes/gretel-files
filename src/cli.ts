#!/usr/bin/env node
// The gret command. Parses arguments, calls Project, prints the result.
// Output is for people: colour, symbols and a timeline. Programs should use --json.
import { parseArgs, type ParseArgsConfig } from "node:util";
import { GretError, Project, type Files, type Version } from "./project.js";

// Colours (256-colour codes, close to Claude Code's palette). Off when output is not a terminal or NO_COLOR is set.
const STYLES = { bold: "1", dim: "2", accent: "38;5;173", green: "38;5;114", red: "38;5;167", yellow: "38;5;179", blue: "38;5;110" };
type Style = keyof typeof STYLES;
let COLOR = false;
const CHANGE: Record<keyof Files, [string, Style]> = { added: ["+", "green"], edited: ["~", "yellow"], deleted: ["-", "red"] };

function paint(text: string, ...styles: Style[]) {
  if (!COLOR || !styles.length) return text;
  return `\x1b[${styles.map((s) => STYLES[s]).join(";")}m${text}\x1b[0m`;
}

const ok = (text: string) => `${paint("✓", "green")} ${text}`;
const plural = (n: number, word: string) => (n === 1 ? `${n} ${word}` : `${n} ${word}s`);
const count = (files: Files) => Object.values(files).reduce((n, f) => n + f.length, 0);
const firstLine = (note: string) => (note ? note.split("\n")[0] : "");

export function size(n: number) {
  for (const unit of ["bytes", "KB", "MB", "GB"]) {
    if (n < 1024 || unit === "GB") return unit === "bytes" ? `${n.toFixed(0)} ${unit}` : `${n.toFixed(1)} ${unit}`;
    n /= 1024;
  }
  return "";
}

/** '2026-12-02T17:49:00+00:00' -> 'just now', '5 min ago', '3 hours ago', 'yesterday' or '2 Dec 2026'. */
export function when(iso: string) {
  const seconds = (Date.now() - Date.parse(iso)) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${plural(Math.floor(seconds / 3600), "hour")} ago`;
  if (seconds < 2 * 86400) return "yesterday";
  // The date as the author saw it: the date part of the ISO text, not converted to this computer's time zone.
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const name = new Date(Date.UTC(year, month - 1, day)).toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  return `${day} ${name} ${year}`;
}

/** One line per changed file: + added, ~ edited, - deleted. */
function fileLines(files: Files, indent = "  ") {
  const lines: string[] = [];
  for (const kind of ["added", "edited", "deleted"] as const) {
    const [symbol, colour] = CHANGE[kind];
    for (const p of files[kind]) lines.push(`${indent}${paint(symbol, colour)} ${p}  ${paint(kind, "dim")}`);
  }
  return lines;
}

// One function per command: takes the result, returns the text to print.

function showInit(r: { files: Files; author?: string }, root: string) {
  return [ok(`Started tracking ${paint(root, "bold")}`),
    `  ${paint("●", "accent")} version 1 · Initial files · ${plural(count(r.files), "file")} · ${r.author}`].join("\n");
}

function showStatus(r: { version: number; changed: boolean; files: Files }) {
  if (!r.changed) return ok(`No changes since the last checkpoint ${paint(`(version ${r.version})`, "dim")}`);
  return [`${paint("○", "accent")} ${plural(count(r.files), "change")} since version ${r.version}, ${paint("not checkpointed yet", "accent")}`, "",
    ...fileLines(r.files), "", paint('Record them with: gret checkpoint -m "what changed and why"', "dim")].join("\n");
}

function showCheckpoint(r: { changed: boolean; version: number; files: Files; note?: string; author?: string }) {
  if (!r.changed) return `${paint("○", "dim")} Nothing changed since version ${r.version}. No checkpoint recorded.`;
  const detail = paint(`${plural(count(r.files), "file")} changed · ${r.author}`, "dim");
  return [ok(`Recorded version ${paint(String(r.version), "bold")} · ${firstLine(r.note ?? "")}  ${detail}`), ...fileLines(r.files)].join("\n");
}

/** A timeline, newest first, like `git log --graph` for one line of versions. */
function showHistory(versions: Version[], everything: Version[]) {
  if (!versions.length) return "No versions.";
  const commits = new Map(everything.map((v) => [v.commit, v.version]));
  const width = Math.min(Math.max(...versions.map((v) => firstLine(v.note).length)), 50);
  const num = String(versions[0].version).length;
  const indent = " ".repeat(num + 4); // lines up with the Note column
  const lines = [paint(`   ${"#".padStart(num)}  ${"Note".padEnd(width)}  Author · When`, "dim"), ""];
  versions.forEach((v, i) => {
    let note = firstLine(v.note);
    if (note.length > width) note = note.slice(0, width - 1) + "…";
    const dot = paint("●", i === 0 ? "accent" : "blue");
    lines.push(`${dot}  ${paint(String(v.version).padStart(num), "bold")}  ${note.padEnd(width)}  ${v.author} ${paint("· " + when(v.date), "dim")}`);
    const extra = v.note.split("\n").slice(1).filter((l) => l.trim());
    for (const [key, values] of Object.entries(v.meta)) {
      for (const value of values) {
        extra.push(key === "gret-restored-from"
          ? paint(`↺ restored from version ${commits.get(value) ?? value.slice(0, 10)}`, "accent")
          : `${key}: ${value}`);
      }
    }
    const last = i === versions.length - 1;
    const bar = last ? " " : paint("│", "dim");
    for (const line of extra) lines.push(`${bar}${indent}${paint(line, "dim")}`);
    if (!last) lines.push(bar);
  });
  return lines.join("\n");
}

function showDiff(r: { files: Files; patch: string }) {
  if (!r.patch.trim()) return ok("No differences.");
  const lines = [...fileLines(r.files), ""];
  for (const line of r.patch.replace(/\n+$/, "").split("\n")) {
    if (line.startsWith("diff --git")) lines.push(paint(line, "bold"));
    else if (/^(index |--- |\+\+\+ )/.test(line)) lines.push(paint(line, "dim"));
    else if (line.startsWith("@@")) lines.push(paint(line, "blue"));
    else if (line.startsWith("+")) lines.push(paint(line, "green"));
    else if (line.startsWith("-")) lines.push(paint(line, "red"));
    else lines.push(line);
  }
  return lines.join("\n");
}

function showRestore(r: { changed: boolean; restored: number; version: number; files?: Files }) {
  if (!r.changed) return ok(`The files already match version ${r.restored}. No new version recorded.`);
  return [`${paint("↺", "accent")} Restored version ${r.restored} as version ${paint(String(r.version), "bold")}`,
    paint("  Every older version is still in the history.", "dim"), ...fileLines(r.files!)].join("\n");
}

function showVerify(r: { version: number; size: number; changed: boolean }) {
  const lines = [ok(`History complete · ${plural(r.version, "version")} · .gret/ uses ${size(r.size)}`)];
  if (r.changed) lines.push(`${paint("○", "accent")} Some changes are not checkpointed yet ${paint("(see gret status)", "dim")}`);
  return lines.join("\n");
}

// Commands and their options

type Options = NonNullable<ParseArgsConfig["options"]>;
const AUTHOR_HELP = "'Name' or 'Name <email>' (default: $GRET_AUTHOR, then your login name)";
const author: Options = { author: { type: "string" } };
const COMMANDS: Record<string, { args: string; help: string; options?: Options; min?: number; max: number; notes?: string[] }> = {
  init: { args: "[PATH] [--author NAME]", help: "start tracking a folder and record version 1", options: author, max: 1, notes: [`--author  ${AUTHOR_HELP}`] },
  status: { args: "", help: "list changes since the last checkpoint", max: 0 },
  checkpoint: {
    args: "-m NOTE [--author NAME] [--meta KEY=VALUE ...]", help: "record a new version with a note", max: 0,
    options: { message: { type: "string", short: "m" }, ...author, meta: { type: "string", multiple: true } },
    notes: ["-m, --message  the note; extra lines hold longer reasoning", `--author  ${AUTHOR_HELP}`, "--meta  extra detail; repeat for more"],
  },
  history: { args: "[--limit N]", help: "list versions, newest first", options: { limit: { type: "string" } }, max: 0 },
  diff: { args: "[FROM [TO]]", help: "show what changed (default: since the last checkpoint)", max: 2,
    notes: ["FROM  version number (default: the latest)", "TO    version number (default: the files now)"] },
  restore: { args: "VERSION [--author NAME]", help: "bring back an older version, as a new version", options: author, min: 1, max: 1 },
  pack: { args: "[OUTPUT] [--force]", help: "write the project and its history to one .gret file", options: { force: { type: "boolean" } }, max: 1,
    notes: ["OUTPUT   default: <folder>.gret next to the project", "--force  replace the file if it exists"] },
  unpack: { args: "FILE [DEST]", help: "turn a .gret file back into a project folder", min: 1, max: 2,
    notes: ["DEST  default: a folder named after the file, here"] },
  export: { args: "DEST [--version N]", help: "copy the latest files only, with no history", options: { version: { type: "string" } }, min: 1, max: 1,
    notes: ["--version  export this version instead of the latest"] },
  verify: { args: "", help: "check that the history is complete and not damaged", max: 0 },
};
const COMMON = "[--json] [--root FOLDER]";

function usage() {
  const lines = ["usage: gret COMMAND [options]", "", "Portable version history for any folder.", "", "commands:"];
  for (const [name, c] of Object.entries(COMMANDS)) lines.push(`  ${name.padEnd(11)} ${c.help}`);
  lines.push("", "Every command takes --json (print machine-readable JSON) and --root FOLDER (default: search up from here).",
    "Run 'gret COMMAND --help' for a command's options.");
  return lines.join("\n");
}

function commandUsage(name: string) {
  const c = COMMANDS[name];
  return [`usage: gret ${name} ${c.args} ${COMMON}`.replace(/ +/g, " "), "", c.help, ...(c.notes ?? []).map((n) => `  ${n}`)].join("\n");
}

export async function run(name: string, opts: Record<string, any>, args: string[]): Promise<[object, string]> {
  if (name === "init") {
    const r = await Project.init(args[0] ?? ".", opts.author);
    return [r, showInit(r, Project.open(args[0] ?? ".").root)];
  }
  if (name === "unpack") {
    const r = await Project.unpack(args[0], args[1]);
    return [r, ok(`Unpacked ${args[0]} → ${paint(r.root, "bold")} ${paint(`(version ${r.version})`, "dim")}`)];
  }
  const project = Project.open(opts.root ?? ".");
  switch (name) {
    case "status": {
      const r = await project.status();
      return [r, showStatus(r)];
    }
    case "checkpoint": {
      const meta: Record<string, string[]> = {};
      for (const item of opts.meta ?? []) {
        const at = item.indexOf("=");
        if (at < 0) throw new GretError(2, `--meta needs KEY=VALUE, got '${item}'`);
        (meta[item.slice(0, at).trim()] ??= []).push(item.slice(at + 1).trim());
      }
      const r = await project.checkpoint(opts.message, { author: opts.author, meta });
      return [r, showCheckpoint(r)];
    }
    case "history": {
      const limit = opts.limit === undefined ? undefined : Number(opts.limit);
      if (limit !== undefined && !Number.isInteger(limit)) throw new GretError(2, `--limit needs a whole number, got '${opts.limit}'`);
      const everything = await project.history();
      const versions = limit ? everything.slice(0, limit) : everything;
      return [{ versions }, showHistory(versions, everything)];
    }
    case "diff": {
      const r = await project.diff(args[0], args[1]);
      return [r, showDiff(r)];
    }
    case "restore": {
      const r = await project.restore(args[0], opts.author);
      return [r, showRestore(r)];
    }
    case "pack": {
      const r = await project.pack(args[0], Boolean(opts.force));
      return [r, ok(`Packed version ${r.version} → ${paint(r.file, "bold")} ${paint(`(${size(r.size)})`, "dim")}`)];
    }
    case "export": {
      const r = await project.export(args[0], opts.version);
      return [r, ok(`Exported version ${r.version} → ${paint(r.dest, "bold")} ${paint(`(${plural(r.files, "file")}, no history)`, "dim")}`)];
    }
    case "verify": {
      const r = await project.verify();
      return [r, showVerify(r)];
    }
  }
  throw new GretError(2, `Unknown command: ${name}`);
}

/** Run gret with these arguments. Returns the exit code. */
export async function main(argv: string[]): Promise<number> {
  COLOR = (Boolean(process.stdout.isTTY) || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR;
  const [name, ...rest] = argv;
  if (!name || name === "-h" || name === "--help") {
    console.log(usage());
    return name ? 0 : 2;
  }
  if (name === "--version") {
    console.log(require("../package.json").version);
    return 0;
  }
  const json = rest.includes("--json");
  try {
    const command = COMMANDS[name];
    if (!command) throw new GretError(2, `Unknown command: ${name}. Run 'gret --help' for the list.`);
    if (rest.includes("-h") || rest.includes("--help")) {
      console.log(commandUsage(name));
      return 0;
    }
    let parsed;
    try {
      parsed = parseArgs({ args: rest, allowPositionals: true, strict: true,
        options: { json: { type: "boolean" }, root: { type: "string" }, ...command.options } });
    } catch (e) {
      throw new GretError(2, `${(e as Error).message}\n${commandUsage(name)}`);
    }
    const { positionals } = parsed;
    const values = parsed.values as Record<string, any>;
    if (positionals.length < (command.min ?? 0) || positionals.length > command.max) {
      throw new GretError(2, `Wrong number of arguments.\n${commandUsage(name)}`);
    }
    if (name === "checkpoint" && !values.message) throw new GretError(2, `A checkpoint needs a note (-m).\n${commandUsage(name)}`);
    const [result, text] = await run(name, values, positionals);
    console.log(json ? JSON.stringify({ ok: true, ...result }) : text);
    return 0;
  } catch (e) {
    if (!(e instanceof GretError)) throw e;
    if (json) console.log(JSON.stringify({ ok: false, error: e.message, code: e.code }));
    else console.error(`${paint("✗", "red")} ${e.message}`);
    return e.code;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(e); process.exitCode = 1; },
  );
}
