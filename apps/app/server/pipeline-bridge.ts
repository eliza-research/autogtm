// spec/app/index.md, "Story: See what every project needs today"
// spec/app/index.md, "Story: Approve messages and answer replies"
import { Schema as S } from "effect";
import { approvalReady, clickOutcome, needsPerson, projectPlace, keepsStep } from "../gen/app.ts";
import { answerNext, dayNumber, inboxItems, localDate, mailCause } from "../src/console/messages.ts";
import {
  draftDecision, pipelineChange, pipelineView, type DraftDecision, type PipelineList, type PipelineView, type ProjectRow, type ReplyAnswer, replyAnswer,
} from "../src/console/view.ts";
import { type Engine, EngineFailure } from "./engine-runner.ts";
import { ID_PATTERN, isRecord, readWorkspaceMeta, str } from "./ledger-reader.ts";
import { changed, commentsWaiting, openLedger, readRecord, record, signedOutAccounts, withPosts } from "./pipeline-records.ts";
import { type Audit, segmentId, setupRoute } from "./pipeline-setup.ts";
import { createDrafts, previewEmails, rewriteDraft } from "./pipeline-email.ts";
import { readOperator, unnamed } from "./operator.ts";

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

const stopped = ({ dbPath, projects }: Scope, id: string) =>
  !!readWorkspaceMeta(dbPath).lockdown?.locked || !!projects.find(row => row.id === id)?.paused;

function parseView(current: Scope, id: string, value: unknown, message: string) {
  const { dbPath, simulated } = current;
  const view = S.decodeUnknownOption(pipelineView)(value);
  if (view._tag === "None" || view.value.productId !== id || view.value.simulated !== simulated) return refuse(502, message);
  return withPosts(dbPath, id, view.value, stopped(current, id));
}

export const readView = async (current: Scope, id: string) =>
  parseView(current, id, await current.engine.read([...current.flags, "prospecting", id]),
    "This project answered in an unexpected form. Update AutoGTM, then refresh.");

const unread = ({ nativeMail, instantly }: PipelineView) =>
  !nativeMail.uncertain && (!nativeMail.clear || instantly.some(row => row.status !== "clear"));

// spec/app/index.md, "A project asks for a person while anything waits"
function sentence(view: PipelineView, held: boolean, waits: boolean) {
  if (view.inbox.triage.stopsToConfirm) return "Someone asked to stop and is not on the stop list yet.";
  if (held) return "";
  if (view.hold && unread(view)) return mailCause(view);
  return waits ? "" : view.next;
}

// spec/app/index.md, "Six steps lead from a segment to a result"
const nextStep = (view: PipelineView): ProjectRow["step"] =>
  !view.segments.some(row => row.status === "approved" || row.status === "focused") ? "segments" : !view.companies.length ? "companies"
    : unread(view) || view.wave.some(row => row.ready) ? "email" : "people";

