// spec/engine/index.md, "Story: Configure composable project modules"
import { isJsonObject } from "../core/json.ts";

export const SYNC_SERVICE_CHECK = {
  path: "/health",
  expectedStatus: 200,
  expectJson: (parsed: unknown): boolean =>
    isJsonObject(parsed) && parsed["ok"] === true && parsed["service"] === "autogtm-sync" && parsed["version"] === 2,
};
