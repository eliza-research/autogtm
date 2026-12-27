// spec/engine/index.md, "Story: Configure composable project modules"
export {
  CORE_MODULES,
  DEFAULT_SYNC_URL,
  MODULE_PRESETS,
  OPTIONAL_MODULES,
} from "./core/types.ts";
export type {
  ClaimLeaseRow,
  ClaimRow,
  ClaimsLintFinding,
  ClaimsLintResult,
  ContentItemRow,
  CoreModule,
  EnrichTier,
  EnrichmentRunRow,
  EntityLinkRow,
  GtmToolName,
  HomouApiResponse,
  HomouToolName,
  MarketStatus,
  MigrateToHomouOptions,
  MigrateToHomouReport,
  ModuleName,
  ModulePresetDefinition,
  OptionalModule,
  OutreachDraftRow,
  PipelineDefinition,
  PipelineStatus,
  ReplyKind,
  SafetyConfig,
  SegmentRow,
  SignalRow,
  SuppressionRow,
  SyncKeys,
  SyncOp,
  SyncPullApplyReport,
  SyncRecordRow,
  SyncWatchSummary,
  ToolDefinition,
  ToolName,
  ToolResponse,
  WaveOutcome,
  WorkspaceLabels,
  WorkspaceMigrationCounts,
  WorkspaceModulesConfig,
  WorkspaceRow,
} from "./core/types.ts";
export {
  computeCopySha256,
  decryptText,
  deriveSyncKeys,
  encryptText,
  hashSuppressionTarget,
  lintCopyAgainstClaims,
  normalizeSyncUrl,
  signApprovalToken,
  verifyApprovalToken,
} from "./core/safety.ts";
export { createHlc, createUlid } from "./core/ulid.ts";
export {
  createInMemoryDatabase,
  defaultDbPath,
  ensureSchemaMigrations,
  findEntityLink,
  indexFtsGtm,
  listEntityLinks,
  openDatabase,
  parseSafetyConfig,
  parseWorkspaceModules,
  upsertEntityLink,
} from "./db/database.ts";
export { SCHEMA_DDL, SCHEMA_INDEXES_DDL, SIDECAR_TABLES } from "./db/schema.ts";
export {
  deterministicUuidV5,
  isActiveOpenDeal,
  migrateToHomou,
  shouldPromoteEntryToHomou,
} from "./db/migrate-to-homou.ts";
export { createHomouBridge } from "./homou/bridge.ts";
export { buildDualMcpConnectTargets, detectHomouInstallation, getHomouStatus, startHomouServer } from "./homou/launcher.ts";
export { applyPulledSyncData } from "./sync/applier.ts";
export { SYNC_SERVICE_CHECK } from "./sync/health.ts";
export { loadEncryptedSecret, saveEncryptedSecret } from "./sync/secrets.ts";
export { runSyncWatch } from "./sync/watch.ts";
export type { SyncWatchOptions, SyncWebSocketFactory, SyncWebSocketLike } from "./sync/watch.ts";
export { createEngine } from "./engine.ts";
export type { AutoGtmEngine, EngineOptions } from "./engine.ts";
export { isToolName, TOOL_DEFINITIONS } from "./tools/registry.ts";
export { handleMcpRequest, startMcpServer } from "./mcp/server.ts";
export type { McpJsonRpcRequest, McpJsonRpcResponse } from "./mcp/server.ts";
export { formatCliHelp, formatNounHelp, runCli } from "./cli/main.ts";
export type { CliIo, CliRunResult } from "./cli/main.ts";
