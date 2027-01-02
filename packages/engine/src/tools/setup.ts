// spec/engine/index.md, "Story: Configure composable project modules"
import { canToggleModule, isCoreModule, isResearchKind, moduleActive, waitsToBePromoted } from "../../gen/engine.ts";
import { normalizeDomain, parseJsonObject, readNonEmptyString, readNumber, readObject, readString, readStringArray, slugify } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { CORE_MODULES, DEFAULT_SYNC_URL, MODULE_PRESETS, OPTIONAL_MODULES } from "../core/types.ts";
import type {
  OptionalModule,
  PipelineDefinition,
  PipelineStatus,
  SuppressionRow,
  ToolResponse,
  WorkspaceModulesConfig,
  WorkspaceRow,
} from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import {
  createWorkspace,
  DEFAULT_PIPELINE_STAGES,
  defaultModulesConfig,
  inTransaction,
  parseSafetyConfig,
  parseWorkspaceModules,
  queryAll,
  queryOne,
  requireWorkspace,
} from "../db/database.ts";
import { applyStops } from "../db/suppressions.ts";
import { createHomouBridge } from "../homou/bridge.ts";
import { bootstrapHomouWorkspace, buildDualMcpConnectTargets, DEFAULT_HOMOU_URL, describeHomouSync, findHomouProject, getHomouStatus } from "../homou/launcher.ts";
import { forgetDelivery } from "../homou/stops.ts";
import { homouTokenRef, loadEncryptedSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import { addGroundwork, addInfluencerCards, runBoardOp, summarizeBoard } from "./board.ts";
import type { EngineContext } from "./context.ts";
import { describeCover, errResponse, listSome, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { catchUpWithHomou } from "./stops.ts";
import { summarizeInfluencers } from "./influencer.ts";
import { loadResearch } from "./research.ts";
import { holdOutdated, pressSkip, readAnswers } from "./review.ts";
import { summarizeSearch } from "./seo.ts";
import { listThreads } from "./threads.ts";

function applyPreset(modules: WorkspaceModulesConfig, presetKey: string): boolean {
  const preset = MODULE_PRESETS[presetKey];
  if (!preset) return false;
  for (const name of OPTIONAL_MODULES) {
    if (name !== "sync") modules.enabled[name] = preset.enabled.includes(name);
  }
  modules.labels = { ...preset.labels };
  modules.pipelines = preset.pipelines.map((pipeline) => ({ ...pipeline, stages: [...pipeline.stages] }));
  return true;
}

function saveModules(ctx: EngineContext, ws: WorkspaceRow, modules: WorkspaceModulesConfig): void {
  ctx.db
    .prepare("UPDATE workspaces SET modules_json = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(modules), Date.now(), ws.id);
}

function handlePipelineOps(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  if (op === "pipeline.upsert") {
    const rawName = readNonEmptyString(args, "name");
    const rawSlug = readNonEmptyString(args, "slug") ?? readNonEmptyString(args, "pipeline_slug");
    if (!rawName && !rawSlug) {
      return errResponse("gtm_setup", op, "pipeline.upsert requires slug or name");
    }
    const slug = slugify(rawSlug ?? rawName ?? "default");
    const modules = parseWorkspaceModules(ws.modules_json);
    const existingIdx = modules.pipelines.findIndex((p) => p.slug === slug);
    const existing = existingIdx >= 0 ? modules.pipelines[existingIdx] : undefined;

    const rawStatus = readNonEmptyString(args, "status");
    if (rawStatus && rawStatus !== "active" && rawStatus !== "paused") {
      return errResponse("gtm_setup", op, `Invalid pipeline status "${rawStatus}"; expected "active" or "paused"`);
    }
    const status: PipelineStatus =
      rawStatus === "paused" ? "paused" : rawStatus === "active" ? "active" : (existing?.status ?? "active");

    const name = rawName ?? existing?.name ?? slug;
    const goal = readNonEmptyString(args, "goal") ?? existing?.goal;
    const stagesArr = readStringArray(args, "stages");
    const stagesCsv = readNonEmptyString(args, "stages");
    const parsedStages =
      stagesArr.length > 0
        ? stagesArr
        : stagesCsv
          ? stagesCsv
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
          : existing?.stages ?? [...DEFAULT_PIPELINE_STAGES];

    const nextPipeline: PipelineDefinition = {
      slug,
      name,
      status,
      ...(goal ? { goal } : {}),
      stages: parsedStages,
    };

    const nextPipelines = [...modules.pipelines];
    if (existingIdx >= 0) {
      nextPipelines[existingIdx] = nextPipeline;
    } else {
      nextPipelines.push(nextPipeline);
    }
    modules.pipelines = nextPipelines;
    if (modules.pipelines.length > 1) {
      modules.enabled.multi_pipeline = true;
    }
    saveModules(ctx, ws, modules);
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      created: existingIdx < 0,
      pipeline: nextPipeline,
      pipelines: modules.pipelines,
    });
  }

  if (op === "pipeline.set_status") {
    const slug = readNonEmptyString(args, "slug") ?? readNonEmptyString(args, "pipeline_slug");
    const status = readNonEmptyString(args, "status");
    if (!slug || !status) {
      return errResponse("gtm_setup", op, "pipeline.set_status requires slug and status");
    }
    if (status !== "active" && status !== "paused") {
      return errResponse("gtm_setup", op, `Invalid pipeline status "${status}"; expected "active" or "paused"`);
    }
    const modules = parseWorkspaceModules(ws.modules_json);
    const idx = modules.pipelines.findIndex((p) => p.slug === slug);
    const target = idx >= 0 ? modules.pipelines[idx] : undefined;
    if (!target) {
      return errResponse("gtm_setup", op, `Pipeline "${slug}" not found`);
    }
    const updated: PipelineDefinition = { ...target, status };
    modules.pipelines = modules.pipelines.map((p, i) => (i === idx ? updated : p));
    saveModules(ctx, ws, modules);
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      pipeline: updated,
      pipelines: modules.pipelines,
    });
  }

  const statusFilter = readNonEmptyString(args, "status");
  const modules = parseWorkspaceModules(ws.modules_json);
  const pipelines = statusFilter ? modules.pipelines.filter((p) => p.status === statusFilter) : modules.pipelines;
  return okResponse("gtm_setup", op, {
    workspace_id: ws.id,
    pipelines,
  });
}

