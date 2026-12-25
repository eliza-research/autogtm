// spec/app/index.md, "Story: See what every project needs today"
// spec/app/index.md, "Story: Approve messages and answer replies"
import { Schema as S } from "effect";
import { approvalReady, clickOutcome } from "../gen/app.ts";
import { waitingReplies } from "../src/console/inbox-items.ts";
import { draftDecision, pipelineChange, pipelineView, threadChange, type DraftDecision, type PipelineList, type ProjectRow } from "../src/console/view.ts";
import { type Engine, EngineFailure } from "./engine-runner.ts";
import { ID_PATTERN, isRecord, readWorkspaceMeta, str } from "./ledger-reader.ts";
import { openLedger, readRecord, record, withPosts } from "./pipeline-records.ts";
import { changeThread, readCopied } from "./pipeline-inbox.ts";
import { type Audit, setupRoute } from "./pipeline-setup.ts";
import { createDrafts, previewEmails, rewriteDraft } from "./pipeline-email.ts";
import { readOperator } from "./operator.ts";

export interface PipelineContext {
  readonly dbPath: string;
  readonly engine: Engine;
  readonly operator?: string;
  readonly audit?: Audit;
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly paused: boolean;
}

export interface Scope extends PipelineContext {
  readonly simulated: boolean;
  readonly flags: readonly string[];
  readonly projects: readonly Project[];
}

type Body = Record<string, unknown>;
const refuse = (status: number, message: string): never => { throw new EngineFailure(status, message); };

export function scope(context: PipelineContext): Scope {
  const { mode } = readWorkspaceMeta(context.dbPath);
  const projects = openLedger(context.dbPath, db =>
    db.prepare("SELECT key, data FROM documents WHERE scope='workspace' AND collection='product' ORDER BY key").all().map(row => {
      const { brief, paused } = record(row);
      const offer = isRecord(brief) ? brief : {};
      const id = str(row.key);
      return { id, name: str(offer.name, id), url: str(offer.url), paused: paused === true };
    }));
  return { ...context, simulated: mode.simulated, projects, flags: mode.simulated ? ["--db", context.dbPath] : ["--live", "--db", context.dbPath] };
}

function parseView({ dbPath, simulated }: Scope, id: string, value: unknown, message: string) {
  const view = S.decodeUnknownOption(pipelineView)(value);
  if (view._tag === "None" || view.value.productId !== id || view.value.simulated !== simulated) return refuse(502, message);
  return withPosts(dbPath, id, view.value);
}

export const readView = async (current: Scope, id: string) =>
  parseView(current, id, await current.engine.read([...current.flags, "prospecting", id]),
    "This project answered in an unexpected form. Update AutoGTM, then refresh.");

