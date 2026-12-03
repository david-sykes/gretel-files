// Tests for gret. Each test uses real Git in a temporary folder. Run with `npm test`.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { GretError, Project, git } = require("../dist/index.js");
const { when } = require("../dist/cli.js");

const CLI = path.join(__dirname, "..", "dist", "cli.js");
const WIN = process.platform === "win32";
const write = (p, data) => fs.writeFileSync(p, data);
const read = (p) => fs.readFileSync(p, "utf8");

/** Ordinary Git, as a user would run it (for outer repositories and checks). */
function plainGit(cwd, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("GIT_")));
  Object.assign(env, { GIT_CONFIG_GLOBAL: WIN ? "nul" : "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const r = spawnSync("git", args, { cwd, env });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.toString();
}

/** Run the gret command and return [exit code, stdout]. */
function gret(cwd, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
  return [r.status, r.stdout];
}

async function tracked(project) {
  return (await git(project.root, ["ls-tree", "-r", "--name-only", "HEAD"])).split("\n").filter(Boolean).sort();
}

/** Expect a GretError, optionally with this exit code and message. */
async function fails(promise, code, match) {
  await assert.rejects(promise, (e) => {
    assert.ok(e instanceof GretError, `expected a GretError, got ${e}`);
    if (code !== undefined) assert.equal(e.code, code, e.message);
    if (match) assert.match(e.message, match);
    return true;
  });
}

function tmp() {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "gret-test-")));
}

/** A temporary folder holding market-study/ with 2 files. */
function setup() {
  const dir = tmp();
  const folder = path.join(dir, "market-study");
  fs.mkdirSync(folder);
  write(path.join(folder, "data.csv"), "a,b\n");
  write(path.join(folder, "analysis.py"), "print(1)\n");
  return { dir, folder, at: (...p) => path.join(folder, ...p) };
}

function filesIn(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === ".gret") continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) out[path.relative(root, full).split(path.sep).join("/")] = fs.readFileSync(full);
    }
  };
  walk(root);
  return out;
}

// A. Basics

test("init an empty folder", async () => {
  const dir = tmp();
  const r = await Project.init(path.join(dir, "empty"));
  assert.equal(r.version, 1);
  assert.equal(r.note, "Initial files");
  assert.equal((await Project.open(path.join(dir, "empty")).status()).changed, false);
});

test("init records files and author", async () => {
  const { folder } = setup();
  const r = await Project.init(folder, "alex");
  assert.deepEqual(await tracked(Project.open(folder)), ["analysis.py", "data.csv"]);
  assert.equal(r.author, "alex");
  assert.equal(r.email, "gretel@localhost");
});

test("init refuses inside a project", async () => {
  const { folder, at } = setup();
  await Project.init(folder);
  fs.mkdirSync(at("sub"));
  await fails(Project.init(at("sub")), 3);
});

test("open finds the project from a subfolder", async () => {
  const { folder, at } = setup();
  await Project.init(folder);
  fs.mkdirSync(at("sub"));
  assert.equal(Project.open(at("sub")).root, folder);
  await fails((async () => Project.open(path.dirname(folder)))(), 4);
});

test("status lists added, edited and deleted files", async () => {
  const { folder, at } = setup();
  await Project.init(folder);
  write(at("data.csv"), "a,b,c\n");
  fs.unlinkSync(at("analysis.py"));
  write(at("slides.pptx"), Buffer.from([0, 1]));
  const { files } = await Project.open(folder).status();
  assert.deepEqual(files, { added: ["slides.pptx"], edited: ["data.csv"], deleted: ["analysis.py"] });
});

test("checkpoint, and a checkpoint with no changes", async () => {
  const { folder, at } = setup();
  await Project.init(folder);
  const project = Project.open(folder);
  write(at("slides.pptx"), "s");
  const r = await project.checkpoint("Add first slides", { author: "alex <alex@example.com>" });
  assert.ok(r.changed);
  assert.equal(r.version, 2);
  assert.equal(r.email, "alex@example.com");
  assert.deepEqual(await project.checkpoint("Nothing"), { changed: false, version: 2, files: { added: [], edited: [], deleted: [] } });
  assert.equal(await project.version(), 2);
});

