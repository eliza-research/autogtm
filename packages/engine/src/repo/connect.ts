// spec/engine/index.md, "Story: Use AutoGTM from a product repository"
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { canRemoveLink, skillLinkStep } from "../../gen/engine.ts";
import { isJsonObject, readBoolean, readNonEmptyString, readObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ToolResponse } from "../core/types.ts";
import type { AutoGtmEngine } from "../engine.ts";
import { describeAutogtmServer, findBinaryOnPath, REPO_ROOT } from "../homou/launcher.ts";
import type { McpServerCommand } from "../homou/launcher.ts";
import { errResponse, okResponse, resolveWorkspace } from "../tools/context.ts";
import { fillInProject } from "../tools/registry.ts";

const SETTING = "autogtm.workspace";
const SERVER = "autogtm";
const SKILLS_DIR = join(REPO_ROOT, ".agents", "skills");
const COMMAND_TIMEOUT_MS = 60_000;

interface Repository {
  root: string;
  gitDir: string;
}

interface Connections {
  repos: Record<string, Record<string, string[]>>;
  links: Record<string, string>;
  folders: string[];
}

interface Report {
  created: string[];
  already_there: string[];
  removed: string[];
  left_alone: string[];
}

function run(command: string, args: readonly string[], cwd: string): { ok: boolean; text: string } {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS });
  return { ok: status === 0, text: (status === 0 ? stdout : (error?.message ?? (stderr || stdout))).trim() };
}

function readRepository(cwd: string): Repository | null {
  const { ok, text } = run("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], cwd);
  const [root, gitDir] = ok ? text.split("\n") : [];
  return root && gitDir ? { root, gitDir } : null;
}

function readSetting(cwd: string): string {
  const { ok, text } = run("git", ["config", "--local", "--get", SETTING], cwd);
  return ok ? text : "";
}

export function connectedProject(db: DatabaseSync, cwd: string): string {
  const slug = readSetting(cwd);
  if (slug && !resolveWorkspace(db, { workspace_id: slug })) {
    throw new Error(
      `This repository is connected to the project "${slug}", which this database does not have. Connect it again with gtm repo connect --workspace-id <slug>, or name a project in the command. Nothing was done`,
    );
  }
  return slug;
}

function connectionsPath(): string {
  return join(homedir(), ".autogtm", "connections.json");
}

function readTexts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function readConnections(): Connections {
  const path = connectionsPath();
  if (!existsSync(path)) return { repos: {}, links: {}, folders: [] };
  const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isJsonObject(saved)) throw new Error(`Cannot read ${path}: unexpected content. Nothing was changed`);
  const repos = Object.entries(readObject(saved, "repos")).filter(([gitDir]) => existsSync(gitDir));
  return {
    repos: Object.fromEntries(
      repos.map(([gitDir, servers]) => [gitDir, isJsonObject(servers) ? Object.fromEntries(Object.entries(servers).map(([root, line]) => [root, readTexts(line)])) : {}]),
    ),
    links: Object.fromEntries(Object.entries(readObject(saved, "links")).flatMap(([path, target]) => (typeof target === "string" ? [[path, target]] : []))),
    folders: readTexts(saved["folders"]),
  };
}