async function projectRow(current: Scope, project: Project, locked: boolean): Promise<ProjectRow> {
  const { id, name, paused } = project;
  const base = { id, name, paused, simulated: current.simulated, signedOut: signedOutAccounts(current.dbPath, id) };
  try {
    const view = await readView(current, id);
    const size = (list: Parameters<typeof inboxItems>[0]) => inboxItems(list, view, []).length;
    const work = [size("check"), size("reply") + commentsWaiting(current.dbPath, id), size("approve"), size("click")] as const;
    const [toCheck, toReply, toApprove, toClick] = work;
    return {
      ...base, next: sentence(view, locked || paused, needsPerson(...work)), step: nextStep(view), toCheck, toReply, toApprove, toClick, error: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "This project could not be read.";
    return { ...base, next: "", step: "segments", toCheck: 0, toReply: 0, toApprove: 0, toClick: 0, error: message };
  }
}

// spec/app/index.md, "The project that needs a person first is on top"
const rowPlace = ({ error, paused, toCheck, toReply, toApprove, toClick }: ProjectRow) =>
  projectPlace(error !== null, paused, toCheck, toReply, toApprove, toClick);

const readLock = ({ dbPath }: PipelineContext) => {
  const { lockdown } = readWorkspaceMeta(dbPath);
  return lockdown?.locked ? { reviewer: lockdown.reviewer, at: lockdown.at } : null;
};

const rankedFor = 600_000;

function ranking() {
  let at = 0;
  let order: Promise<readonly string[]> = Promise.resolve([]);
  return ({ engine, flags }: Scope) => {
    if (Date.now() - at < rankedFor) return order;
    at = Date.now();
    order = engine.read([...flags, "portfolio"]).then(
      ranked => isRecord(ranked) && Array.isArray(ranked.rows) ? ranked.rows.map(row => isRecord(row) ? str(row.product) : "") : [], () => []);
    return order;
  };
}

async function listProjects(current: Scope, order: readonly string[]): Promise<PipelineList> {
  const lockdown = readLock(current);
  const place = ({ id }: Project) => order.includes(id) ? order.indexOf(id) : order.length;
  const projects: ProjectRow[] = [];
  for (const project of current.projects.toSorted((a, b) => place(a) - place(b))) projects.push(await projectRow(current, project, !!lockdown));
  return {
    simulated: current.simulated, operator: readOperator(current) ?? null, lockdown,
    projects: projects.toSorted((a, b) => rowPlace(a) - rowPlace(b)),
  };
}

function reviewer(current: PipelineContext) {
  return readOperator(current) ?? refuse(409, unnamed);
}

export function readAction({ dbPath }: PipelineContext, project: string, id: string) {
  const action = readRecord(dbPath, project, "action", id);
  const packet = isRecord(action.packet) ? action.packet : refuse(409, changed);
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
    const held = draft?.state === "held";
    const onHold = stopped(current, project);
    if (!approvalReady(true, action.phase === "Draft", held || onHold, same)) {
      return refuse(409, !same ? "The text changed after you opened it. Read it again."
        : onHold ? "This project is paused or everything is stopped." : held ? draft.reason : changed);
    }
    await engine.write([...flags, "approve", project, JSON.stringify({ id, fingerprint: action.fingerprint, reviewer: name })]);
  } else if (input.action === "skip") {
    if (action.phase !== "Draft" && action.phase !== "Approved") return refuse(409, changed);
    await settle("cancelled", input.reason);
  } else if (input.action === "edit") {
    await rewriteDraft(current, project, action, input, name);
  } else if (input.action === "start") {
    if (action.phase !== "Approved") return refuse(409, changed);
    await engine.write([...flags, "cua-handoff", project, JSON.stringify({ id, fingerprint: action.fingerprint })]);
  } else if (action.phase !== "Reserved" && action.phase !== "Uncertain") {
    return refuse(409, changed);
  } else if (input.answer === "sent" && !stopped(current, project)) {
    const receipt = /^https:\/\//u.test(input.evidence) ? { postUrl: input.evidence } : { receipt: input.evidence };
    await engine.write([...flags, "cua-handoff", project,
      JSON.stringify({ op: "record", id, fingerprint: action.fingerprint, reviewer: name, ...receipt })]);
  } else {
    await settle(clickOutcome(input.answer), input.evidence);
  }
}

// spec/app/index.md, "A next step takes a reply off the list"
async function answerReply(current: Scope, project: string, input: ReplyAnswer) {
  const { engine, flags } = current;
  const { contactId } = input;
  if (input.action === "stop") {
    await engine.write([...flags, "stop", project, JSON.stringify({ contactId, reason: "Asked to stop" })]);
    return;
  }
  const owner = reviewer(current);
  const view = await readView(current, project);
  if (view.messages.some(row => row.contactId === contactId && !row.answered && row.at > input.seenAt)) return refuse(409, "They wrote again. Read the new reply first.");
  const today = localDate(view.asOf);
  if (input.action === "later" && !(dayNumber(input.due) > dayNumber(today))) return refuse(400, "Choose a day after today.");
  const open = view.followups.find(row => row.contactId === contactId && row.status === "open");
  const step = input.action === "later" ? { owner, due: input.due, next: open?.next ?? answerNext }
    : { owner: open?.owner ?? owner, due: open?.due ?? today, next: open?.next ?? answerNext };
  const save = async (status: "open" | "done", revision: string) => {
    const saved = await engine.write([...flags, "prospecting", project], { op: "followup", contactId, ...step, status, revision, reviewer: owner });
    return isRecord(saved) ? str(saved.revision) : "";
  };
  const kept = !!open && keepsStep(open.next !== answerNext, dayNumber(open.due), dayNumber(today));
  if (input.action === "later" || kept) await save("open", view.revision);
  else await save("done", open ? view.revision : await save("open", view.revision));
}