test("history order, notes and metadata", async () => {
  const { folder, at } = setup();
  await Project.init(folder, "alex");
  const project = Project.open(folder);
  write(at("chart.png"), "\x89PNG");
  await project.checkpoint("Add chart\n\nUsed Q3 numbers.", {
    author: "chart-agent", meta: { source: ["Q3 report", "Q3 report", "map"], confidence: "0.85" },
  });
  const [newest, oldest] = await project.history();
  assert.deepEqual([newest.version, oldest.version], [2, 1]);
  assert.equal(newest.note, "Add chart\n\nUsed Q3 numbers.");
  assert.deepEqual(newest.meta, { source: ["Q3 report", "Q3 report", "map"], confidence: ["0.85"] });
  assert.equal(newest.author, "chart-agent");
  assert.deepEqual(oldest.meta, {});
  assert.equal((await project.history(1)).length, 1);
});

for (const meta of [{ "bad key": "x" }, { "gret-x": "y" }, { ok: "two\nlines" }]) {
  test(`bad metadata is rejected: ${JSON.stringify(meta)}`, async () => {
    const { folder, at } = setup();
    await Project.init(folder);
    write(at("new.txt"), "n");
    await fails(Project.open(folder).checkpoint("note", { meta }));
    assert.equal(await Project.open(folder).version(), 1);
  });
}

test("a checkpoint needs a note", async () => {
  const { folder } = setup();
  await Project.init(folder);
  await fails(Project.open(folder).checkpoint("  "));
});

test("command line round trip", () => {
  const { folder, at } = setup();
  assert.equal(gret(path.dirname(folder), "init", "market-study", "--author", "alex")[0], 0);
  write(at("slides.pptx"), "s");
  let [code, out] = gret(folder, "status", "--json");
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out).files.added, ["slides.pptx"]);
  [code, out] = gret(folder, "checkpoint", "-m", "Add slides", "--meta", "source=me", "--json");
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out).meta, { source: ["me"] });
  [code, out] = gret(folder, "history");
  assert.ok(out.includes("Add slides") && out.includes("source: me"));
  assert.equal(gret(path.dirname(folder), "status")[0], 4);
  assert.equal(gret(folder, "checkpoint")[0], 2); // no note
  assert.equal(gret(folder, "status", "--bogus")[0], 2);
});

// B. What is tracked

test(".gitignore is ordinary content", async () => {
  const { folder, at } = setup();
  write(at(".gitignore"), "*.csv\nbuild/\n");
  fs.mkdirSync(at("build"));
  write(at("build", "out.bin"), Buffer.from([0]));
  await Project.init(folder);
  assert.deepEqual(await tracked(Project.open(folder)), [".gitignore", "analysis.py", "build/out.bin", "data.csv"]);
});

test("junk files and .gret are never tracked", async () => {
  const { folder, at } = setup();
  write(at(".DS_Store"), "x");
  fs.mkdirSync(at("sub"));
  write(at("sub", ".DS_Store"), "x");
  write(at("sub", "Thumbs.db"), "x");
  await Project.init(folder);
  assert.deepEqual(await tracked(Project.open(folder)), ["analysis.py", "data.csv"]);
});

test("a symbolic link is rejected", { skip: WIN && "symlinks need admin rights on Windows" }, async () => {
  const { folder, at } = setup();
  await Project.init(folder);
  fs.symlinkSync(at("data.csv"), at("link"));
  await fails(Project.open(folder).status(), undefined, /symbolic link/);
});

