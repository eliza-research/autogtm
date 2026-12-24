// spec/engine/sync.md, "Story: Share a project between computers"
import { Schema as S } from "effect";

const project = S.Union([
  S.Struct({ productId: S.String, name: S.String, shared: S.Literal(false) }),
  S.Struct({
    productId: S.String, name: S.String, shared: S.Literal(true), id: S.String, key: S.String, server: S.String,
    sends: S.Boolean, owner: S.Boolean, syncedAt: S.Int,
  }),
]);
export type SharingProject = typeof project.Type;
const invitation = S.Struct({ id: S.String, key: S.String, server: S.String });
const outcome = S.Struct({ received: S.Int, removed: S.Int, sent: S.Boolean });

async function request(body?: object): Promise<unknown> {
  const response = await fetch("/api/console/sharing", {
    cache: "no-store", redirect: "error",
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const value: unknown = await response.json();
  if (response.ok) return value;
  throw new Error(S.is(S.Struct({ error: S.String }))(value) ? value.error : "The local console could not finish this");
}

export async function sharingProjects() {
  return S.decodeUnknownSync(S.Struct({ projects: S.Array(project) }))(await request()).projects;
}
export const revealKey = async (productId: string) => S.decodeUnknownSync(invitation)(await request({ op: "key", productId })).key;
export const shareProject = async (productId: string) => { await request({ op: "share", productId }); };
export const syncProject = async (productId: string) => S.decodeUnknownSync(outcome)(await request({ op: "sync", productId }));
export const joinProject = async (id: string, key: string, server: string) =>
  S.decodeUnknownSync(S.Struct({ productId: S.String }))(await request({ op: "join", id, key, ...(server ? { server } : {}) })).productId;
