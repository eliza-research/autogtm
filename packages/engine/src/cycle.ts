// spec/engine/index.md, "Story: Coordinate parallel agents"
import { Schema as S } from "effect";
import { cycleAdmission, cycleCanContinue, selectedPost } from "../gen/engine.ts";
import { agenda } from "./agenda.ts";
import { active } from "./authority.ts";
import { conversations } from "./conversations.ts";
import { pollMail } from "./correspondence.ts";
import type { Workspace } from "./engine.ts";
import { jobWatch } from "./job-watch.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { pressWatch } from "./press-watch.ts";
import { amount, id, label, type Tables } from "./records.ts";
import { trackPosts } from "./release-plan.ts";
import { runDue } from "./schedule.ts";
import { work } from "./worker.ts";

const opt = S.optionalKey;
const reference = { id, fingerprint:id };
const references = S.Array(S.Struct(reference)).check(S.isBetweenLength(1,10));
const assignment = S.Struct({
  agent:S.Literals(["codex","claude"]), model:opt(id), shareBriefAndEvidence:S.Literal(true),
  parallel:S.Int.check(S.isBetween({minimum:1,maximum:4})), turns:S.Int.check(S.isBetween({minimum:1,maximum:8})),
});
const intent = S.Literal("public-read");
const plan = S.Struct({
  id, productId:id,
  mail:opt(S.Struct({intent:S.Literal("read-threads"),items:references})),
  comments:opt(S.Struct({intent:S.Literal("read-comments"),items:references})),
  pages:opt(S.Struct({ intent, urls:S.Array(label).check(S.isBetweenLength(1,10)) })),
  press:opt(S.Struct({ intent, publisherUrl:label, feedUrl:label, topics:S.Array(label).check(S.isBetweenLength(1,12)) })),
  jobs:opt(S.Struct({ id, intent:S.Literals(["public-read","rehearse"]) })),
  agents:opt(assignment),
  publish:opt(S.Array(S.Struct({ ...reference, intent:S.Literals(["rehearse","publish"]), path:opt(label) })).check(S.isBetweenLength(1,10))),
  measure:opt(S.Struct({intent:S.Literal("read-metrics"),items:references})),
});
const request = S.Union([
  S.Struct({plan,preview:opt(id),reviewer:opt(id)}),
  S.Struct({op:S.Literal("report"),id:opt(id)}),
]);
const name = S.Literals(["mail","comments","pages","press","jobs","agents","publish","measure"]);
const stage = S.Struct({name, completed:amount, held:amount});
const receipt = S.Struct({
  id, digest:id, preview:id, operator:id, version:id, simulated:S.Boolean, started:amount,
  leaseUntil:amount, status:S.Literals(["running","complete","review"]),
  steps:S.Array(name), progress:S.Array(stage), pending:opt(name), finished:opt(amount),
});
const ready = S.is(S.Struct({report:S.Struct({status:S.Literal("ready")})}));
type Plan = typeof plan.Type;
type Step = typeof name.Type;
type Receipt = typeof receipt.Type;
type Selection = typeof references.Type[number];
const leaseMs = 15 * 60_000;

function validate(tables:Tables, items:readonly Selection[], step:Step, simulated:boolean, now:number) {
  requireThat(new Set(items.map(item => item.id)).size === items.length,"Choose each action once per stage");
  for (const item of items) {
    const row = tables.actions.get(item.id);
    const {packet, state} = row;
    const exact = row.fingerprint === item.fingerprint && row.fingerprint === fingerprint(packet);
    requireThat(exact && !row.erased, "Action changed or erased");
    if (step === "publish") {
      requireThat(selectedPost(packet.kind === "post",!!packet.dueAt,!!row.reviewedBy,exact,packet.amountCents ?? 0) &&
        !!packet.provider && packet.channel !== "linkedin" && state.phase === "Approved" && (packet.dueAt ?? 0) <= now,
        "Choose individually approved, due and unpaid provider posts outside member sharing");
    } else if (step === "measure") {
      requireThat(packet.kind === "post" && !!packet.provider && (simulated || packet.channel !== "linkedin") &&
        (state.phase === "Confirmed" || (state.phase === "Uncertain" && !!row.pendingReceipt) ||
          (packet.channel === "facebook" && !!packet.assetHash && state.phase === "Reserved" && !!row.flight &&
            row.flight.until <= now && !!tables.pageReels.attempts.find(item.id))),
        "Select a confirmed post or outstanding provider readback");
    } else if (step === "mail") {
      requireThat(state.phase === "Confirmed" && !!tables.mail.find(item.id)?.threadId, "Choose a confirmed mail thread");
    } else {
      requireThat(packet.kind === "post" && state.phase === "Confirmed" &&
        ["instagram","youtube"].includes(packet.channel), "Choose confirmed community posts");
    }
  }
}

