// spec/app/index.md, "Story: See what every project needs today"
import { Schema as S } from "effect";
import {
  prospectSocialItem, prospectSocialQueue, type ProspectSocialInput, type ProspectSocialItem,
} from "./types.ts";
import {
  accountList, type Comment, connectionList, consoleView, type Desk, deskView, domainList, type DraftDecision, type Hold, holdAnswer,
  type NewAccount, pipelineList, type PipelineChange, type PipelineView, previewReply, type ReplyAnswer, syncStatus,
} from "./view.ts";

const failure = S.Struct({ error: S.String });
const saved = S.Struct({ saved: S.Literal(true) });
const unread = "The console answered in an unexpected form. Update AutoGTM, then refresh.";

export class ConsoleError extends Error {}

export interface NewProject {
  readonly name: string; readonly url: string; readonly offer: string; readonly audience: string; readonly goal: string;
  readonly markets: readonly string[]; readonly gmail?: string; readonly postalAddress?: string;
}

export function createApi(base = "") {
  async function call<T>(schema: S.Decoder<T>, path: string, body?: object): Promise<T> {
    let response: Response;
    try {
      response = await fetch(base + path, body && {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
    } catch {
      throw new ConsoleError("The console is not running. Start it again with pnpm console, then refresh.");
    }
    const raw: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const problem = S.decodeUnknownOption(failure)(raw);
      throw new ConsoleError(problem._tag === "Some" ? problem.value.error : unread);
    }
    const value = S.decodeUnknownOption(schema)(raw);
    if (value._tag === "None") throw new ConsoleError(unread);
    return value.value;
  }
  const project = (id: string, part = "") => "/api/pipeline/" + encodeURIComponent(id) + (part && "/" + part);
  const product = (id: string, part = "") => "/api/console/products/" + encodeURIComponent(id) + (part && "/" + part);
  const view = S.Union([consoleView, saved]);
  const fresh = (value: typeof view.Type): PipelineView | undefined => "saved" in value ? undefined : value;
  return {
    list: () => call(pipelineList, "/api/pipeline"),
    view: (id: string) => call(consoleView, project(id)),
    change: async (id: string, revision: string, change: PipelineChange) => fresh(await call(view, project(id), { ...change, revision })),
    preview: (id: string, contactIds: readonly string[]) => call(previewReply, project(id, "preview"), { contactIds }),
    draft: async (id: string, contactIds: readonly string[], preview: string) =>
      fresh(await call(view, project(id, "drafts"), { action: "create", contactIds, preview })),
    decide: async (id: string, decision: DraftDecision) => fresh(await call(view, project(id, "drafts"), decision)),
    answer: async (id: string, reply: ReplyAnswer) => fresh(await call(view, project(id, "reply"), reply)),
    hold: (op: Hold, id?: string) => call(holdAnswer, "/api/pipeline/hold", { op, ...(id ? { project: id } : {}) }),
    name: (name: string) => call(S.Struct({ operator: S.String }), "/api/pipeline/operator", { name }),
    create: (offer: NewProject) => call(S.Struct({ ok: S.Literal(true), id: S.String }), "/api/pipeline", offer),
    accounts: (id: string) => call(accountList, project(id, "accounts")),
    saveAccount: (id: string, account: NewAccount) => call(accountList, project(id, "accounts"), account),
    domains: (id: string) => call(domainList, project(id, "domains")),
    checkDomain: (id: string, domain: string) => call(domainList, project(id, "domains"), { domain }),
    sync: (id: string) => call(syncStatus, project(id, "sync")),
    share: (id: string) => call(syncStatus, project(id, "sync"), { op: "export" }),
    receive: (id: string, snapshot: unknown) => call(syncStatus, project(id, "sync"), { op: "import", snapshot }),
    connections: async () => (await call(connectionList, "/api/console/connections")).connections.providers,
    desk: (id: string): Promise<Desk> => call(deskView, product(id)),
    social: async (id: string) => (await call(prospectSocialQueue, product(id, "prospect-social"))).items,
    changeSocial: async (id: string, input: ProspectSocialInput): Promise<ProspectSocialItem> =>
      (await call(S.Struct({ item: prospectSocialItem }), product(id, "prospect-social"), input)).item,
    answerComment: (id: string, { id: item, draftFingerprint }: Comment, action: "approve" | "dismiss" | "stop", accountId?: string) =>
      call(S.Struct({ ok: S.Literal(true) }), product(id, "meta/triage/" + encodeURIComponent(item) + (action === "approve" ? "/approve" : "/dismiss")),
        action === "approve" ? { draftFingerprint, createAction: true, accountId }
          : { draftFingerprint, suppressAuthor: action === "stop", reason: action === "stop" ? "Asked to stop" : "No reply needed" }),
  };
}
export type Api = ReturnType<typeof createApi>;
