// spec/engine/index.md, "Story: Configure composable project modules"
export { formatCliHelp, formatNounHelp, runCli } from "./cli/main.ts";
export { CORE_MODULES, DEFAULT_SYNC_URL, MODULE_PRESETS, OPTIONAL_MODULES } from "./core/types.ts";
export type { OutreachDraftRow, PipelineDefinition, SyncOp } from "./core/types.ts";
export {
  decryptText,
  deriveSyncKeys,
  encryptText,
  hashSuppressionTarget,
  lintCopyAgainstClaims,
  normalizeSyncUrl,
  signApprovalToken,
  verifyApprovalToken,
} from "./core/safety.ts";
export { createInMemoryDatabase, ensureSchemaMigrations, openDatabase } from "./db/database.ts";
export { deterministicUuidV5, migrateToHomou } from "./db/migrate-to-homou.ts";
export { SCHEMA_INDEXES_DDL, SIDECAR_TABLES } from "./db/schema.ts";
export { createEngine } from "./engine.ts";
export type { AutoGtmEngine } from "./engine.ts";
export { createHomouBridge } from "./homou/bridge.ts";
export { buildDualMcpConnectTargets, detectHomouInstallation, getHomouStatus, startHomouServer } from "./homou/launcher.ts";
export { handleMcpRequest, startMcpServer } from "./mcp/server.ts";
export { SYNC_SERVICE_CHECK } from "./sync/health.ts";
export { loadEncryptedSecret, saveEncryptedSecret } from "./sync/secrets.ts";
export { runSyncWatch } from "./sync/watch.ts";
export type { SyncWebSocketFactory } from "./sync/watch.ts";
export { TOOL_DEFINITIONS } from "./tools/registry.ts";
