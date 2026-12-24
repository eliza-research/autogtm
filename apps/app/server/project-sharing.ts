// spec/engine/sync.md, "Story: Share a project between computers"
import { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import type { MetaBridgeContext } from "./meta-cua-bridge.ts";

const productId = S.String.check(S.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/u));
const server = S.optionalKey(S.NonEmptyString.check(S.isMaxLength(200)));
const request = S.Union([
  S.Struct({ op: S.Literals(["sync", "key"]), productId }),
  S.Struct({ op: S.Literal("share"), productId, server }),
  S.Struct({ op: S.Literal("join"), id: S.String.check(S.isPattern(/^[a-f0-9]{32}$/u)), key: S.String.check(S.isPattern(/^gtm_[a-f0-9]{64}$/u)), server }),
]);

export const sharingPath = "/api/console/sharing";

export function hasSharedProjects(dbPath: string) {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    return !!db.prepare("SELECT 1 FROM documents WHERE collection='cloud-link' LIMIT 1").get();
  } finally {
    db.close();
  }
}

export const sharingStatus = (context: MetaBridgeContext, simulated: boolean) =>
  context.runEngine([...context.dbArgs(simulated), "sync-status"]);

export function sharingOperation(context: MetaBridgeContext, simulated: boolean, body: Record<string, unknown>,
  run: (args: readonly string[], input: object) => Promise<unknown>) {
  const parsed = S.decodeUnknownOption(request, { onExcessProperty: "error" })(body);
  if (parsed._tag === "None") throw context.makeError(400, "Check the project ID and secret key. The ID has 32 characters and the key starts with gtm_");
  const input = parsed.value;
  const args = context.dbArgs(simulated);
  return context.enqueueMutation(() => {
    if (input.op === "join") {
      const { id, key, server } = input;
      return run([...args, "sync-join"], { id, key, ...(server ? { server } : {}) });
    }
    const { productId: product, ...operation } = input;
    return run([...args, "sync", product], operation);
  });
}