// spec/app/index.md, "A project asks for a person while anything waits"
async function projectRow(current: Scope, { id, name, paused }: Project): Promise<ProjectRow> {
  const base = { id, name, paused, simulated: current.simulated };
  try {
    const view = await readView(current, id);
    const { counts, drafts, companies, pass, asOf, next } = view;
    const times = [pass.opensAt, ...companies.map(row => row.nextAt)].flatMap(at => at !== null && at > asOf ? [at] : []);
    return {
      ...base, next, counts, toReply: waitingReplies(view).length + view.inbox.triage.unknown + view.inbox.triage.stopsToConfirm, toApprove: drafts.filter(row => row.state === "to-approve").length,
      toClick: drafts.filter(row => row.state === "ready-to-click").length,
      nextAt: times.length ? Math.min(...times) : null, error: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "This project could not be read.";
    return { ...base, next: "", counts: {}, toReply: 0, toApprove: 0, toClick: 0, nextAt: null, error: message };
  }
}

async function listProjects(current: Scope): Promise<PipelineList> {
  const { lockdown } = readWorkspaceMeta(current.dbPath);
  const ranked = current.projects.length ? await current.engine.read([...current.flags, "portfolio"]) : {};
  const order = isRecord(ranked) && Array.isArray(ranked.rows) ? ranked.rows.map(row => isRecord(row) ? str(row.product) : "") : [];
  const place = ({ id }: Project) => order.includes(id) ? order.indexOf(id) : order.length;
  const projects = [];
  for (const project of current.projects.toSorted((a, b) => place(a) - place(b))) projects.push(await projectRow(current, project));
  return {
    simulated: current.simulated, operator: readOperator(current) ?? null, projects,
    lockdown: lockdown?.locked ? { reviewer: lockdown.reviewer, at: lockdown.at } : null,
  };
}

function reviewer(current: PipelineContext) {
  return readOperator(current) ?? refuse(409, "Add your name in Setup first. Every decision records who made it.");
}

export function readAction({ dbPath }: PipelineContext, project: string, id: string) {
  const action = readRecord(dbPath, project, "action", id);
  const packet = isRecord(action.packet) ? action.packet : refuse(404, "This message is no longer in the ledger. Refresh.");
  const phase = isRecord(action.state) ? str(action.state.phase) : "";
  return { fingerprint: str(action.fingerprint), subject: typeof packet.subject === "string" ? packet.subject : null, body: str(packet.body), phase, packet };
}

// spec/app/index.md, "Approval covers the text on the screen"
async function decide(current: Scope, project: string, input: DraftDecision) {
  const { engine, flags } = current;
  const name = reviewer(current);
  const action = readAction(current, project, input.actionId);
  const id = input.actionId;
  const settle = (outcome: string, evidence: string) =>
    engine.write([...flags, "reconcile", project, JSON.stringify({ id, outcome, evidence, reviewer: name })]);
  if (input.action === "approve") {
    const same = input.body === action.body && input.subject === action.subject;
    const draft = (await readView(current, project)).drafts.find(row => row.actionId === id);
    const stopped = !!readWorkspaceMeta(current.dbPath).lockdown?.locked || !!current.projects.find(row => row.id === project)?.paused;
    const held = draft?.state === "held";
    if (!approvalReady(true, action.phase === "Draft", held || stopped, same)) {
      return refuse(409, !same ? "The text changed after you opened it. Refresh and read it again."
        : stopped ? "This project is on hold. Lift the hold before you approve." : held ? draft.reason
          : "This message is not waiting for approval. Refresh.");
    }
    await engine.write([...flags, "approve", project, JSON.stringify({ id, fingerprint: action.fingerprint, reviewer: name })]);
  } else if (input.action === "skip") {
    if (action.phase !== "Draft" && action.phase !== "Approved") return refuse(409, "This message already left the approval list. Refresh.");
    await settle("cancelled", input.reason);
  } else if (input.action === "edit") {
    await rewriteDraft(current, project, action, input, name);
  } else if (input.action === "start") {
    await engine.write([...flags, "cua-handoff", project, JSON.stringify({ id, fingerprint: action.fingerprint })]);
  } else if (input.answer === "sent") {
    const receipt = /^https:\/\//u.test(input.evidence) ? { postUrl: input.evidence } : { receipt: input.evidence };
    await engine.write([...flags, "cua-handoff", project,
      JSON.stringify({ op: "record", id, fingerprint: action.fingerprint, reviewer: name, ...receipt })]);
  } else {
    await settle(clickOutcome(input.answer), input.evidence);
  }
}

const holds = ["pause", "resume", "lockdown", "unlock"];

async function hold(current: Scope, body: Body) {
  const op = str(body.op);
  const project = str(body.project) || current.projects[0]?.id;
  const reason = str(body.reason).trim();
  if (!holds.includes(op) || !reason || !project || !current.projects.some(row => row.id === project)) {
    return refuse(400, "Choose a project and give a short reason.");
  }
  const name = op === "lockdown" ? readOperator(current) ?? "local-operator" : reviewer(current);
  const locks = op === "lockdown" || op === "unlock";
  await current.engine.write([...current.flags, op, project, JSON.stringify({ reason, ...(locks ? { reviewer: name } : {}) })]);
}

// spec/app/index.md, "Approval covers the text on the screen"
async function afterSave(read: () => unknown) {
  try {
    return await read();
  } catch {
    return { saved: true };
  }
}

export interface PipelineReply { readonly status: number; readonly body: unknown }
const ok = (body: unknown): PipelineReply => ({ status: 200, body });

function parsed<T>(schema: S.Codec<T>, value: unknown, message: string): T {
  const result = S.decodeUnknownOption(schema, { onExcessProperty: "error" })(value);
  return result._tag === "Some" ? result.value : refuse(400, message);
}

function parts(path: string) {
  try {
    return path.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return refuse(400, "Unknown console address.");
  }
}

export function createPipeline(context: PipelineContext) {
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(work: () => Promise<T>) => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };
  return async (method: string, path: string, body: Body): Promise<PipelineReply> => {
    const current = scope(context);
    const post = method === "POST";
    const [first = "", second = ""] = parts(path);
    if (!first && !post) return ok(await listProjects(current));
    if (first === "hold" && post) {
      await hold(current, body);
      return ok(await listProjects(scope(context)));
    }
    if (first && !second && first !== "operator") {
      if (!current.projects.some(row => row.id === first)) return refuse(404, "Unknown project. Refresh Today.");
      if (!post) return ok(await readView(current, first));
    }
    if (second === "inbox" && !post && current.projects.some(row => row.id === first)) return ok(await readCopied(current, first));
    if (second === "domains" && post) return ok(await setupRoute(current, method, [first, second], body, () => reviewer(current)));
    return inOrder(async () => {
      const fresh = scope(context);
      if (first && first !== "operator" && !ID_PATTERN.test(first)) return refuse(400, "Unknown project.");
      const setup = await setupRoute(fresh, method, [first, second], body, () => reviewer(fresh));
      if (setup !== undefined) return ok(setup);
      if (!post || !fresh.projects.some(row => row.id === first)) return refuse(404, "Unknown console address.");
      if (!second) {
        const input = parsed(pipelineChange, Object.fromEntries(Object.entries(body).filter(([key]) => key !== "revision")), "Complete every field, then save again.");
        const changed = await fresh.engine.write([...fresh.flags, "prospecting", first], { ...input, revision: str(body.revision), reviewer: reviewer(fresh) });
        return ok(await afterSave(() => parseView(fresh, first, changed, "")));
      }
      if (second === "preview") {
        const { contactIds } = parsed(S.Struct({ contactIds: S.Array(S.String) }), body, "Choose the people to preview.");
        return ok(await previewEmails(fresh, first, contactIds));
      }
      if (second === "inbox") {
        return ok(await changeThread(fresh, first, parsed(threadChange, body, "Choose one change for this thread, then try again."), () => reviewer(fresh)));
      }
      if (second === "drafts") {
        if (body.action === "create") await createDrafts(fresh, first, body);
        else await decide(fresh, first, parsed(draftDecision, body, "Complete this decision, then try again."));
        return ok(await afterSave(() => readView(fresh, first)));
      }
      return refuse(404, "Unknown console address.");
    });
  };
}
