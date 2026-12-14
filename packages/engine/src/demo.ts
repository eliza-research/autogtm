// spec/engine/index.md, "Story: Rehearse channel actions in the browser"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Schema as S } from "effect";
import { agenda } from "./agenda.ts";
import { experimentSummary } from "./experiment.ts";
import { registerAsset } from "./assets.ts";
import { makeVideo, renderVideo } from "./effectcraft.ts";
import { openRehearsal } from "./browser.ts";
import { renderDashboard } from "./dashboard.ts";
import { deliver } from "./delivery.ts";
import { Workspace } from "./engine.ts";
import { parse, requireThat } from "./ledger.ts";
import { accountInput, brief, draft, limits, prospect } from "./records.ts";
import { snapshot } from "./report.ts";
import { socialExamples } from "./social.ts";

function example(name: string): unknown {
  return JSON.parse(readFileSync(new URL("../../../examples/launch/" + name + ".json", import.meta.url), "utf8"));
}

// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
export function dashboard(workspace: Workspace, productId: string, output: string) {
  requireThat(output.endsWith(".html"), "Use a new .html path");
  const view = workspace.store.transaction(() => {
    const report = snapshot(workspace.tables(productId), productId, workspace.now(), workspace.simulated);
    const work = agenda(workspace,productId,{limit:1});
    const {stop,hold,review,descriptive} = experimentSummary(workspace,productId);
    return { ...report, operations: {
      pending:work.total, safety:work.groups.safety ?? 0, receipts:work.groups.receipts ?? 0, publishing:work.groups.publishing ?? 0,
      stop,hold,review,descriptive,
    } };
  });
  writeFileSync(output, renderDashboard(view), { flag: "wx", mode: 0o600 });
  return { output: resolve(output), simulated: workspace.simulated, totals: view.totals };
}

export async function demo(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(resolve(folder), "rehearsal-"));
  const db = join(dir, "simulation.sqlite");
  const w = new Workspace(db);
  try {
    const config = parse(S.Struct({ brief, limits }), example("product"));
    const account = parse(accountInput, example("account"));
    const first = parse(prospect, example("prospect"));
    const invite = parse(draft, example("message"));
    const id = config.brief.id;
    const tablesFor = () => w.tables(id);
    const { tasks } = w.create({ ...config, limits: { ...config.limits, armed: true } });
    const run = (command: string, value: unknown) => w.run(id, command, value);
    const [evidence] = await w.research(id, { url: invite.source, html:
      "<title>Field Notes</title><h1>Explore the market on foot</h1><p>Our pilot pairs independent sellers with a short audio walk.</p>" });
    const claim = w.claim(id, { agent: "researcher" });
    run("report", { taskId: claim.taskId, token: claim.token, report: {
      status: "ready", deliverables: claim.deliverables.map((name, index) => ({ name, sourceIds: ["pilot"],
        content: index ? "Test whether visitors want to hear more about individual sellers." : "An independent market is the first pilot." })),
      sources: [{ id: "pilot", url: invite.source, observedOn: new Date(evidence.at).toISOString().slice(0,10),
        claim: evidence.facts[0] }], gaps: [], nextStep: "Qualify the first venue.",
    } });
    run("account", account);
    for (const [channel, sender] of [["x","Field Notes"],["meta-ads","Field Notes Studio"],["youtube","Field Notes Walks"]]) {
      run("account", { ...account, id:channel, channel, sender, ...(channel === "x" ? {providerId:socialExamples.x.accountId} : {}) });
    }
    run("contact", first);
    run("contact", { ...first, id:"ravi", name:"Ravi Demo", company:"Sample Art Hall", profiles:{email:"ravi@hall.example"} });
    const apollo = w.apollo(id);
    const [selected] = await apollo.search(example("apollo"));
    const { person } = await apollo.enrich({ id:selected.row.id, fingerprint:selected.fingerprint,
      reviewer:"Rehearsal operator", adultConfirmed:true });
    const profile = apollo.contact(person.id);
    run("contact", { ...first, ...profile, id:"research", segment:"Technology", nextStep:"Check fit before requesting an introduction",
      permission: "Research only", industry:"Software" });
    const video = makeVideo(JSON.parse(readFileSync(new URL("../../../examples/video/launch.json", import.meta.url), "utf8")));
    const project = join(dir, "trailer.ecproj");
    writeFileSync(project, JSON.stringify(video), { flag:"wx", mode:0o600 });
    const media = await renderVideo(video, join(dir, "trailer.mp4"));
    registerAsset(w, id, {id:"market-walk", path:media.output, description:"Field Notes trailer"});
    run("asset-review", {id:"market-walk", stage:"VideoScript", evidence:"Sample script"});
    run("asset-review", {id:"market-walk", stage:"VideoVoiceRender", safetyLintPass:true, evidence:"Simulated safety inspection"});
    run("asset-review", {id:"market-walk", stage:"VideoQa", qaApproved:true, evidence:"Simulated creative approval"});
    const browser = await openRehearsal();
    try {
      async function rehearse(input: typeof draft.Type) {
        run("draft", input);
        const { fingerprint } = tablesFor().actions.get(input.id);
        const approval = { id:input.id, fingerprint };
        run("approve", { ...approval, reviewer:"Local rehearsal" });
        const { action } = await deliver(w, id, { ...approval, intent:"rehearse" }, { browser });
        requireThat(action.state.phase === "Confirmed", "Inspect the rehearsal receipt for " + input.id);
        return action;
      }
      await rehearse({ ...invite, scenario:"positive" });
      await rehearse({ ...invite, id:"venue", contactId:"ravi", scenario:"stop", body:invite.body.replace("Mira,", "Ravi,") });
      const copy = { campaign:invite.campaign, body:"Hear the market wake up on a three-minute audio walk.", source:invite.source,
        rights:"Original campaign", review:"Demo rights review", target:"Independent venues" };
      await rehearse({ ...copy, id:"social", channel:"x", accountId:"x", kind:"post", target:"public", provider:true });
      await rehearse({ ...copy, id:"promo", campaign:"public-awareness", channel:"meta-ads", accountId:"meta-ads", kind:"ad", amountCents:1200 });
      await rehearse({ ...copy, id:"trailer", asset:"market-walk", channel:"youtube", accountId:"youtube", kind:"post" });
      run("measure", { actionId:"trailer", observed:w.now(), views:198, completions:52, watchSeconds:1010,
        likes:12, comments:4, shares:9, evidence:"Synthetic viewing report" });
      run("attribute", { id:"sale", event:"sale", actionId:invite.id, evidence:"Synthetic paid pilot", valueCents:45000 });
      run("attribute", { id:"signup", event:"signup", actionId:"promo", evidence:"Synthetic registration" });
    } finally {
      await browser.close();
    }
    return { db, id, tasks, media, project, ledger:w.store.verify(), ...dashboard(w, id, join(dir, "dashboard.html")) };
  } finally {
    w.close();
  }
}
