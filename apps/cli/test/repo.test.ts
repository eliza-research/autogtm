// spec/engine/index.md, "Story: Use AutoGTM from a product repository"
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const mainPath = path.join(repoRoot, "apps/cli/src/main.ts");
const SKILL = "01-gtm-setup";
const CLAUDE = `#!/bin/sh
echo "$PWD | $*" >> "$HOME/claude-calls"
entry="$HOME/claude-servers$PWD/autogtm"
case "$2" in
  add) [ ! -e "$entry" ] || { echo "MCP server autogtm already exists in local config" >&2; exit 1; }; mkdir -p "$(dirname "$entry")"; echo "$*" > "$entry" ;;
  remove) [ -e "$entry" ] || { echo "No local MCP server found with name: autogtm" >&2; exit 1; }; rm "$entry" ;;
esac
`;

let base = "";

beforeAll(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "autogtm repo's-")));
});
afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

function writeProgram(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o755 });
}

function claudeServer(home: string, dir: string): string {
  return path.join(home, "claude-servers", dir, "autogtm");
}

function writeClaudeServer(home: string, dir: string, text: string): string {
  const file = claudeServer(home, dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function runIn(cwd: string, env: Record<string, string>, command: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  return { status, stdout, stderr };
}

interface Answer {
  ok: boolean;
  error?: string;
  project?: { slug: string };
  data?: { created?: string[]; already_there?: string[]; removed?: string[]; left_alone?: string[]; connected_to?: string | null; claude_code?: boolean; skills?: { folder: string; missing: string[] }[]; settings?: { client: string; mcpServers?: object }[] };
}

function createComputer(name: string, withClaude = true) {
  const home = path.join(base, name);
  const tools = path.join(home, "tools");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  if (withClaude) writeProgram(path.join(tools, "claude"), CLAUDE);
  const env = {
    HOME: home,
    PATH: `${tools}:/usr/bin:/bin`,
    AUTOGTM_DB: path.join(home, "data", "gtm.sqlite"),
    GIT_CONFIG_GLOBAL: path.join(home, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
  };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, "[user]\n\tname = Ada\n\temail = ada@acme.example\n[init]\n\tdefaultBranch = main\n");
  const git = (cwd: string, ...args: string[]) => {
    const { status, stdout, stderr } = runIn(cwd, env, "git", ...args);
    expect(stderr && status !== 0 ? stderr : "").toBe("");
    return stdout;
  };
  const gtm = (cwd: string, ...args: string[]): Answer => {
    const { stdout, stderr } = runIn(cwd, env, process.execPath, mainPath, ...args);
    return JSON.parse(stdout || stderr) as Answer;
  };
  const createProduct = (repo: string) => {
    const root = path.join(home, repo);
    fs.mkdirSync(path.join(root, ".agents/skills/own"), { recursive: true });
    fs.writeFileSync(path.join(root, ".agents/skills/own/SKILL.md"), "ours\n");
    fs.mkdirSync(path.join(root, ".claude"));
    fs.symlinkSync("../.agents/skills", path.join(root, ".claude/skills"));
    git(root, "init", "--quiet");
    git(root, "add", ".");
    git(root, "commit", "--quiet", "-m", "start");
    return root;
  };
  return { home, env, git, gtm, createProduct };
}

function listFiles(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .toSorted();
}

describe("a product repository", { timeout: 60_000 }, () => {
  test("is connected without a change git shows, and disconnected without a trace", () => {
    const { home, env, git, gtm, createProduct } = createComputer("ada");
    const product = createProduct("product");
    const claudeSkills = path.join(home, ".claude/skills");
    const sharedSkills = path.join(home, ".agents/skills");
    fs.mkdirSync(path.join(claudeSkills, "02-gtm-markets"), { recursive: true });

    expect(gtm(product, "repo", "connect").error).toContain("There is no project yet");
    gtm(home, "setup", "init", "--name", "One");
    gtm(home, "setup", "init", "--name", "Two");
    expect(gtm(product, "repo", "connect").error).toContain("workspace_id is one of one, two");
    expect(gtm(product, "repo", "connect", "--workspace-id", "typo").error).toBe("Workspace not found");
    expect(gtm(product, "repo", "connect", "--workspce-id", "two").error).toContain("does not know --workspce-id");
    expect(gtm(home, "repo", "connect", "--workspace-id", "two").error).toContain("inside the git repository");
    const filesBefore = listFiles(home).filter((file) => !file.startsWith(path.dirname(env.AUTOGTM_DB)));
    const settingsBefore = fs.readFileSync(path.join(product, ".git/config"), "utf8");

    const connected = gtm(path.join(product, ".agents"), "repo", "connect", "--workspace-id", "two");
    expect(connected).toMatchObject({ ok: true, project: { slug: "two" } });
    expect(git(product, "status", "--porcelain", "--ignored")).toBe("");
    expect(git(product, "config", "--local", "autogtm.workspace")).toBe("two\n");
    const links = listFiles(home).filter((file) => fs.lstatSync(file).isSymbolicLink() && !file.startsWith(product));
    expect(links).toHaveLength(21);
    for (const folder of [claudeSkills, sharedSkills]) {
      expect(fs.readFileSync(path.join(folder, SKILL, "SKILL.md"), "utf8")).toContain(`name: ${SKILL}`);
      expect(fs.existsSync(path.join(folder, "alchemy"))).toBe(false);
    }
    expect(connected.data?.created).toHaveLength(1 + links.length + 1);
    for (const link of links) expect(connected.data?.created).toContain(`${link} -> ${fs.readlinkSync(link)}`);
    expect(connected.data?.left_alone).toEqual([`${path.join(claudeSkills, "02-gtm-markets")}: something else has this name`]);
    expect(fs.readFileSync(path.join(home, "claude-calls"), "utf8")).toBe(
      `${product} | mcp add --scope local autogtm -e AUTOGTM_DB=${env.AUTOGTM_DB} -- ${process.execPath} ${mainPath} mcp\n`,
    );
    const claude = connected.data?.settings?.find((target) => target.client === "claude");
    expect(Object.keys(claude?.mcpServers ?? {})).toEqual(["autogtm", "treg"]);

    const filesAfter = listFiles(home).filter((file) => file !== path.join(home, "claude-calls"));
    const again = gtm(product, "repo", "connect");
    expect(again).toMatchObject({ ok: true, project: { slug: "two" }, data: { created: [] } });
    expect(again.data?.already_there).toHaveLength(links.length + 2);
    expect(listFiles(home).filter((file) => file !== path.join(home, "claude-calls"))).toEqual(filesAfter);
    expect(gtm(product, "repo", "status").data).toMatchObject({
      connected_to: "two",
      claude_code: true,
      skills: [{ folder: sharedSkills, missing: [] }, { folder: claudeSkills, missing: ["02-gtm-markets"] }],
    });

    const gone = gtm(product, "repo", "disconnect");
    expect(gone.data?.left_alone).toEqual([]);
    expect(gone.data?.removed).toEqual(expect.arrayContaining([...links, sharedSkills, path.dirname(sharedSkills)]));
    expect(fs.readFileSync(path.join(product, ".git/config"), "utf8")).toBe(settingsBefore);
    expect(listFiles(home).filter((file) => !file.startsWith(path.dirname(env.AUTOGTM_DB)) && !file.endsWith("claude-calls"))).toEqual(filesBefore);
    expect(fs.existsSync(path.join(home, ".agents"))).toBe(false);
    expect(fs.existsSync(path.join(claudeSkills, "02-gtm-markets"))).toBe(true);
    expect(gtm(product, "repo", "status").data?.connected_to).toBeNull();
    expect(gtm(product, "repo", "disconnect").data).toMatchObject({ removed: [], left_alone: [] });
  });

  test("names the project for a command that names none, and nowhere else", () => {
    const { home, git, gtm, createProduct } = createComputer("bo");
    const product = createProduct("product");
    gtm(home, "setup", "init", "--name", "One");
    gtm(home, "setup", "init", "--name", "Two");
    const claim = ["markets", "claim.upsert", "--code", "S1", "--text", "Provisioned in 48 hours"];
    expect(gtm(product, ...claim).error).toContain("Say which project this is for");
    gtm(product, "repo", "connect", "--workspace-id", "one");

    expect(gtm(product, ...claim)).toMatchObject({ ok: true, project: { slug: "one" } });
    expect(gtm(product, "markets", "claim.list").project?.slug).toBe("one");
    expect(gtm(product, "board", "--json").project?.slug).toBe("one");
    expect(gtm(product, ...claim, "--workspace-id", "two").project?.slug).toBe("two");
    expect(gtm(product, ...claim, "--workspace", "two").project?.slug).toBe("two");
    expect(gtm(product, ...claim, "--workspace-id", "typo").ok).toBe(false);
    expect(gtm(product, ...claim, "--workspace-id", "").error).toContain("Say which project this is for");
    expect(gtm(home, ...claim).error).toContain("Say which project this is for");
    expect(gtm(product, "setup", "init", "--name", "Three")).toMatchObject({ ok: true, data: { workspace: { slug: "three" } } });
    expect(gtm(product, "setup", "init", "--name", "Three").project).toBeUndefined();

    git(home, "clone", "--quiet", product, "copy");
    expect(gtm(path.join(home, "copy"), ...claim).error).toContain("Say which project this is for");
    git(product, "config", "--local", "autogtm.workspace", "gone");
    const { status, stderr } = runIn(product, createComputer("bo").env, process.execPath, mainPath, ...claim);
    expect(status).toBe(1);
    expect(stderr).toContain('connected to the project "gone", which this database does not have');
  });

  test("keeps the links while another repository is connected, and never one that was changed", () => {
    const { home, gtm, git, createProduct } = createComputer("cy", false);
    const [first, second] = [createProduct("first"), createProduct("second")];
    gtm(home, "setup", "init", "--name", "One");
    const link = path.join(home, ".agents/skills", SKILL);
    const changed = path.join(home, ".agents/skills/03-gtm-sourcing");
    expect(gtm(first, "repo", "connect").data?.left_alone).toEqual([expect.stringContaining("no claude command was found")]);
    gtm(second, "repo", "connect");

    const kept = gtm(first, "repo", "disconnect").data;
    expect(kept?.removed).toEqual([expect.stringContaining("autogtm.workspace = one")]);
    expect(kept?.left_alone).toContain(`${link}: still needed by ${path.join(second, ".git")}`);
    expect(fs.existsSync(link)).toBe(true);

    fs.unlinkSync(changed);
    fs.symlinkSync(home, changed);
    const old = path.join(home, "old");
    const saved = path.join(home, ".autogtm/connections.json");
    fs.unlinkSync(link);
    fs.symlinkSync(old, link);
    fs.writeFileSync(saved, fs.readFileSync(saved, "utf8").replace(`${JSON.stringify(link)}: ${JSON.stringify(path.join(repoRoot, ".agents/skills", SKILL))}`, `${JSON.stringify(link)}: ${JSON.stringify(old)}`));
    const again = gtm(second, "repo", "connect").data;
    expect(again?.created).toEqual([`${link} -> ${path.join(repoRoot, ".agents/skills", SKILL)}`]);
    expect(again?.left_alone).toContain(`${changed}: something else has this name`);

    const gone = gtm(home, "repo", "disconnect", "--all").data;
    expect(gone?.left_alone).toEqual([`${changed}: somebody changed it since`]);
    expect(fs.existsSync(link)).toBe(false);
    expect(fs.readlinkSync(changed)).toBe(home);
    expect(git(second, "status", "--porcelain")).toBe("");
  });

  test("gives each clean worktree its own Claude Code entry, and disconnects cleanly", () => {
    const { home, git, gtm, createProduct } = createComputer("fay");
    const product = createProduct("product");
    const worktree = path.join(home, "work tree");
    git(product, "worktree", "add", "--quiet", "-b", "side", worktree);
    gtm(home, "setup", "init", "--name", "One");
    gtm(home, "setup", "init", "--name", "Two");

    expect(gtm(worktree, "repo", "connect", "--workspace-id", "one").project?.slug).toBe("one");
    expect(git(worktree, "status", "--porcelain", "--ignored")).toBe("");
    expect(fs.existsSync(claudeServer(home, worktree))).toBe(true);
    expect(fs.existsSync(claudeServer(home, product))).toBe(false);
    expect(gtm(worktree, "repo", "status").data).toMatchObject({ connected_to: "one", claude_code: true });
    expect(gtm(product, "markets", "claim.upsert", "--code", "S1", "--text", "Fast").project?.slug).toBe("one");
    expect(gtm(product, "repo", "status").data).toMatchObject({ connected_to: "one", claude_code: false });

    const second = gtm(product, "repo", "connect");
    expect(second.data?.created).toEqual([`MCP server autogtm in Claude Code, for ${product} only`]);
    expect(second.data?.left_alone).toEqual([]);
    expect(fs.existsSync(claudeServer(home, worktree))).toBe(true);
    expect(fs.existsSync(claudeServer(home, product))).toBe(true);
    expect(gtm(product, "repo", "status").data).toMatchObject({ connected_to: "one", claude_code: true });
    expect(gtm(product, "repo", "connect").data).toMatchObject({ created: [], left_alone: [] });
    expect(gtm(worktree, "repo", "connect").data).toMatchObject({ created: [], left_alone: [] });

    fs.copyFileSync(path.join(home, "data/gtm.sqlite"), path.join(home, "other.sqlite"));
    expect(gtm(product, "repo", "connect", "--db", path.join(home, "other.sqlite")).data?.created).toEqual([`MCP server autogtm in Claude Code, for ${product} only`]);
    expect(fs.readFileSync(claudeServer(home, product), "utf8")).toContain("other.sqlite");
    expect(fs.readFileSync(claudeServer(home, worktree), "utf8")).toContain("gtm.sqlite");

    const bothGone = gtm(product, "repo", "disconnect");
    expect(bothGone.data?.left_alone).toEqual([]);
    expect(bothGone.data?.removed).toEqual(
      expect.arrayContaining([
        `MCP server autogtm in Claude Code, for ${worktree}`,
        `MCP server autogtm in Claude Code, for ${product}`,
      ]),
    );
    expect(fs.existsSync(claudeServer(home, worktree))).toBe(false);
    expect(fs.existsSync(claudeServer(home, product))).toBe(false);

    expect(gtm(worktree, "repo", "connect", "--workspace-id", "one").ok).toBe(true);
    expect(gtm(product, "repo", "connect").ok).toBe(true);
    git(product, "worktree", "remove", worktree);
    const afterRemove = gtm(product, "repo", "disconnect");
    expect(afterRemove.data?.removed).toContain(`MCP server autogtm in Claude Code, for ${product}`);
    expect(afterRemove.data?.left_alone).toEqual([expect.stringContaining(`for ${worktree}: that folder is gone`)]);
    expect(fs.existsSync(claudeServer(home, product))).toBe(false);
  });

  test("preserves a foreign Claude Code server and keeps sibling worktrees intact", () => {
    const { home, git, gtm, createProduct } = createComputer("ivy");
    const product = createProduct("product");
    const worktree = path.join(home, "work tree");
    const otherRepo = createProduct("repo-b");
    git(product, "worktree", "add", "--quiet", "-b", "side", worktree);
    gtm(home, "setup", "init", "--name", "One");
    fs.copyFileSync(path.join(home, "data/gtm.sqlite"), path.join(home, "other.sqlite"));

    const foreignMain = writeClaudeServer(home, product, "foreign main server\n");
    const foreignRepoB = writeClaudeServer(home, otherRepo, "foreign repo B server\n");

    expect(gtm(worktree, "repo", "connect").data?.left_alone).toEqual([]);
    const worktreeServer = claudeServer(home, worktree);
    const worktreeConfig = fs.readFileSync(worktreeServer, "utf8");
    expect(gtm(worktree, "repo", "status").data?.claude_code).toBe(true);
    expect(gtm(product, "repo", "status").data?.claude_code).toBe(false);

    const sameDbSibling = gtm(product, "repo", "connect").data;
    expect(sameDbSibling?.left_alone).toEqual([expect.stringContaining("that this did not make")]);
    expect(sameDbSibling?.already_there).not.toContain(`MCP server autogtm in Claude Code, for ${product} only`);
    expect(fs.readFileSync(foreignMain, "utf8")).toBe("foreign main server\n");
    expect(fs.readFileSync(worktreeServer, "utf8")).toBe(worktreeConfig);
    expect(gtm(product, "repo", "status").data?.claude_code).toBe(false);
    expect(gtm(worktree, "repo", "status").data?.claude_code).toBe(true);

    const diffDbSibling = gtm(product, "repo", "connect", "--db", path.join(home, "other.sqlite")).data;
    expect(diffDbSibling?.left_alone).toEqual([expect.stringContaining("that this did not make")]);
    expect(fs.readFileSync(foreignMain, "utf8")).toBe("foreign main server\n");
    expect(fs.readFileSync(worktreeServer, "utf8")).toBe(worktreeConfig);
    expect(gtm(worktree, "repo", "status").data?.claude_code).toBe(true);

    const sameDbRepoB = gtm(otherRepo, "repo", "connect").data;
    expect(sameDbRepoB?.left_alone).toEqual([expect.stringContaining("that this did not make")]);
    expect(fs.readFileSync(foreignRepoB, "utf8")).toBe("foreign repo B server\n");
    expect(gtm(otherRepo, "repo", "status").data?.claude_code).toBe(false);

    const diffDbRepoB = gtm(otherRepo, "repo", "connect", "--db", path.join(home, "other.sqlite")).data;
    expect(diffDbRepoB?.left_alone).toEqual([expect.stringContaining("that this did not make")]);
    expect(fs.readFileSync(foreignRepoB, "utf8")).toBe("foreign repo B server\n");
    expect(fs.readFileSync(worktreeServer, "utf8")).toBe(worktreeConfig);
    expect(gtm(worktree, "repo", "status").data?.claude_code).toBe(true);
    expect(fs.readFileSync(path.join(home, "claude-calls"), "utf8")).not.toContain("mcp remove");

    expect(gtm(otherRepo, "repo", "disconnect").data?.left_alone).toEqual(expect.arrayContaining([expect.stringContaining("still needed by")]));
    expect(fs.readFileSync(foreignRepoB, "utf8")).toBe("foreign repo B server\n");
    expect(fs.readFileSync(worktreeServer, "utf8")).toBe(worktreeConfig);

    const disconnected = gtm(product, "repo", "disconnect").data;
    expect(disconnected?.left_alone).toEqual([]);
    expect(disconnected?.removed).toContain(`MCP server autogtm in Claude Code, for ${worktree}`);
    expect(fs.existsSync(worktreeServer)).toBe(false);
    expect(fs.readFileSync(foreignMain, "utf8")).toBe("foreign main server\n");

    expect(gtm(worktree, "repo", "connect").data?.left_alone).toEqual([]);
    git(product, "worktree", "remove", worktree);
    const afterGone = gtm(product, "repo", "disconnect").data;
    expect(afterGone?.left_alone).toEqual([expect.stringContaining(`for ${worktree}: that folder is gone`)]);
    expect(fs.readFileSync(foreignMain, "utf8")).toBe("foreign main server\n");
    const calls = fs.readFileSync(path.join(home, "claude-calls"), "utf8");
    expect(calls).not.toContain(`${product} | mcp remove`);
    expect(calls).not.toContain(`${otherRepo} | mcp remove`);
  });

  test("says when Claude Code already has another server of that name, and leaves it", () => {
    const { home, gtm, createProduct } = createComputer("gus");
    const product = createProduct("product");
    const server = writeClaudeServer(home, product, "an older AutoGTM\n");
    gtm(home, "setup", "init", "--name", "One");
    expect(gtm(product, "repo", "connect").data?.left_alone).toEqual([expect.stringContaining("that this did not make")]);
    expect(gtm(product, "repo", "status").data?.claude_code).toBe(false);
    gtm(product, "repo", "disconnect");
    expect(fs.readFileSync(server, "utf8")).toBe("an older AutoGTM\n");
  });

  test("gets no skill links when the skills folder of the account is inside it", () => {
    const { home, git, gtm } = createComputer("dee", false);
    fs.writeFileSync(path.join(home, ".gitignore"), "/data/\n/.autogtm/\n/gitconfig\n");
    git(home, "init", "--quiet");
    git(home, "add", ".");
    git(home, "commit", "--quiet", "-m", "dotfiles");
    gtm(home, "setup", "init", "--name", "One");
    expect(gtm(home, "repo", "connect").data?.left_alone).toContain(`${path.join(home, ".agents/skills")}: it is inside this repository, so nothing was written there`);
    expect(git(home, "status", "--porcelain")).toBe("");
  });
});

describe("install.sh", () => {
  test("installs, updates, refuses and uninstalls from a copy of this repository", { timeout: 120_000 }, () => {
    const { home, env, git, createProduct } = createComputer("eve");
    const source = path.join(home, "source");
    const listed = runIn(repoRoot, { PATH: process.env["PATH"] ?? "" }, "git", "ls-files", "-z", "--cached", "--others", "--exclude-standard").stdout;
    for (const file of listed.split("\0").filter((name) => name && fs.existsSync(path.join(repoRoot, name)))) {
      fs.mkdirSync(path.dirname(path.join(source, file)), { recursive: true });
      fs.copyFileSync(path.join(repoRoot, file), path.join(source, file));
    }
    git(source, "init", "--quiet");
    git(source, "add", ".");
    git(source, "commit", "--quiet", "-m", "release 1");

    writeProgram(
      path.join(home, "tools/pnpm"),
      `#!/bin/sh
[ "$1" != --version ] || { echo 10.24.0; exit 0; }
echo "$*" >> "$HOME/pnpm-calls"
mkdir -p apps/cli/node_modules/@autogtm packages/engine/gen
ln -sfn ../../../../packages/engine apps/cli/node_modules/@autogtm/engine
ln -sfn "$SOURCE/apps/cli/node_modules/vibestack" apps/cli/node_modules/vibestack
cp "$SOURCE/packages/engine/gen/"*.ts packages/engine/gen/
`,
    );
    const autogtm = path.join(home, "apps", "autogtm");
    const bin = path.join(home, "bin");
    const launcher = path.join(bin, "gtm");
    const vars = { ...env, SOURCE: repoRoot, AUTOGTM_REPO: `file://${source}`, AUTOGTM_HOME: autogtm, AUTOGTM_BIN: bin, AUTOGTM_NODE: process.execPath };
    const install = (extra: Record<string, string> = {}, ...args: string[]) => runIn(home, { ...vars, ...extra }, "/bin/sh", path.join(repoRoot, "install.sh"), ...args);

    writeProgram(path.join(home, "old-node"), "#!/bin/sh\necho false\n");
    expect(install({ AUTOGTM_NODE: path.join(home, "old-node") })).toMatchObject({ status: 1, stderr: expect.stringContaining("needs Node.js 26 or newer") as string });
    writeProgram(launcher, "#!/bin/sh\necho mine\n");
    expect(install()).toMatchObject({ status: 1, stderr: expect.stringContaining("is another program") as string });
    expect(fs.existsSync(autogtm)).toBe(false);
    fs.rmSync(launcher);

    const first = install();
    expect(first.stderr).toBe("");
    expect(first.stdout).toContain(`export PATH="${bin}:$PATH"`);
    const written = fs.readFileSync(launcher, "utf8");
    const gtm = (cwd: string, ...args: string[]) => JSON.parse(runIn(cwd, env, launcher, ...args).stdout) as Answer;
    const product = createProduct("product");
    gtm(product, "setup", "init", "--name", "Two Words");
    const connected = gtm(product, "repo", "connect", "--client", "claude");
    expect(connected.project?.slug).toBe("two-words");
    expect(fs.realpathSync(path.join(home, ".claude/skills", SKILL))).toBe(path.join(autogtm, ".agents/skills", SKILL));
    expect(fs.readFileSync(claudeServer(home, product), "utf8")).toContain(`-- ${launcher} mcp`);
    const ping = spawnSync(launcher, ["mcp"], { cwd: product, env, input: '{"jsonrpc":"2.0","id":1,"method":"ping"}\n', encoding: "utf8" });
    expect(JSON.parse(ping.stdout)).toEqual({ jsonrpc: "2.0", id: 1, result: {} });

    const early = path.join(home, "early", "gtm");
    writeProgram(early, "#!/bin/sh\necho mine\n");
    expect(install({ PATH: `${bin}:${env.PATH}` }).stdout).not.toContain("on your path");
    expect(install({ PATH: `${path.dirname(early)}:${bin}:${env.PATH}` }).stdout).toContain(`gtm is another program on your path now: ${early}`);
    expect(fs.readFileSync(launcher, "utf8")).toBe(written);
    expect(git(autogtm, "status", "--porcelain")).toBe("");
    fs.writeFileSync(path.join(source, "NEWS"), "release 2\n");
    git(source, "add", ".");
    git(source, "commit", "--quiet", "-m", "release 2");
    expect(install().status).toBe(0);
    expect(git(autogtm, "rev-parse", "HEAD")).toBe(git(source, "rev-parse", "HEAD"));
    expect(gtm(product, "repo", "connect").data?.created).toEqual([]);

    git(autogtm, "commit", "--quiet", "--allow-empty", "-m", "my own change");
    git(source, "commit", "--quiet", "--allow-empty", "-m", "release 3");
    const own = git(autogtm, "rev-parse", "HEAD");
    expect(install()).toMatchObject({ status: 1, stderr: expect.stringContaining("cannot be updated without losing something") as string });
    expect(git(autogtm, "rev-parse", "HEAD")).toBe(own);

    const removed = install({}, "uninstall");
    expect(removed.stdout).toContain(`Left ${autogtm}: it has work that is saved nowhere else`);
    expect(fs.existsSync(launcher)).toBe(false);
    expect(fs.existsSync(path.join(home, ".agents"))).toBe(false);
    expect(fs.existsSync(claudeServer(home, product))).toBe(false);
    git(autogtm, "reset", "--quiet", "--hard", "origin/main");
    git(autogtm, "checkout", "--quiet", "--detach");
    git(autogtm, "commit", "--quiet", "--allow-empty", "-m", "on no branch");
    expect(install({}, "uninstall").stdout).toContain(`Left ${autogtm}`);
    git(autogtm, "checkout", "--quiet", "main");
    fs.writeFileSync(path.join(autogtm, ".env.local"), "KEY=value\n");
    expect(install({}, "uninstall").stdout).toContain(`Left ${autogtm}`);
    fs.rmSync(path.join(autogtm, ".env.local"));
    expect(install({}, "uninstall").stdout).toContain(`Removed ${autogtm}`);
    expect(fs.existsSync(autogtm)).toBe(false);
    expect(fs.existsSync(env.AUTOGTM_DB)).toBe(true);
    expect(fs.readFileSync(path.join(home, "pnpm-calls"), "utf8").split("\n")).toHaveLength(5);
  });
});