function routes(w:Workspace, input:Plan) {
  const tables = w.tables(input.productId);
  const steps = name.literals.filter(step => input[step] !== undefined);
  if (input.jobs) requireThat(input.jobs.intent === (w.simulated ? "rehearse" : "public-read"), "Choose the matching job board intent");
  if (input.publish) {
    requireThat(input.publish.every(item => item.intent === (w.simulated ? "rehearse" : "publish")), "Choose the matching post intent");
    validate(tables,input.publish,"publish",w.simulated,w.now());
  }
  for (const step of ["mail","comments","measure"] as const) {
    if (input[step]) validate(tables,input[step].items,step,w.simulated,w.now());
  }
  return steps;
}

async function perform(w:Workspace, input:Plan, step:Step, check:()=>void) {
  const { productId, mail, comments, pages, press, jobs, agents, publish, measure } = input;
  let completed = 0, held = 0;
  if (step === "mail" && mail) {
    for (const item of mail.items) {
      check();
      const result = await pollMail(w,productId,{id:item.id});
      if (result.review.length) held++;
      else completed++;
    }
  } else if (step === "comments" && comments) {
    const origin = process.env.COMMUNITY_BASE_URL;
    requireThat(!w.simulated || origin,"Use the original local community service");
    const service = conversations(w,productId,w.simulated ? {origin:origin ?? ""} : "live");
    for (const item of comments.items) {
      check();
      const page = await service.pull({postId:item.id});
      if (page.state === "complete") completed++;
      else held++;
    }
  } else if (step === "pages" && pages) {
    const observed = await w.research(productId,pages);
    completed = observed.filter(row => row.usable).length;
    held = pages.urls.length - completed;
  } else if (step === "press" && press) {
    const view = await pressWatch(w,productId,{op:"read",productId,...press});
    requireThat("feeds" in view,"No feed receipt");
    completed = view.feeds.length;
  } else if (step === "jobs" && jobs) {
    const view = await jobWatch(w,productId,{op:"scan",id:jobs.id,...(w.simulated ? {} : {intent:jobs.intent})});
    requireThat(view.op === "scan","No job scan receipt");
    completed = view.summary.current;
    held = view.summary.boards - completed;
  } else if (step === "agents" && agents) {
    const reports = await work(w,productId,agents);
    completed = reports.filter(item => ready(item)).length;
    held = reports.length - completed;
  } else if (step === "publish" && publish) {
    for (const item of publish) {
      check();
      const {results} = await runDue(w,productId,{items:[item]});
      if (results[0]?.status !== "Confirmed") {
        held = publish.length - completed;
        break;
      }
      completed++;
    }
  } else if (step === "measure" && measure) {
    const view = await trackPosts(w,productId,{items:measure.items});
    completed = view.updates.filter(item => item.state === "verified").length;
    held = view.updates.length - completed;
  } else throw new Error("Missing selected step");
  return {name:step,completed,held};
}

function summary(w:Workspace,productId:string,row:Receipt) {
  const {operator,leaseUntil,...result} = row;
  const stale = row.status === "running" && Date.now() >= leaseUntil;
  return { ...result, reviewed:!!operator, stale, productId,
    next: stale || row.status === "review" ? "Review affected actions and receipts before starting a new cycle." :
      row.status === "running" ? "Read this cycle again." : "Open agenda and outcomes." };
}