function changeSettings(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  if (op === "budget.set") {
    const budgetCapCents = readNumber(args, "budget_cap_cents");
    if (budgetCapCents === undefined || budgetCapCents < 0) {
      return errResponse("gtm_setup", op, "budget.set requires budget_cap_cents (0 or more)");
    }
    const safety = { ...parseSafetyConfig(ws.safety_json), budgetCapCents: Math.trunc(budgetCapCents) };
    ctx.db
      .prepare("UPDATE workspaces SET safety_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(safety), Date.now(), ws.id);
    return okResponse("gtm_setup", op, { workspace_id: ws.id, safety });
  }

  if (op === "footer.set") {
    const postalAddress = readNonEmptyString(args, "postal_address");
    if (!postalAddress) return errResponse("gtm_setup", op, "footer.set requires postal_address, the sender's postal address as it stands at the end of an email");
    ctx.db
      .prepare("UPDATE workspaces SET brief_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify({ ...parseJsonObject(ws.brief_json), postal_address: postalAddress }), Date.now(), ws.id);
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      postal_address: postalAddress,
      note: "From now on a cold email is drafted and staged only with this address and a line that says how to opt out. One that waits without them is taken back at the next today",
    });
  }

  if (op === "modules.enable" || op === "modules.disable") {
    const modName = readNonEmptyString(args, "module") ?? "";
    if (isCoreModule(modName)) {
      return errResponse("gtm_setup", op, `Core module "${modName}" is always active and cannot be toggled`);
    }
    if (!canToggleModule(modName)) {
      return errResponse("gtm_setup", op, `Unknown optional module "${modName}"`);
    }
    const enable = op === "modules.enable";
    const modules = parseWorkspaceModules(ws.modules_json);
    modules.enabled[modName as OptionalModule] = enable;
    saveModules(ctx, ws, modules);
    const cards = enable && modName === "influencers" ? addInfluencerCards(ctx, ws.id) : [];
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      module: modName,
      active: moduleActive(modName, enable),
      modules,
      ...(cards.length > 0 ? { boardCardsAdded: cards } : {}),
    });
  }

  if (op === "preset.apply") {
    const presetKey = readNonEmptyString(args, "preset") ?? "";
    const modules = parseWorkspaceModules(ws.modules_json);
    if (!applyPreset(modules, presetKey)) {
      return errResponse("gtm_setup", op, `Unknown preset "${presetKey}"`, { availablePresets: Object.keys(MODULE_PRESETS) });
    }
    saveModules(ctx, ws, modules);
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      preset: presetKey,
      modules,
    });
  }

  if (op === "pipeline.upsert" || op === "pipeline.set_status" || op === "pipeline.list") {
    return handlePipelineOps(ctx, ws, op, args);
  }

  return errResponse("gtm_setup", op, `Unsupported gtm_setup op "${op}"`);
}