function saveConnections(connections: Connections): void {
  const path = connectionsPath();
  if (Object.keys(connections.repos).length === 0 && Object.keys(connections.links).length === 0) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.${process.pid}.tmp`;
  writeFileSync(next, `${JSON.stringify(connections, null, 2)}\n`);
  renameSync(next, path);
}

function listSkills(): string[] {
  return readdirSync(SKILLS_DIR).filter((name) => /^\d\d-gtm-/.test(name));
}

function skillFolders(): string[] {
  const home = homedir();
  const ofOneAgent = [process.env["CLAUDE_CONFIG_DIR"] || join(home, ".claude"), join(home, ".gemini", "antigravity"), join(home, ".codeium", "windsurf")];
  return [join(home, ".agents"), ...ofOneAgent.filter((folder) => existsSync(folder))].map((folder) => join(folder, "skills"));
}

function listMissing(folder: string): string[] {
  return existsSync(folder) ? [] : [folder, ...listMissing(dirname(folder))];
}

function realPath(path: string): string | null {
  return existsSync(path) ? realpathSync(path) : null;
}

function readLink(path: string): string | null {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(path) : null;
}

function isInside(folder: string, root: string): boolean {
  const [nearest = folder] = listMissing(folder).slice(-1).map((path) => dirname(path));
  return `${realPath(nearest) ?? nearest}${sep}`.startsWith(`${realPath(root) ?? root}${sep}`);
}

function linkSkills(connections: Connections, folder: string, root: string, report: Report): void {
  if (isInside(folder, root)) {
    report.left_alone.push(`${folder}: it is inside this repository, so nothing was written there`);
    return;
  }
  const missing = listMissing(folder);
  connections.folders.push(...missing);
  const steps = listSkills().map((name) => {
    const path = join(folder, name);
    const target = join(SKILLS_DIR, name);
    const isTaken = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
    const madeHere = isTaken && connections.links[path] !== undefined && connections.links[path] === readLink(path);
    return { path, target, step: skillLinkStep(isTaken, realPath(path) === realPath(target), madeHere) };
  });
  const toMake = steps.filter(({ step }) => step === "create" || step === "replace");
  for (const { path, target } of toMake) connections.links[path] = target;
  saveConnections(connections);
  mkdirSync(folder, { recursive: true });
  for (const { path, target, step } of toMake) {
    if (step === "replace") unlinkSync(path);
    symlinkSync(target, path);
    report.created.push(`${path} -> ${target}`);
  }
  for (const { path, step } of steps) {
    if (step === "keep") report.already_there.push(path);
    if (step === "leave") report.left_alone.push(`${path}: something else has this name`);
  }
}

function describeClaudeAdd(name: string, server: McpServerCommand): string[] {
  const env = Object.entries(server.env).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
  return ["mcp", "add", "--scope", "local", name, ...env, "--", server.command, ...server.args];
}

const CLAUDE_REMOVE = ["mcp", "remove", "--scope", "local", SERVER];

function addServer(servers: Record<string, string[]>, root: string, server: McpServerCommand, report: Report): void {
  const what = `MCP server ${SERVER} in Claude Code, for ${root} only`;
  const claude = findBinaryOnPath("claude", process.env);
  const line = describeClaudeAdd(SERVER, server);
  if (!claude) {
    report.left_alone.push("Claude Code: no claude command was found. Add the server by hand from the settings below");
    return;
  }
  const saved = servers[root];
  const same = saved !== undefined && JSON.stringify(saved) === JSON.stringify(line);
  const removed = saved !== undefined && !same ? run(claude, CLAUDE_REMOVE, root) : null;
  if (removed?.ok) delete servers[root];
  const { ok, text } = run(claude, line, root);
  if (ok) {
    servers[root] = line;
    report.created.push(what);
  } else if (!/already exists/i.test(text)) report.left_alone.push(`Claude Code did not take the server: ${text}`);
  else if (same) report.already_there.push(what);
  else if (removed && !removed.ok) report.left_alone.push(`Claude Code did not replace the server for ${root}: ${removed.text || text}`);
  else report.left_alone.push(`Claude Code already has a server ${SERVER} for ${root} that this did not make. To use this one, run claude ${CLAUDE_REMOVE.join(" ")} there, then connect again`);
}

async function connect(engine: AutoGtmEngine, repo: Repository, args: JsonObject): Promise<ToolResponse> {
  const op = "repo.connect";
  const before = readSetting(repo.root);
  const db = readNonEmptyString(args, "db") ?? process.env["AUTOGTM_DB"]?.trim();
  const named = fillInProject("gtm_setup", { client: "all", ...args, ...(db ? { db } : {}), op: "connect" }, () => before);
  const answer = await engine.execute("gtm_setup", named);
  if (!answer.ok) return { ...answer, op };
  const project = answer.project ?? resolveWorkspace(engine.db, {});
  if (!project) return errResponse("gtm_setup", op, 'There is no project yet. Make one with gtm setup init --name "My Product" --preset product, then run this again. Nothing was done');

  const { slug, homou_url } = project;
  const report: Report = { created: [], already_there: [], removed: [], left_alone: [] };
  const connections = readConnections();
  const servers = (connections.repos[repo.gitDir] ??= {});
  saveConnections(connections);
  const setting = `${SETTING} = ${slug} in ${join(repo.gitDir, "config")}`;
  if (before === slug) report.already_there.push(setting);
  else {
    const { ok, text } = run("git", ["config", "--local", SETTING, slug], repo.root);
    if (!ok) throw new Error(`git did not save the project: ${text}`);
    report.created.push(before ? `${setting}, instead of ${before}` : setting);
  }
  for (const folder of skillFolders()) linkSkills(connections, folder, repo.root, report);
  const client = readNonEmptyString(args, "client") ?? "all";
  if (client === "all" || client === "claude") addServer(servers, repo.root, describeAutogtmServer(db), report);
  saveConnections(connections);

  return {
    ...okResponse("gtm_setup", op, {
      repository: repo.root,
      ...report,
      next: "Commands you run in this repository are now for this project. Start with gtm setup today. The settings below are for the MCP servers that are not connected yet",
      settings: answer.data?.["targets"],
    }),
    project: { slug, homou_url },
  };
}

function removeServers(servers: Record<string, string[]>, report: Report): void {
  const claude = findBinaryOnPath("claude", process.env);
  for (const root of Object.keys(servers)) {
    const what = `MCP server ${SERVER} in Claude Code, for ${root}`;
    if (!existsSync(root)) {
      report.left_alone.push(`${what}: that folder is gone, so claude ${CLAUDE_REMOVE.join(" ")} could not be run there`);
      continue;
    }
    const { ok, text } = claude ? run(claude, CLAUDE_REMOVE, root) : { ok: false, text: "no claude command was found" };
    if (ok) report.removed.push(what);
    else report.left_alone.push(`${what}: ${text}. If it is still there, run claude ${CLAUDE_REMOVE.join(" ")} in that folder`);
  }
}

function removeLinks(connections: Connections, report: Report): void {
  const others = Object.keys(connections.repos);
  for (const [path, target] of Object.entries(connections.links)) {
    const isTaken = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
    if (canRemoveLink(true, readLink(path) === target, others.length > 0)) {
      unlinkSync(path);
      report.removed.push(path);
    } else if (isTaken) report.left_alone.push(`${path}: ${others.length > 0 ? `still needed by ${others.join(", ")}` : "somebody changed it since"}`);
  }
  if (others.length > 0) return;
  for (const folder of connections.folders) {
    if (!existsSync(folder) || readdirSync(folder).length > 0) continue;
    rmdirSync(folder);
    report.removed.push(folder);
  }
  connections.links = {};
  connections.folders = [];
}

function disconnect(gitDirs: readonly string[], connections: Connections): ToolResponse {
  const report: Report = { created: [], already_there: [], removed: [], left_alone: [] };
  for (const gitDir of gitDirs) {
    const slug = readSetting(gitDir);
    if (slug) {
      const { ok, text } = run("git", ["config", "--local", "--unset", SETTING], gitDir);
      (ok ? report.removed : report.left_alone).push(`${SETTING} = ${slug} in ${join(gitDir, "config")}${ok ? "" : `: ${text}`}`);
    }
    removeServers(connections.repos[gitDir] ?? {}, report);
    delete connections.repos[gitDir];
  }
  removeLinks(connections, report);
  saveConnections(connections);
  return okResponse("gtm_setup", "repo.disconnect", { removed: report.removed, left_alone: report.left_alone, kept: "Your projects and everything recorded in them" });
}

const FLAGS: Readonly<Record<string, readonly string[]>> = {
  connect: ["workspace_id", "workspace", "project_id", "client", "db"],
  status: ["db"],
  disconnect: ["all", "db"],
};

export async function runRepoOp(engine: AutoGtmEngine, op: string, args: JsonObject, cwd: string): Promise<ToolResponse> {
  const flags = FLAGS[op];
  if (!flags) return errResponse("gtm_setup", `repo.${op}`, `Unknown repo command "${op}"; expected connect, status or disconnect`);
  const unknown = Object.keys(args).filter((name) => !flags.includes(name));
  if (unknown.length > 0) return errResponse("gtm_setup", `repo.${op}`, `gtm repo ${op} does not know ${unknown.map((name) => `--${name.replaceAll("_", "-")}`).join(", ")}. Nothing was done`);
  if (op === "disconnect" && readBoolean(args, "all")) {
    const connections = readConnections();
    return disconnect(Object.keys(connections.repos), connections);
  }
  const repo = readRepository(cwd);
  if (!repo) return errResponse("gtm_setup", `repo.${op}`, "Run this inside the git repository of the product. Nothing was done");
  if (op === "connect") return connect(engine, repo, args);
  if (op === "disconnect") return disconnect([repo.gitDir], readConnections());
  const connections = readConnections();
  const slug = readSetting(repo.root);
  return okResponse("gtm_setup", "repo.status", {
    repository: repo.root,
    connected_to: slug || null,
    claude_code: Boolean(connections.repos[repo.gitDir]?.[repo.root]?.length),
    skills: skillFolders().map((folder) => ({
      folder,
      missing: listSkills().filter((name) => realPath(join(folder, name)) !== realPath(join(SKILLS_DIR, name))),
    })),
    ...(slug ? {} : { next: "Connect it with gtm repo connect --workspace-id <slug>" }),
  });
}