export async function cycle(w:Workspace, productId:string, input:unknown) {
  const data = parse(request,input);
  const runs = w.store.collection(productId,"cycle",receipt);
  const tables = w.tables(productId);
  tables.products.get(productId);
  if ("op" in data) return w.store.transaction(() => {
    const rows = data.id ? [runs.get(data.id)] : runs.list().slice(-100).reverse();
    const queue = agenda(w,productId);
    return {op:data.op,productId,simulated:w.simulated,items:rows.map(row => summary(w,productId,row)),
      outstanding:queue.total,groups:queue.groups,blockers:queue.blockers};
  });
  const {plan:selection,reviewer,preview:expected} = data;
  requireThat(selection.productId === productId && !!expected === !!reviewer,"Use this product and supply preview and reviewer together");
  const key = selection.id;
  const digest = fingerprint([selection,w.simulated]);
  const repeat = (row:Receipt) => {
    requireThat(row.digest === digest && (!expected || (expected === row.preview && fingerprint(reviewer) === row.operator)),
      "This cycle ID belongs to another selection or reviewer");
    return {op:"receipt" as const,replay:true,...summary(w,productId,row)};
  };
  const saved = runs.find(key);
  if (saved) return repeat(saved);
  const watch = selection.jobs ? await jobWatch(w,productId,{op:"report",id:selection.jobs.id}) : undefined;
  const started = w.store.transaction(() => {
    const prior = runs.find(key);
    if (prior) return repeat(prior);
    const version = fingerprint(tables.products.get(productId));
    const steps = routes(w,selection);
    const stamp = watch?.op === "report" ? fingerprint([watch.id,watch.revision,watch.selection]) : null;
    const preview = fingerprint([digest,version,stamp,steps]);
    const free = !runs.list().some(row => row.status === "running" && row.leaseUntil > Date.now());
    requireThat(cycleAdmission(active(tables,productId),!watch || !!stamp,!expected || expected === preview,
      !prior,free,steps.length),"Choose a fresh, nonempty cycle on a running product with no active cycle");
    if (!reviewer) return {op:"preview" as const,productId,simulated:w.simulated,preview,steps,plan:selection,
      realPublicReads:!!selection.pages || !!selection.press || (!!selection.jobs && !w.simulated),
      sharesWithAgent:!!selection.agents,livePublications:w.simulated ? 0 : selection.publish?.length ?? 0};
    const now = w.now();
    const row = runs.put(key,{id:key,preview,digest,operator:fingerprint(reviewer),steps,progress:[],version,
      simulated:w.simulated,status:"running",started:now,leaseUntil:Date.now()+leaseMs},now,"reviewed cycle started");
    return {op:"started" as const,row};
  });
  if (started.op !== "started") return started;
  let current = started.row;
  const check = () => {
    const held = runs.get(key);
    requireThat(cycleCanContinue(active(tables,productId),fingerprint(tables.products.get(productId)) === current.version,
      held.status === "running" && held.leaseUntil > Date.now() && held.digest === current.digest,
      current.progress.every(stage => !stage.held)), "Cycle paused, superseded, incomplete or expired");
  };
  const save = (row:Receipt) => w.store.transaction(() => runs.put(key,row,w.now(),"campaign cycle checkpoint"));
  for (const step of current.steps) {
    try {
      check();
      current = save({...current,pending:step,leaseUntil:Date.now()+leaseMs});
      const outcome = await perform(w,selection,step,check);
      check();
      const {pending,...rest} = current;
      requireThat(pending === step,"Cycle step changed");
      current = save({...rest,progress:[...rest.progress,outcome]});
      if (outcome.held) break;
    } catch {
      break;
    }
  }
  const clean = !current.pending && current.progress.length === current.steps.length && current.progress.every(step => !step.held);
  const row = save({...current,status:clean ? "complete" : "review",finished:w.now()});
  return {op:"receipt" as const,replay:false,...summary(w,productId,row)};
}