async function handleTodayStatus(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
  const modules = parseWorkspaceModules(ws.modules_json);
  const safety = parseSafetyConfig(ws.safety_json);
  const brief = parseJsonObject(ws.brief_json);
  const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
  const count = (table: string, condition: string, ...params: string[]) =>
    queryOne<{ c: number }>(ctx.db, `SELECT COUNT(*) as c FROM ${table} WHERE ${condition}`, ...params)?.c ?? 0;
  const inPipeline = (table: string, condition: string) =>
    count(
      table,
      `workspace_id = ? AND deleted_at IS NULL AND ${condition}${pipelineSlug ? " AND pipeline_slug = ?" : ""}`,
      ws.id,
      ...(pipelineSlug ? [pipelineSlug] : []),
    );

  const bridge = resolveHomouBridge(ctx, ws);
  const liveToday = await bridge?.getToday();
  const homouConnected = liveToday?.ok ?? false;
  applyStops(ctx.db);
  const failed = homouConnected ? await readAnswers(ctx, ws.id) : [];
  const outdated = holdOutdated(ctx).filter(({ draft }) => draft.workspace_id === ws.id);
  const caughtUp = bridge && homouConnected ? await catchUpWithHomou(ctx, [{ workspaceId: ws.id, bridge }]) : undefined;
  const ownSync = bridge && homouConnected ? await describeHomouSync(bridge) : null;
  const oldStops = queryAll<Pick<SuppressionRow, "value_hint">>(
    ctx.db,
    "SELECT value_hint FROM suppressions WHERE old_code <> 0 AND created_by NOT LIKE 'sync%' ORDER BY created_at",
  ).map((stop) => stop.value_hint ?? "no hint");
  const threads = listThreads(ctx, ws.id);
  const unread = threads.filter((thread) => thread["check_stop"] === true).map((thread) => readString(thread, "thread_key") ?? "");
  const warnings = [
    ...(ownSync?.warnings ?? []),
    ...(caughtUp && !caughtUp.homouUpToDate ? ["Homou did not take every STOP, or did not say who asked for no contact there"] : []),
    ...(caughtUp && caughtUp.stoppedInHomou > 0
      ? [`New contacts with do not disturb in Homou: ${caughtUp.stoppedInHomou}. They are stopped here too, on every channel, and drafts to them are on hold`]
      : []),
    ...(unread.length > 0
      ? [`Replies that may come from somebody under 18 or may be a STOP and wait to be read: ${unread.length} (${listSome(unread)}). Nothing can be drafted to these people until then`]
      : []),
    ...(failed.length > 0 ? [`Texts that got a yes but that Homou could not send: ${failed.length} (${listSome(failed)})`] : []),
    ...(outdated.length > 0
      ? [`Texts put on hold, because something changed after they were staged: ${outdated.length} (${listSome([...new Set(outdated.flatMap(({ reasons }) => reasons))])})`]
      : []),
    ...(caughtUp && caughtUp.stillInHomou > caughtUp.cards.length ? [`${caughtUp.stillInHomou - caughtUp.cards.length} outdated texts still wait in a Homou review queue`] : []),
    ...(caughtUp && caughtUp.cards.length > 0 ? [pressSkip(caughtUp.cards)] : []),
    ...(oldStops.length > 0
      ? [
          `STOPs from an older version that are known as codes only: ${oldStops.length} (${listSome(oldStops)}). They hold in the usual spellings. Add each again with gtm_inbox stop.add, then every spelling counts and this line goes away`,
        ]
      : []),
  ];

  const pendingDrafts = inPipeline("outreach_drafts", `status = 'pending_approval' AND (expires_at IS NULL OR expires_at > ${Date.now()})`);
  const stagedDrafts = inPipeline("outreach_drafts", "status = 'staged'");
  const blockedDrafts = inPipeline("outreach_drafts", "lint_status = 'blocked' AND status <> 'sent'");
  const signals = queryAll<{ kind: string; status: string }>(
    ctx.db,
    `SELECT kind, status FROM signals WHERE workspace_id = ? AND deleted_at IS NULL${pipelineSlug ? " AND pipeline_slug = ?" : ""}`,
    ws.id,
    ...(pipelineSlug ? [pipelineSlug] : []),
  );
  const newSignals = signals.filter(({ kind, status }) => waitsToBePromoted(kind, status)).length;
  const demandResearch = signals.filter(({ kind, status }) => isResearchKind(kind) && status !== "dismissed").length;
  const linkedEntries = count("entity_links", "workspace_id = ? AND local_kind = 'entry'", ws.id);
  const hotReplies = threads.filter((thread) => thread["thread_status"] === "hot").length;
  const suppressions = count("suppressions", "alias_of IS NULL");

  const summaryLine = `${pendingDrafts + stagedDrafts} drafts await OK · ${hotReplies} hot replies · ${linkedEntries} tracked deals · ${newSignals} new signals`;
  const plays: readonly [number, string][] = [
    [unread.length, `Read the replies that may come from somebody under 18 or may be a STOP first (${unread.length}), then gtm_inbox stop.add or reply.read`],
    [hotReplies, "Triage hot inbox replies first via gtm_inbox / homou_inbox"],
    [stagedDrafts, `A person has to answer the texts that wait in Homou under For review: ${stagedDrafts}`],
    [pendingDrafts, "Stage pending drafts with gtm_outreach draft.stage_homou, then a person says yes in Homou's For review"],
    [newSignals, "Promote fresh high-intent signals via gtm_signals"],
  ];
  const search = modules.enabled.seo ? summarizeSearch(ctx, ws) : null;
  const searchPlay = search && search.pagesAwaitingYes + search.pagesToIndex > 0 ? search.nextAction : null;
  const personas = modules.enabled.influencers ? summarizeInfluencers(ctx, ws) : null;
  const personaPlay = personas && personas.piecesAwaitingYes + personas.piecesToPost > 0 ? personas.nextAction : null;
  const board = summarizeBoard(ctx, ws.id);
  const prospecting = "Source or enrich target accounts via gtm_crm / gtm_enrich";
  const groundwork = `Do the next groundwork card on the board first: ${board.next ?? ""}. ${board.todo + board.doing} are open, see gtm_setup board.show. ${prospecting} after that`;
  const nextAction = plays.find(([waiting]) => waiting > 0)?.[1] ?? searchPlay ?? personaPlay ?? (board.next ? groundwork : prospecting);

  return okResponse("gtm_setup", op, {
    workspace: {
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      domain: ws.domain,
      homou_url: ws.homou_url,
      homou_project_id: ws.homou_project_id,
      sync_mode: ws.sync_mode,
      sync_url: ws.sync_url,
    },
    pipeline_slug: pipelineSlug ?? null,
    brief,
    coreModules: [...CORE_MODULES],
    modules,
    safety,
    homou: {
      configured: bridge !== null,
      connected: homouConnected,
      covers: describeCover(),
      today: homouConnected ? (liveToday?.data ?? null) : null,
    },
    warnings,
    summaryLine,
    nextAction,
    board,
    counts: {
      pendingDrafts,
      stagedDrafts,
      blockedDrafts,
      possibleStops: unread.length,
      hotReplies,
      linkedEntries,
      newSignals,
      demandResearch,
      suppressions,
      ...(search ? { pagesAwaitingYes: search.pagesAwaitingYes, pagesToIndex: search.pagesToIndex } : {}),
      ...(personas ? { piecesAwaitingYes: personas.piecesAwaitingYes, piecesToPost: personas.piecesToPost } : {}),
    },
  });
}

