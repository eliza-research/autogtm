// spec/engine/index.md, "Story: Configure composable project modules"
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { isJsonObject, readNonEmptyString } from "../core/json.ts";
import type { HomouApiResponse, SegmentRow, WorkspaceRow } from "../core/types.ts";
import { wait } from "../core/wait.ts";
import { parseWorkspaceModules, queryAll } from "../db/database.ts";
import { homouTokenRef, loadEncryptedSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "../tools/context.ts";
import { createHomouBridge } from "./bridge.ts";
import type { HomouBridge } from "./bridge.ts";
import { extractHomouList, mirrorPipelines, mirrorSegments } from "./mirror.ts";

export const DEFAULT_HOMOU_URL = "http://127.0.0.1:4747";
export const HOMOU_TOO_OLD =
  "it has no projects, no markets and no review queue other programs can add to. The Homou from its website (up to 1.1.3) does not have them yet; they are in github.com/tyleruenaka/homou/pull/1. Until then use gtm setup homou.connect, which keeps companies, contacts and deals in this Homou.";
const START_TIMEOUT_MS = 15_000;
const START_POLL_MS = 250;
export const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

export interface HomouDetectionResult {
  found: boolean;
  mode: "dir" | "bin" | "none";
  homouDir: string | null;
  serverEntry: string | null;
  binaryPath: string | null;
}

export interface HomouStatusReport {
  url: string;
  running: boolean;
  health: unknown;
  version: string | null;
  projectsCount: number;
  segmentsCount: number;
  mcpAvailable: boolean;
  warnings: string[];
  installation: HomouDetectionResult;
}

export interface HomouBootstrapOptions {
  homouUrl: string;
  homouToken?: string;
  tokenName?: string;
  client?: string;
  dbPath?: string;
}

export interface HomouBootstrapReport {
  workspaceId: string;
  workspaceSlug: string;
  homouUrl: string;
  homouProjectId: string;
  projectCreated: boolean;
  pipelinesSynced: number;
  segmentsSynced: number;
  tokenRef: string | null;
  tokenCreated: boolean;
  tokenPrefix: string | null;
  mcpSetup: Record<string, unknown>[];
}

export interface HomouStartOptions {
  port?: number;
  dataDir?: string;
  homouDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  spawnImpl?: typeof spawn;
}

export interface HomouStartReport {
  started: boolean;
  pid: number | null;
  port: number;
  url: string;
  dataDir: string | null;
  homouDir: string | null;
  command: string | null;
  note?: string;
  error?: string;
}

const TREG_MCP_URL = "https://treg.to/mcp/";
const TREG_NOTE =
  "treg is optional and runs elsewhere: it has the live data AutoGTM records (emails, keywords, rankings, backlinks, Search Console, Analytics). Sign in when the client asks. Where a client names the address of such a server otherwise than url, add https://treg.to/mcp/ in its MCP settings by hand.";

export interface McpServerCommand {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export function describeAutogtmServer(dbPath: string | undefined): McpServerCommand {
  const launcher = process.env["AUTOGTM_LAUNCHER"];
  return {
    ...(launcher ? { command: launcher, args: ["mcp"] } : { command: process.execPath, args: [join(REPO_ROOT, "apps", "cli", "src", "main.ts"), "mcp"] }),
    env: dbPath ? { AUTOGTM_DB: resolve(dbPath) } : {},
  };
}

export function buildDualMcpConnectTargets(
  requestedClient: string,
  dbPath: string | undefined,
  homouUrl: string | null,
  homouName = "homou",
): Record<string, unknown>[] {
  const targets =
    requestedClient === "all"
      ? ["claude", "codex", "cursor", "antigravity", "chatgpt"]
      : [requestedClient.toLowerCase()];
  const homou = detectHomouInstallation();
  const homouCommand = homou.homouDir
    ? { command: process.execPath, args: [join(homou.homouDir, "server", "mcp", "cli.ts"), "mcp"] }
    : { command: homou.binaryPath ?? "homou", args: ["mcp"] };
  const mcpServers = {
    ...(homouUrl ? { [homouName]: { ...homouCommand, env: { CRM_URL: homouUrl } } } : {}),
    autogtm: describeAutogtmServer(dbPath),
    treg: { type: "http", url: TREG_MCP_URL },
  };
  const pathByClient: Record<string, string> = {
    claude: "~/.claude.json",
    "claude-desktop": "~/Library/Application Support/Claude/claude_desktop_config.json",
    cursor: "~/.cursor/mcp.json",
    antigravity: "~/.gemini/antigravity/mcp_config.json",
    windsurf: "~/.codeium/windsurf/mcp_config.json",
  };

  return targets.map((client) => {
    if (client === "codex") {
      return {
        client,
        configPath: "~/.codex/config.toml",
        snippet: Object.entries(mcpServers)
          .map(([name, server]) => {
            if ("url" in server) return [`[mcp_servers.${name}]`, `url = ${JSON.stringify(server.url)}`].join("\n");
            const env = Object.entries(server.env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`);
            return [
              `[mcp_servers.${name}]`,
              `command = ${JSON.stringify(server.command)}`,
              `args = ${JSON.stringify(server.args)}`,
              ...(env.length > 0 ? [`env = { ${env.join(", ")} }`] : []),
            ].join("\n");
          })
          .join("\n\n"),
        mcpServers,
      };
    }
    if (client === "chatgpt") {
      return {
        client,
        transport: "streamable_http",
        endpoints: { ...(homouUrl ? { [homouName]: `${homouUrl}/api/mcp` } : {}), treg: TREG_MCP_URL },
        note: "ChatGPT needs an address it can reach over HTTP. Homou has one (Bearer hm_live_*). AutoGTM runs over stdio only.",
      };
    }
    return { client, configPath: pathByClient[client] ?? "~/.mcp.json", mcpServers, note: TREG_NOTE };
  });
}

function isValidHomouDir(candidate: string): string | null {
  const entry = join(candidate, "server", "index.ts");
  if (existsSync(entry)) {
    return entry;
  }
  return null;
}

export function findBinaryOnPath(binaryName: string, env: NodeJS.ProcessEnv): string | null {
  const pathVal = env["PATH"] ?? "";
  for (const segment of pathVal.split(delimiter)) {
    if (!segment) continue;
    const candidate = join(segment, binaryName);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function detectHomouInstallation(options?: {
  homouDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}): HomouDetectionResult {
  const env = options?.env ?? process.env;
  const givenDir = options?.homouDir?.trim() || env["HOMOU_DIR"]?.trim();
  const dirCandidates = givenDir
    ? [resolve(givenDir)]
    : [resolve(options?.cwd ?? process.cwd(), "..", "homou"), resolve(dirname(REPO_ROOT), "homou")];

  for (const dir of dirCandidates) {
    const serverEntry = isValidHomouDir(dir);
    if (serverEntry) {
      return {
        found: true,
        mode: "dir",
        homouDir: dir,
        serverEntry,
        binaryPath: findBinaryOnPath("homou", env),
      };
    }
  }

  const binaryPath = givenDir ? null : findBinaryOnPath("homou", env);
  if (binaryPath) {
    return {
      found: true,
      mode: "bin",
      homouDir: null,
      serverEntry: null,
      binaryPath,
    };
  }

  return {
    found: false,
    mode: "none",
    homouDir: null,
    serverEntry: null,
    binaryPath: null,
  };
}

export async function describeHomouSync(bridge: HomouBridge): Promise<{ cloudflareProjectId: string | null; warnings: string[] }> {
  const read = async (about: string, page: Promise<HomouApiResponse>) => {
    const { ok, status, data } = await page;
    return { about, answer: ok && isJsonObject(data) ? data : null, isMissing: status === 404 };
  };
  const pages = await Promise.all([
    read("Cloudflare", bridge.getCloudflareSyncStatus()),
    read("Supabase", bridge.getSupabaseStatus()),
    read("a copy online", bridge.getHostStatus()),
  ]);
  const [cloudflare, supabase, host] = pages.map((page) => page.answer);
  const isSilent = pages.every((page) => !page.answer);
  const unread = pages.filter((page) => !page.answer && (isSilent || !page.isMissing)).map((page) => page.about);
  const supabaseProject = isJsonObject(supabase?.["project"]) ? supabase["project"] : null;
  return {
    cloudflareProjectId: cloudflare?.["configured"] === true ? (readNonEmptyString(cloudflare, "projectId") ?? null) : null,
    warnings: [
      ...(unread.length > 0
        ? [`AutoGTM could not check whether this Homou uploads its data. No answer about ${unread.join(", ")}. Look in Homou under Settings`]
        : []),
      ...(cloudflare?.["configured"] === true
        ? [
            `Homou's own Cloudflare sync is on. It uploads everything in that Homou, every project, to ${readNonEmptyString(cloudflare, "url") ?? "its server"}. An older AutoGTM switched it on during bootstrap, share or join. Switch it off in Homou under Settings, Team sync, Disconnect, unless you want that.`,
          ]
        : []),
      ...(supabaseProject
        ? [
            `Homou's sync with Supabase is on. It uploads everything in that Homou, every project, to the Supabase project "${readNonEmptyString(supabaseProject, "name") ?? "without a name"}". Switch it off in Homou under Settings, Connections, unless you want that.`,
          ]
        : []),
      ...(host && host["online"] !== true && (readNonEmptyString(host, "phase") ?? "here") !== "here"
        ? [
            `That Homou runs online or is moving there, with everything in it, every project: ${readNonEmptyString(host, "address") ?? "its address is not known yet"}. Bring it back in Homou under Settings, Connections, unless you want that.`,
          ]
        : []),
    ],
  };
}

export async function getHomouStatus(options?: {
  homouUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  homouDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<HomouStatusReport> {
  const url = options?.homouUrl?.trim() || process.env["AUTOGTM_HOMOU_URL"]?.trim() || DEFAULT_HOMOU_URL;
  const installation = detectHomouInstallation({
    ...(options?.homouDir ? { homouDir: options.homouDir } : {}),
    ...(options?.cwd ? { cwd: options.cwd } : {}),
    ...(options?.env ? { env: options.env } : {}),
  });
  const bridge = createHomouBridge({
    baseUrl: url,
    ...(options?.token ? { token: options.token } : {}),
    ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });

  const healthRes = await bridge.getHealth();
  if (!healthRes.ok) {
    return {
      url: bridge.baseUrl,
      running: false,
      health: healthRes.error ?? null,
      version: null,
      projectsCount: 0,
      segmentsCount: 0,
      mcpAvailable: false,
      warnings: [],
      installation,
    };
  }

  const [projectsRes, segmentsRes, ownSync, mcpRes] = await Promise.all([
    bridge.listProjects(),
    bridge.listSegments({ includeIgnored: true }),
    describeHomouSync(bridge),
    bridge.request({
      method: "POST",
      path: "/mcp",
      body: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    }),
  ]);

  const version = isJsonObject(healthRes.data)
    ? (readNonEmptyString(healthRes.data, "version") ?? readNonEmptyString(healthRes.data, "app") ?? null)
    : null;

  return {
    url: bridge.baseUrl,
    running: true,
    health: healthRes.data ?? null,
    version,
    projectsCount: projectsRes.ok ? extractHomouList(projectsRes.data, "projects").length : 0,
    segmentsCount: segmentsRes.ok ? extractHomouList(segmentsRes.data, "segments").length : 0,
    mcpAvailable: mcpRes.ok,
    warnings: [...(projectsRes.status === 404 ? [`This Homou is too old for AutoGTM: ${HOMOU_TOO_OLD}`] : []), ...ownSync.warnings],
    installation,
  };
}

type LinkedProject = Pick<WorkspaceRow, "slug"> & Partial<Pick<WorkspaceRow, "homou_project_id">>;

export function findHomouProject(listed: HomouApiResponse, ws: LinkedProject): string | undefined {
  const matched = extractHomouList(listed.data, "projects").find(
    (p) =>
      (ws.homou_project_id && readNonEmptyString(p, "id") === ws.homou_project_id) ||
      readNonEmptyString(p, "slug") === ws.slug,
  );
  return matched && readNonEmptyString(matched, "id");
}

export async function ensureHomouProject(
  bridge: HomouBridge,
  ws: LinkedProject & Pick<WorkspaceRow, "name" | "domain">,
): Promise<{ projectId: string; created: boolean } | { error: string }> {
  const existingRes = await bridge.listProjects();
  if (existingRes.status === 404) return { error: `Homou at ${bridge.baseUrl} is too old: ${HOMOU_TOO_OLD}` };
  if (!existingRes.ok) return { error: existingRes.error ?? `Homou HTTP ${existingRes.status}` };
  const matchedId = findHomouProject(existingRes, ws);
  if (matchedId) return { projectId: matchedId, created: false };
  const createRes = await bridge.createProject({
    slug: ws.slug,
    name: ws.name,
    ...(ws.domain ? { domain: ws.domain } : {}),
    status: "active",
  });
  const createdId = createRes.ok && isJsonObject(createRes.data) ? readNonEmptyString(createRes.data, "id") : undefined;
  return createdId
    ? { projectId: createdId, created: true }
    : { error: `Homou did not create the project "${ws.slug}": ${createRes.error ?? "it returned no id"}` };
}

export async function bootstrapHomouWorkspace(
  ctx: EngineContext,
  ws: WorkspaceRow,
  options: HomouBootstrapOptions,
): Promise<{ ok: true; report: HomouBootstrapReport } | { ok: false; error: string }> {
  const { homouUrl } = options;
  const savedRef = homouUrl === ws.homou_url && ws.homou_token_ref ? ws.homou_token_ref : homouTokenRef(ws.id, homouUrl);
  const savedToken = loadEncryptedSecret(savedRef, ctx.secretsPath);
  const existingToken = options.homouToken?.trim() || savedToken;

  const bridge = createHomouBridge({
    baseUrl: homouUrl,
    ...(existingToken ? { token: existingToken } : {}),
    fetchImpl: ctx.fetchImpl,
  });

  const health = await bridge.getHealth();
  if (!health.ok) {
    return {
      ok: false,
      error: `Homou is not reachable at ${bridge.baseUrl} (${health.error ?? `HTTP ${health.status}`}). Start Homou first via: gtm homou start`,
    };
  }

  const projectResult = await ensureHomouProject(bridge, ws);
  if ("error" in projectResult) return { ok: false, error: projectResult.error };
  const homouProjectId = projectResult.projectId;
  const modules = parseWorkspaceModules(ws.modules_json);
  const pipelines = await mirrorPipelines(bridge, ctx.db, ws.id, homouProjectId, modules.pipelines);
  const segments = await mirrorSegments(
    bridge,
    ctx.db,
    ws.id,
    homouProjectId,
    queryAll<SegmentRow>(
      ctx.db,
      "SELECT * FROM segments WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at ASC",
      ws.id,
    ),
  );

  let tokenRef = savedToken ? savedRef : null;
  let tokenCreated = false;
  let tokenPrefix: string | null = existingToken ? existingToken.slice(0, 14) : null;
  if (options.homouToken?.trim()) {
    tokenRef = homouTokenRef(ws.id, bridge.baseUrl);
    saveEncryptedSecret(tokenRef, options.homouToken.trim(), ctx.secretsPath);
    tokenPrefix = options.homouToken.trim().slice(0, 14);
  } else if (!existingToken) {
    const tokenRes = await bridge.createToken({
      name: options.tokenName ?? `autogtm:${ws.slug}`,
      outboundMode: "always_ask",
    });
    if (tokenRes.ok && isJsonObject(tokenRes.data)) {
      const createdToken = readNonEmptyString(tokenRes.data, "token");
      if (createdToken) {
        tokenRef = homouTokenRef(ws.id, bridge.baseUrl);
        saveEncryptedSecret(tokenRef, createdToken, ctx.secretsPath);
        tokenCreated = true;
        tokenPrefix = readNonEmptyString(tokenRes.data, "prefix") ?? createdToken.slice(0, 14);
      }
    }
  }

  ctx.db
    .prepare(
      "UPDATE workspaces SET homou_url = ?, homou_project_id = ?, homou_token_ref = ?, updated_at = ? WHERE id = ?",
    )
    .run(bridge.baseUrl, homouProjectId, tokenRef, Date.now(), ws.id);

  return {
    ok: true,
    report: {
      workspaceId: ws.id,
      workspaceSlug: ws.slug,
      homouUrl: bridge.baseUrl,
      homouProjectId,
      projectCreated: projectResult.created,
      pipelinesSynced: pipelines.size,
      segmentsSynced: segments.size,
      tokenRef,
      tokenCreated,
      tokenPrefix,
      mcpSetup: buildDualMcpConnectTargets(options.client ?? "all", options.dbPath, bridge.baseUrl, `homou-${ws.slug}`),
    },
  };
}

export async function startHomouServer(options: HomouStartOptions = {}): Promise<HomouStartReport> {
  const port = options.port ?? 4747;
  const dataDir = options.dataDir ? resolve(options.dataDir) : join(homedir(), ".homou", "default");
  const url = `http://127.0.0.1:${port}`;
  const env = options.env ?? process.env;
  const detected = detectHomouInstallation({
    ...(options.homouDir ? { homouDir: options.homouDir } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    env,
  });
  const report = { pid: null, port, url, dataDir, homouDir: detected.homouDir, command: null };
  if (!detected.homouDir || !detected.serverEntry) {
    return {
      ...report,
      started: false,
      error:
        "Homou's code was not found. Clone github.com/tyleruenaka/homou next to this folder (../homou) and run npm install in it, or set HOMOU_DIR=/path/to/homou. A Homou app that is already open needs no start: use homou status --homou-url http://127.0.0.1:4747.",
    };
  }
  const bridge = createHomouBridge({ baseUrl: url, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  if ((await bridge.getHealth()).ok) {
    const note = `A Homou is already running at ${url}. Its data folder is not known, and ${dataDir} was not opened. For a Homou with that folder, stop the running one or choose another --port`;
    return { ...report, started: true, dataDir: null, note };
  }

  mkdirSync(dataDir, { recursive: true });
  const child = (options.spawnImpl ?? spawn)(process.execPath, [detected.serverEntry], {
    cwd: detected.homouDir,
    env: { ...env, CRM_PORT: String(port), CRM_DATA_DIR: dataDir },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  const started = { ...report, pid: child.pid ?? null, command: `${process.execPath} ${detected.serverEntry}` };
  for (let waitedMs = 0; waitedMs < START_TIMEOUT_MS && child.exitCode === null; waitedMs += START_POLL_MS) {
    if ((await bridge.getHealth()).ok) return { ...started, started: true };
    await wait(START_POLL_MS);
  }
  return {
    ...started,
    started: false,
    error:
      child.exitCode === null
        ? `Homou was started but does not answer at ${url}/api/health yet`
        : `Homou stopped right away with exit code ${child.exitCode}. Run the command yourself to see why.`,
  };
}