const holds: Partial<Record<string, string>> = { pause: "Paused by ", resume: "Resumed by ", lockdown: "Stopped by ", unlock: "Stop lifted by " };

async function hold(current: Scope, body: Body) {
  const op = str(body.op);
  const locks = op === "lockdown" || op === "unlock";
  const project = str(body.project) || (locks ? current.projects[0]?.id : "");
  const words = holds[op];
  if (!words || !project || !current.projects.some(row => row.id === project)) return refuse(400, "Choose a project first.");
  const name = op === "lockdown" ? readOperator(current) ?? "local-operator" : reviewer(current);
  await current.engine.write([...current.flags, op, project, JSON.stringify({ reason: words + name, ...(locks ? { reviewer: name } : {}) })]);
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
  const rank = ranking();
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(work: () => Promise<T>) => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };
  const answer = async (method: string, path: string, body: Body): Promise<PipelineReply> => {
    const current = scope(context);
    const post = method === "POST";
    const [first = "", second = ""] = parts(path);
    if (!first && !post) return ok(await listProjects(current, current.projects.length ? await rank(current) : []));
    if (first === "hold" && post) {
      await hold(current, body);
      const after = scope(context);
      return ok({ lockdown: readLock(after), paused: after.projects.filter(row => row.paused).map(row => row.id) });
    }
    if (first && !second && first !== "operator") {
      if (!current.projects.some(row => row.id === first)) return refuse(404, "Unknown project. Refresh Today.");
      if (!post) return ok(await readView(current, first));
    }
    return inOrder(async () => {
      const fresh = scope(context);
      if (first && first !== "operator" && !ID_PATTERN.test(first)) return refuse(400, "Unknown project.");
      const setup = await setupRoute(fresh, method, [first, second], body, () => reviewer(fresh));
      if (setup !== undefined) return ok(setup);
      if (!post || !fresh.projects.some(row => row.id === first)) return refuse(404, "Unknown console address.");
      if (!second) {
        const input = parsed(pipelineChange, Object.fromEntries(Object.entries(body).filter(([key]) => key !== "revision")), "Complete every field, then save again.");
        const named = input.op === "segment" ? { ...input, id: input.id ?? segmentId(fresh, first, input.name) } : input;
        const view = await fresh.engine.write([...fresh.flags, "prospecting", first], { ...named, revision: str(body.revision), reviewer: reviewer(fresh) });
        return ok(await afterSave(() => parseView(fresh, first, view, "")));
      }
      if (second === "preview") {
        const { contactIds } = parsed(S.Struct({ contactIds: S.Array(S.String) }), body, "Choose the people to preview.");
        return ok(await previewEmails(fresh, first, contactIds));
      }
      if (second === "reply") {
        await answerReply(fresh, first, parsed(replyAnswer, body, "Choose what happened, then try again."));
        return ok(await afterSave(() => readView(fresh, first)));
      }
      if (second === "drafts") {
        if (body.action === "create") await createDrafts(fresh, first, body);
        else await decide(fresh, first, parsed(draftDecision, body, "Complete this decision, then try again."));
        return ok(await afterSave(() => readView(fresh, first)));
      }
      return refuse(404, "Unknown console address.");
    });
  };
  return (method: string, path: string, body: Body) => answer(method, path, body).catch((error: unknown) => {
    throw error instanceof EngineFailure && error.message.startsWith("Stale prospecting review") ? new EngineFailure(409, changed) : error;
  });
}