function chooseHomouUrl(args: JsonObject, saved?: string | null): string {
  const url = readNonEmptyString(args, "homou_url") ?? readNonEmptyString(args, "url") ?? saved ?? process.env["AUTOGTM_HOMOU_URL"]?.trim();
  if (!url) throw new Error("Say which Homou this project belongs to: homou_url is its address, for example http://127.0.0.1:4747. Nothing was done");
  return url;
}

function ensureWorkspaceForBootstrap(ctx: EngineContext, args: JsonObject): WorkspaceRow | undefined {
  const rawRef =
    readNonEmptyString(args, "workspace_id") ??
    readNonEmptyString(args, "slug") ??
    readNonEmptyString(args, "project_name") ??
    readNonEmptyString(args, "name");
  if (!rawRef) return resolveWorkspace(ctx.db, args);
  const slug = slugify(rawRef);
  const existing = resolveWorkspace(ctx.db, { workspace_id: rawRef }) ?? resolveWorkspace(ctx.db, { workspace_id: slug });
  if (existing) return existing;
  const name = readNonEmptyString(args, "project_name") ?? readNonEmptyString(args, "name") ?? rawRef;
  const modules = defaultModulesConfig();
  applyPreset(modules, readNonEmptyString(args, "preset") ?? "product");
  return inTransaction(ctx.db, () => {
    const created = createWorkspace(ctx.db, {
      id: createUlid(),
      slug,
      name,
      homou_url: chooseHomouUrl(args),
      modules,
      sync_mode: "local",
      sync_url: DEFAULT_SYNC_URL,
    });
    addGroundwork(ctx, created.id);
    return created;
  });
}

