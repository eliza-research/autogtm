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
  ContactRow,
  ContentItemRow,
  CoreModule,
  DashboardCounts,
  DashboardSnapshot,
  DeadlineItem,
  EnrichTier,
  EnrichmentRunRow,
  EnrichmentSummary,
  FunnelMetrics,
  MarketStatus,
  MarketSummaryRow,
  MessageRow,
  MigrateV1Options,
  MigrateV1Report,
  ModuleName,
  ModulePresetDefinition,
  OptionalModule,
  OrgRow,
  OutreachDraftRow,
  PipelineDef,
  PipelineDefinition,
  PipelineEntryRow,
  PipelineStatus,
  ReadinessBreakdown,
  ReplyKind,
  SafetyConfig,
  SegmentRow,
  SignalRow,
  SuppressionRow,
  SyncKeys,
  SyncOp,
  SyncRecordRow,
  ToolDefinition,
  ToolName,
  ToolResponse,
  TrackSummary,
  WaveOutcome,
  WorkbookItem,
  WorkbookPipelineBadge,
  WorkbookQueryParams,
  WorkbookQueryResult,
  WorkspaceLabels,
  WorkspaceModulesConfig,
  WorkspaceRow,
} from "./core/types.ts";
export {
  computeCopySha256,
  decryptPayloadE2E,
  deriveSyncKeys,
  encryptPayloadE2E,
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
  openDatabase,
  parseSafetyConfig,
  parseWorkspaceModules,
} from "./db/database.ts";
export type { GtmDatabase } from "./db/database.ts";
export { buildDashboardSnapshot, queryWorkbookRecords } from "./db/analytics.ts";
export { CANONICAL_TABLES, SCHEMA_DDL, SCHEMA_INDEXES_DDL } from "./db/schema.ts";
export { migrateV1Database } from "./db/migrate-v1.ts";
export {
  ingestRealProjects,
  normalizeCanonicalOrgDomain,
  normalizeEmailAddress,
  parseCsvRecords,
  sanitizeMojibake,
} from "./db/ingest-repos.ts";
export type {
  IngestRealProjectsOptions,
  IngestRealProjectsReport,
  ProjectIngestCounts,
} from "./db/ingest-repos.ts";
export { seedDemoWorkspace } from "./db/seed-demo.ts";
export type { SeedDemoResult } from "./db/seed-demo.ts";
export { createEngine, executeTool } from "./engine.ts";
export type { AutoGtmEngine, EngineOptions } from "./engine.ts";
export { isToolName, TOOL_DEFINITIONS } from "./tools/registry.ts";
export { handleMcpRequest, startMcpServer } from "./mcp/server.ts";
export type { McpJsonRpcRequest, McpJsonRpcResponse } from "./mcp/server.ts";
export { formatCliHelp, formatNounHelp, runCli } from "./cli/main.ts";
export type { CliIo, CliRunResult } from "./cli/main.ts";