test("a nested Git repository is rejected", async () => {
  const { folder, at } = setup();
  plainGit(folder, "init", "-q", "inner");
  write(at("inner", "f.txt"), "f");
  plainGit(at("inner"), "add", "f.txt");
  plainGit(at("inner"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x");
  await fails(Project.init(folder), undefined, /separate Git repository/);
  assert.ok(!fs.existsSync(at(".gret"))); // a failed init leaves the folder as it was
});

// C. Isolation from the user's own Git

test("a hostile environment and config change nothing", async () => {
  const { dir, folder, at } = setup();
  const hooks = path.join(dir, "hooks");
  fs.mkdirSync(hooks);
  write(path.join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n");
  fs.chmodSync(path.join(hooks, "pre-commit"), 0o755);
  const config = path.join(dir, "hostile.gitconfig");
  write(config, `[core]\n\tautocrlf = true\n\thooksPath = ${hooks.split(path.sep).join("/")}\n[commit]\n\tgpgSign = true\n`);
  write(path.join(dir, ".gitconfig"), read(config));
  const saved = { ...process.env };
  Object.assign(process.env, {
    HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: config, GIT_DIR: path.join(dir, "elsewhere"),
    GIT_INDEX_FILE: path.join(dir, "elsewhere-index"), GIT_WORK_TREE: dir,
  });
  try {
    const crlf = Buffer.from("line one\r\nline two\r\n");
    write(at("notes.txt"), crlf);
    write(at(".gitattributes"), "* text=auto eol=lf\n");
    await Project.init(folder);
    const project = Project.open(folder);
    const stored = spawnSync("git", [`--git-dir=${at(".gret")}`, "cat-file", "blob", "HEAD:notes.txt"], { env: { PATH: saved.PATH } }).stdout;
    assert.deepEqual(stored, crlf);
    assert.ok(!fs.existsSync(path.join(dir, "elsewhere")) && !fs.existsSync(path.join(dir, "elsewhere-index")));
    assert.equal((await project.status()).changed, false);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test("an outer Git repository is untouched", async () => {
  const dir = tmp();
  const outer = path.join(dir, "outer");
  fs.mkdirSync(outer);
  plainGit(outer, "init", "-q");
  write(path.join(outer, "readme.txt"), "r");
  plainGit(outer, "add", "readme.txt");
  plainGit(outer, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "outer");
  const snapshot = () => [plainGit(outer, "rev-parse", "HEAD"), fs.readFileSync(path.join(outer, ".git", "index")), plainGit(outer, "for-each-ref")];
  const before = snapshot();
  const projectDir = path.join(outer, "study");
  fs.mkdirSync(projectDir);
  write(path.join(projectDir, "data.csv"), "a\n");
  await Project.init(projectDir);
  write(path.join(projectDir, "data.csv"), "b\n");
  await Project.open(projectDir).checkpoint("Edit");
  assert.deepEqual(snapshot(), before);
  assert.ok(!fs.existsSync(path.join(projectDir, ".git")));
  assert.deepEqual(await tracked(Project.open(projectDir)), ["data.csv"]);
});

test("a hostile .gret/config changes nothing", { skip: WIN && "uses shell scripts" }, async () => {
  const { dir, folder, at } = setup();
  await Project.init(folder);
  const config = fs.readFileSync(at(".gret", "config"), "utf8");
  assert.ok(!config.includes("autocrlf") && !config.includes("hooksPath")); // settings are sent, not stored
  const marker = path.join(dir, "fsmonitor-ran");
  const monitor = path.join(dir, "monitor.sh");
  write(monitor, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  fs.chmodSync(monitor, 0o755);
  fs.mkdirSync(path.join(dir, "hooks"));
  write(path.join(dir, "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n");
  fs.chmodSync(path.join(dir, "hooks", "pre-commit"), 0o755);
  const gitDir = `--git-dir=${at(".gret")}`;
  plainGit(folder, gitDir, "config", "core.autocrlf", "true");
  plainGit(folder, gitDir, "config", "core.hooksPath", path.join(dir, "hooks"));
  plainGit(folder, gitDir, "config", "core.fsmonitor", monitor);
  plainGit(folder, gitDir, "--work-tree=.", "status"); // plain Git does run the program...
  assert.ok(fs.existsSync(marker));
  fs.unlinkSync(marker);
  const crlf = Buffer.from("one\r\ntwo\r\n");
  write(at("notes.txt"), crlf);
  const r = await Project.open(folder).checkpoint("Add notes"); // ...Gretel does not
  assert.equal(r.version, 2);
  assert.ok(!fs.existsSync(marker));
  assert.deepEqual(Buffer.from(await git(folder, ["cat-file", "blob", "HEAD:notes.txt"]), "utf8"), crlf);
});

// D. Diff and restore

async function threeVersions() {
  const s = setup();
  await Project.init(s.folder, "alex");
  const project = Project.open(s.folder);
  write(s.at("data.csv"), "a,b\n1,2\n");
  write(s.at("slides.pptx"), "\x00slides");
  await project.checkpoint("Add slides");
  fs.unlinkSync(s.at("analysis.py"));
  fs.mkdirSync(s.at("figures"));
  write(s.at("figures", "sales.png"), "\x89PNG");
  await project.checkpoint("Add chart");
  return { ...s, project };
}

test("diff since the last checkpoint includes new files", async () => {
  const { project, at } = await threeVersions();
  write(at("notes.txt"), "new note\n");
  write(at("data.csv"), "a,b\n1,3\n");
  const r = await project.diff();
  assert.deepEqual(r.files, { added: ["notes.txt"], edited: ["data.csv"], deleted: [] });
  assert.ok(r.patch.includes("+new note") && r.patch.includes("-1,2") && r.patch.includes("+1,3"));
});

test("diff between versions", async () => {
  const { project } = await threeVersions();
  const r = await project.diff(1, 3);
  assert.deepEqual(r.files, { added: ["figures/sales.png", "slides.pptx"], edited: ["data.csv"], deleted: ["analysis.py"] });
  assert.ok(r.patch.includes("Binary files"));
  assert.equal((await project.diff(2, 2)).patch, "");
  await fails(project.diff(9), undefined, /No version/);
});

test("restore adds a new version", async () => {
  const { project, folder, at } = await threeVersions();
  const v3 = (await project.history())[0].commit;
  const r = await project.restore(1, "alex");
  assert.ok(r.changed);
  assert.equal(r.version, 4);
  assert.equal(r.restored, 1);
  assert.equal(r.note, "Restore version 1");
  assert.deepEqual(r.meta["gret-restored-from"], [await project.commitFor(1)]);
  assert.deepEqual(fs.readdirSync(folder).filter((n) => n !== ".gret").sort(), ["analysis.py", "data.csv"]);
  assert.equal(read(at("data.csv")), "a,b\n");
  assert.deepEqual((await project.history()).map((v) => v.version), [4, 3, 2, 1]);
  assert.equal(await project.commitFor(3), v3); // nothing rewritten
  assert.equal((await project.status()).changed, false);
});

test("restore back to the latest after a restore", async () => {
  const { project, at } = await threeVersions();
  await project.restore(1);
  await project.restore(3);
  assert.equal(read(at("figures", "sales.png")), "\x89PNG");
  assert.equal(await project.version(), 5);
});

test("restore refuses changes not checkpointed yet", async () => {
  const { project, at } = await threeVersions();
  write(at("data.csv"), "changed\n");
  await fails(project.restore(1), 3);
  assert.equal(read(at("data.csv")), "changed\n");
});

test("restoring the same files is a no-op", async () => {
  const { project } = await threeVersions();
  assert.deepEqual(await project.restore(3), { changed: false, version: 3, restored: 3 });
});

test("command line diff and restore", async () => {
  const { folder, at } = await threeVersions();
  let [code, out] = gret(folder, "diff", "1", "2");
  assert.equal(code, 0);
  assert.ok(out.includes("slides.pptx"));
  [code, out] = gret(folder, "restore", "2");
  assert.equal(code, 0);
  assert.ok(out.includes("Restored version 2 as version 4"));
  write(at("x.txt"), "x");
  assert.equal(gret(folder, "restore", "1")[0], 3);
});

// E. Pack and unpack

const historyWithoutDates = async (project) =>
  (await project.history()).map((v) => [v.commit, v.author, v.email, v.note, v.meta]);

/** A project with files that Git likes to change, and a hostile .gitattributes. */
async function awkward() {
  const s = setup();
  write(s.at("crlf.txt"), "one\r\ntwo\r\n");
  write(s.at("utf16.txt"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("café\n", "utf16le")]));
  write(s.at("image.bin"), Buffer.from(Array.from({ length: 1024 }, (_, i) => i % 256)));
  write(s.at("spaces and ünicode.txt"), "x");
  write(s.at(".gitattributes"), "* text=auto eol=lf\n*.txt working-tree-encoding=UTF-16\n");
  write(s.at("run.sh"), "#!/bin/sh\necho hi\n");
  fs.chmodSync(s.at("run.sh"), 0o755);
  await Project.init(s.folder, "alex");
  const project = Project.open(s.folder);
  write(s.at("data.csv"), "a,b\n1,2\n");
  await project.checkpoint("Edit data", { author: "cleaning-agent", meta: { source: ["Q3 report", "map"] } });
  return { ...s, project };
}

test("pack and unpack round trip", async () => {
  const { project, dir, folder } = await awkward();
  const r = await project.pack();
  assert.equal(r.file, path.join(dir, "market-study.gret"));
  assert.equal(r.version, 2);
  const u = await Project.unpack(r.file, path.join(dir, "copy"));
  const copy = Project.open(u.root);
  assert.deepEqual(await historyWithoutDates(copy), await historyWithoutDates(project));
  assert.deepEqual(filesIn(copy.root), filesIn(folder));
  assert.equal(filesIn(copy.root)["crlf.txt"].toString(), "one\r\ntwo\r\n");
  if (!WIN) fs.accessSync(path.join(copy.root, "run.sh"), fs.constants.X_OK);
  assert.equal((await copy.status()).changed, false);
  assert.equal((await copy.verify()).version, 2);
  await copy.checkpoint("x", { allowEmpty: true }); // the copy works as a project
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith(".copy")), []); // no temporary folder left behind
});

test("plain Git can open a .gret file", async () => {
  const { project, dir, at } = await awkward();
  const { file } = await project.pack();
  plainGit(dir, "clone", "-q", "-b", "main", file, "recovered");
  plainGit(dir, "clone", "-q", file, "recovered2");
  assert.deepEqual(fs.readFileSync(path.join(dir, "recovered", "image.bin")), fs.readFileSync(at("image.bin")));
  assert.ok(fs.existsSync(path.join(dir, "recovered2", "data.csv")));
});

test("pack refusals", async () => {
  const { project, dir, at } = await awkward();
  write(at("new.txt"), "n");
  await fails(project.pack(), 3);
  await project.checkpoint("Add new");
  const out = path.join(dir, "out.gret");
  write(out, "old");
  await fails(project.pack(out), undefined, /already exists/);
  assert.equal(read(out), "old");
  await project.pack(out, true);
  assert.ok(read(out).startsWith("# v2 git bundle"));
  await fails(project.pack(at("inside.gret")), undefined, /outside the project/);
});

test("unpack refuses a destination that is not empty", async () => {
  const { project, dir } = await awkward();
  const { file } = await project.pack();
  fs.mkdirSync(path.join(dir, "busy"));
  write(path.join(dir, "busy", "x"), "x");
  await fails(Project.unpack(file, path.join(dir, "busy")), 3);
  fs.mkdirSync(path.join(dir, "empty"));
  await Project.unpack(file, path.join(dir, "empty")); // an empty folder is fine
});

/** Make a bundle with plain Git, so it can break Gretel's rules. */
function badBundle(dir, change) {
  const repo = path.join(dir, "plain");
  fs.mkdirSync(repo);
  plainGit(repo, "init", "-q", "-b", "main");
  const commit = ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m"];
  plainGit(repo, ...commit, "first");
  change(repo, commit);
  plainGit(repo, "bundle", "create", "-q", path.join(dir, "bad.gret"), "--all");
  return path.join(dir, "bad.gret");
}

const BAD = {
  "an extra branch": (repo) => plainGit(repo, "branch", "other"),
  "a merge": (repo, commit) => {
    plainGit(repo, "checkout", "-q", "-b", "side");
    plainGit(repo, ...commit, "side");
    plainGit(repo, "checkout", "-q", "main");
    plainGit(repo, ...commit, "main");
    plainGit(repo, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "-m", "m", "side");
    plainGit(repo, "branch", "-D", "side");
  },
  "a symbolic link": (repo, commit) => {
    const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: repo, input: "/etc/passwd" }).stdout.toString().trim();
    plainGit(repo, "update-index", "--add", "--cacheinfo", `120000,${blob},link`);
    plainGit(repo, ...commit, "link");
  },
  "a tag": (repo) => plainGit(repo, "tag", "v1"),
};

for (const [name, change] of Object.entries(BAD)) {
  test(`unpack rejects a history with ${name}`, async () => {
    const dir = tmp();
    const file = badBundle(dir, change);
    await fails(Project.unpack(file, path.join(dir, "dest")), 4);
    assert.ok(!fs.existsSync(path.join(dir, "dest")));
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith(".dest")), []);
  });
}

test("unpack rejects truncated and missing files", async () => {
  const { project, dir } = await awkward();
  const data = fs.readFileSync((await project.pack()).file);
  write(path.join(dir, "cut.gret"), data.subarray(0, Math.floor(data.length / 2)));
  for (const bad of ["cut.gret", "missing.gret"]) {
    await fails(Project.unpack(path.join(dir, bad), path.join(dir, "dest")), 4);
    assert.ok(!fs.existsSync(path.join(dir, "dest")));
  }
});

test("command line pack and unpack", async () => {
  const { folder, dir } = await awkward();
  let [code, out] = gret(folder, "pack", "--json");
  assert.equal(code, 0);
  assert.equal(JSON.parse(out).version, 2);
  [code] = gret(dir, "unpack", JSON.parse(out).file, "copy");
  assert.equal(code, 0);
  assert.ok(fs.existsSync(path.join(dir, "copy", "data.csv")));
  assert.equal(gret(folder, "pack")[0], 3); // already exists
});

test("a .gret file made by the Python version unpacks the same", async () => {
  const dir = tmp();
  const u = await Project.unpack(path.join(__dirname, "fixtures", "from-python.gret"), path.join(dir, "from-python"));
  const project = Project.open(u.root);
  const history = await project.history();
  assert.deepEqual(history.map((v) => v.commit), [
    "db57c4d1ae44880c58bdf9db3f35f273927c51eb", "8bf81c4c3a7bc235665efbb146883cdec67aa5cc", "3c49301b941b2cd1f74d8e312f05bac3149a85c9"]);
  assert.equal(history[1].note, "Add South\n\nFrom the Q3 report.");
  assert.equal(history[1].email, "agent@example.com");
  assert.deepEqual(history[1].meta, { source: ["Q3 report", "map"], confidence: ["0.85"] });
  assert.deepEqual(history[0].meta, { "gret-restored-from": ["3c49301b941b2cd1f74d8e312f05bac3149a85c9"] });
  assert.equal(filesIn(project.root)["crlf.txt"].toString(), "one\r\ntwo\r\n");
  assert.deepEqual(Object.keys(filesIn(project.root)).sort(), ["crlf.txt", "data.csv", "image.bin", "spaces and ünicode.txt"]);
  assert.equal((await project.verify()).version, 3);
});

// F. Export and verify

test("export the latest and an older version", async () => {
  const { project, dir, folder, at } = await awkward();
  const r = await project.export(path.join(dir, "latest"));
  assert.equal(r.version, 2);
  assert.ok(!fs.existsSync(path.join(dir, "latest", ".gret")));
  assert.deepEqual(filesIn(path.join(dir, "latest")), filesIn(folder));
  await project.export(path.join(dir, "first"), 1);
  assert.equal(read(path.join(dir, "first", "data.csv")), "a,b\n");
  assert.equal((await project.status()).changed, false); // the project's own index is untouched
  await fails(project.export(path.join(dir, "first")));
  await fails(project.export(at("out")), undefined, /outside the project/);
});

test("verify a good and a damaged project", async () => {
  const { project, folder, at } = await awkward();
  const r = await project.verify();
  assert.equal(r.version, 2);
  assert.ok(r.size > 0);
  assert.equal(r.changed, false);
  write(at("new.txt"), "n");
  assert.equal((await project.verify()).changed, true);
  plainGit(folder, "--git-dir=.gret", "branch", "sneaky");
  await fails(project.verify(), undefined, /only the main line/);
  plainGit(folder, "--git-dir=.gret", "branch", "-D", "sneaky");
  fs.unlinkSync(at("new.txt"));
  const packDir = at(".gret", "objects", "pack");
  const pack = path.join(packDir, fs.readdirSync(packDir).find((n) => n.endsWith(".pack")));
  fs.chmodSync(pack, 0o644);
  const data = fs.readFileSync(pack);
  data[Math.floor(data.length / 2)] ^= 0xff; // damage one byte of the packed history
  write(pack, data);
  await fails(project.verify(), 4);
});

// G. Housekeeping and defaults

test(".gret/ stays packed", async () => {
  const { folder, at } = setup();
  await Project.init(folder);
  const project = Project.open(folder);
  for (let i = 0; i < 3; i++) {
    write(at("data.csv"), "a,b\n" + "1,2\n".repeat(5000) + `${i},x\n`);
    await project.status(); // leaves an unused copy behind
    await project.checkpoint(`edit ${i}`);
  }
  const objects = at(".gret", "objects");
  const loose = fs.readdirSync(objects).filter((n) => /^[0-9a-f]{2}$/.test(n)).flatMap((d) => fs.readdirSync(path.join(objects, d)));
  assert.deepEqual(loose, []);
  assert.equal(fs.readdirSync(path.join(objects, "pack")).filter((n) => n.endsWith(".pack")).length, 1);
});

test("the default author", async () => {
  const { folder, at } = setup();
  const saved = process.env.GRET_AUTHOR;
  try {
    process.env.GRET_AUTHOR = "sam";
    assert.equal((await Project.init(folder)).author, "sam");
    delete process.env.GRET_AUTHOR;
    write(at("x.txt"), "x");
    assert.equal((await Project.open(folder).checkpoint("x")).author, os.userInfo().username);
    write(at("y.txt"), "y");
    assert.equal((await Project.open(folder).checkpoint("y", { author: "alex" })).author, "alex");
  } finally {
    if (saved === undefined) delete process.env.GRET_AUTHOR;
    else process.env.GRET_AUTHOR = saved;
  }
});

test("command line output for people", async () => {
  const { folder, at } = await threeVersions();
  let out = gret(folder, "history")[1];
  assert.ok(out.includes("Note") && out.includes("Author") && out.includes("●") && out.includes("│"));
  write(at("new.txt"), "n");
  out = gret(folder, "status")[1];
  assert.ok(out.includes("1 change since version 3") && out.includes("+ new.txt"), out);
  out = gret(folder, "checkpoint", "-m", "Add note")[1];
  assert.ok(out.includes("1 file changed") && out.includes("✓"), out);
  gret(folder, "restore", "2");
  assert.ok(gret(folder, "history")[1].includes("↺ restored from version 2"));
  assert.ok(!out.includes("\x1b[")); // no colour codes when output is not a terminal
});

test("dates in UTC and other time zones", () => {
  assert.equal(when("2020-01-02T03:04:05Z"), "2 Jan 2020"); // Git writes UTC times with Z
  assert.equal(when("2020-01-02T03:04:05+05:30"), "2 Jan 2020");
});