async function deliverEverything(ctx: EngineContext, workspaceId: string): Promise<{ stopsDelivered: boolean }> {
  const bridge = resolveHomouBridge(ctx, requireWorkspace(ctx.db, workspaceId));
  if (!bridge) return { stopsDelivered: false };
  forgetDelivery(ctx.db, bridge.baseUrl);
  return { stopsDelivered: (await catchUpWithHomou(ctx, [{ workspaceId, bridge }])).homouUpToDate };
}

export async function runSetupTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "status";

  if (op === "list") {
    const workspaces = queryAll<WorkspaceRow>(
      ctx.db,
      "SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY updated_at DESC",
    );
    return okResponse("gtm_setup", op, {
      workspaces: workspaces.map((ws) => ({
        id: ws.id,
        slug: ws.slug,
        name: ws.name,
        domain: ws.domain,
        homou_url: ws.homou_url,
        homou_project_id: ws.homou_project_id,
        sync_mode: ws.sync_mode,
        sync_url: ws.sync_url,
        modules: parseWorkspaceModules(ws.modules_json),
        safety: parseSafetyConfig(ws.safety_json),
      })),
    });
  }

  if (op === "init") {
    const name = readNonEmptyString(args, "name") ?? "Untitled GTM Project";
    const slug = slugify(readNonEmptyString(args, "slug") ?? name);
    const domain = normalizeDomain(readString(args, "domain"));
    const presetKey = readNonEmptyString(args, "preset");
    const existing = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE slug = ? AND deleted_at IS NULL", slug);
    if (existing) {
      return okResponse("gtm_setup", op, {
        created: false,
        workspace: existing,
        modules: parseWorkspaceModules(existing.modules_json),
        safety: parseSafetyConfig(existing.safety_json),
      });
    }

    const modules = defaultModulesConfig();
    if (presetKey && !applyPreset(modules, presetKey)) {
      return errResponse("gtm_setup", op, `Unknown preset "${presetKey}"`, { availablePresets: Object.keys(MODULE_PRESETS) });
    }
    const id = readNonEmptyString(args, "id") ?? createUlid();
    const homouToken = readNonEmptyString(args, "homou_token");
    const tokenRef = homouTokenRef(id, readNonEmptyString(args, "homou_url"));
    const workspace = inTransaction(ctx.db, () => {
      const created = createWorkspace(ctx.db, {
        id,
        slug,
        name,
        domain,
        homou_url: readNonEmptyString(args, "homou_url") ?? null,
        homou_token_ref: homouToken ? tokenRef : null,
        brief_json: JSON.stringify(readObject(args, "brief")),
        modules,
        sync_mode: "local",
        sync_url: DEFAULT_SYNC_URL,
      });
      if (homouToken) saveEncryptedSecret(tokenRef, homouToken, ctx.secretsPath);
      addGroundwork(ctx, created.id);
      return created;
    });
    return okResponse("gtm_setup", op, {
      created: true,
      workspace,
      board: summarizeBoard(ctx, workspace.id),
      modules,
      safety: parseSafetyConfig(workspace.safety_json),
      coreModules: [...CORE_MODULES],
    });
  }

  if (op === "connect") {
    const requested = readNonEmptyString(args, "client") ?? "all";
    const dbPath = readNonEmptyString(args, "db");
    const project = resolveWorkspace(ctx.db, args);
    if (!project && resolveWorkspace(ctx.db, {})) return errResponse("gtm_setup", op, "Workspace not found");
    const homouUrl = readNonEmptyString(args, "homou_url") ?? (project ? project.homou_url : DEFAULT_HOMOU_URL);
    return okResponse("gtm_setup", op, {
      homou_url: homouUrl,
      targets: buildDualMcpConnectTargets(requested, dbPath, homouUrl, project && project.homou_url === homouUrl ? `homou-${project.slug}` : "homou"),
      ...(homouUrl ? {} : { note: "This project has no Homou yet, so its settings are left out. Connect one with gtm_setup homou.connect and homou_url, then print them again" }),
    });
  }

  if (op === "homou.status") {
    const wsOpt = resolveWorkspace(ctx.db, args);
    if (!wsOpt && readNonEmptyString(args, "workspace_id")) return errResponse("gtm_setup", op, "Workspace not found");
    const homouUrl = wsOpt ? chooseHomouUrl(args, wsOpt.homou_url) : (readNonEmptyString(args, "homou_url") ?? readNonEmptyString(args, "url"));
    const homouDir = readNonEmptyString(args, "homou_dir");
    const status = await getHomouStatus({
      ...(homouUrl ? { homouUrl } : {}),
      ...(homouDir ? { homouDir } : {}),
      fetchImpl: ctx.fetchImpl,
    });
    return okResponse("gtm_setup", op, { ...status });
  }

  if (op === "homou.bootstrap") {
    const bootWs = ensureWorkspaceForBootstrap(ctx, args);
    if (!bootWs) {
      return errResponse("gtm_setup", op, "No workspace found; pass --workspace-id <slug> or run gtm_setup init first");
    }
    const homouToken = readNonEmptyString(args, "homou_token") ?? readNonEmptyString(args, "token");
    const tokenName = readNonEmptyString(args, "token_name");
    const client = readNonEmptyString(args, "client");
    const dbPath = readNonEmptyString(args, "db");
    const result = await bootstrapHomouWorkspace(ctx, bootWs, {
      homouUrl: chooseHomouUrl(args, bootWs.homou_url),
      ...(homouToken ? { homouToken } : {}),
      ...(tokenName ? { tokenName } : {}),
      ...(client ? { client } : {}),
      ...(dbPath ? { dbPath } : {}),
    });
    if (!result.ok) {
      return errResponse("gtm_setup", op, result.error);
    }
    return okResponse("gtm_setup", op, { ...result.report, ...(await deliverEverything(ctx, bootWs.id)) });
  }

  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_setup", op, "No workspace found; run gtm_setup init first");
  }

  if (op === "homou.connect") {
    const homouUrl = chooseHomouUrl(args, ws.homou_url);
    const homouToken = readNonEmptyString(args, "homou_token") ?? readNonEmptyString(args, "token");
    const known = homouTokenRef(ws.id, homouUrl);
    const savedTokenRef = homouUrl === ws.homou_url ? ws.homou_token_ref : loadEncryptedSecret(known, ctx.secretsPath) ? known : null;
    if (homouToken) {
      const accepted = await createHomouBridge({ baseUrl: homouUrl, token: homouToken, fetchImpl: ctx.fetchImpl }).ping();
      if (!accepted.ok) {
        const kept = ws.homou_token_ref ? " The key saved before is still in use." : "";
        return errResponse("gtm_setup", op, `Homou at ${homouUrl} did not accept this key, so nothing was changed: ${accepted.error ?? accepted.status}.${kept}`);
      }
      saveEncryptedSecret(known, homouToken, ctx.secretsPath);
    }
    const tokenRef = homouToken ? known : savedTokenRef;
    ctx.db
      .prepare(
        `UPDATE workspaces SET homou_project_id = CASE homou_url WHEN ? THEN homou_project_id END,
           homou_url = ?, homou_token_ref = ?, updated_at = ? WHERE id = ?`,
      )
      .run(homouUrl, homouUrl, tokenRef, Date.now(), ws.id);
    const bridge = resolveHomouBridge(ctx, requireWorkspace(ctx.db, ws.id));
    const connection = await bridge?.ping();
    const listed = connection?.ok ? await bridge?.listProjects() : undefined;
    if (listed?.ok) ctx.db.prepare("UPDATE workspaces SET homou_project_id = ? WHERE id = ?").run(findHomouProject(listed, ws) ?? null, ws.id);
    const homouProjectId = requireWorkspace(ctx.db, ws.id).homou_project_id;
    const delivery = connection?.ok ? await deliverEverything(ctx, ws.id) : {};
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      homou_url: homouUrl,
      homou_project_id: homouProjectId,
      covers: describeCover(homouProjectId),
      has_token: Boolean(tokenRef),
      reachable: connection?.ok ?? false,
      ...delivery,
    });
  }

  if (op === "budget.set" || op === "footer.set" || /^(?:modules|preset|pipeline)\./.test(op)) {
    return inTransaction(ctx.db, () => changeSettings(ctx, requireWorkspace(ctx.db, ws.id), op, args));
  }

  if (op === "status" || op === "today") {
    return handleTodayStatus(ctx, ws, op, args);
  }

  if (op === "research.load") return loadResearch(ctx, ws, args);

  if (op.startsWith("board.")) return inTransaction(ctx.db, () => runBoardOp(ctx, ws, op, args));

  return errResponse("gtm_setup", op, `Unsupported gtm_setup op "${op}"`);
}
