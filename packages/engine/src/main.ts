// spec/engine/index.md, "Story: Plan a launch from product evidence"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Schema as S } from "effect";
import { discoverJobs } from "./boards.ts";
import { startBoardsEmulator } from "./boards-emulator.ts";
import { openRehearsal, renderCreative } from "./browser.ts";
import { registerAsset } from "./assets.ts";
import { versions } from "./cutdown.ts";
import { deliver, finishUpload, shareMemberPost, syncSocial } from "./delivery.ts";
import { draftMail, mailReviews, pollMail, verifyMail } from "./correspondence.ts";
import { conversations } from "./conversations.ts";
import { dashboard, demo } from "./demo.ts";
import { editVideo, makeVideo, renderVideo } from "./effectcraft.ts";
import { Workspace } from "./engine.ts";
import { parse, requireThat } from "./ledger.ts";
import { playsFor } from "./plays.ts";
import { evaluatePolicy, policyExamples } from "./policy.ts";
import { id, motion, target, text } from "./records.ts";
import { roster } from "./roster.ts";
import { runDue, schedule } from "./schedule.ts";
import { socialExamples } from "./social.ts";
import { channelBrief, channels } from "./strategy.ts";
import { validateTarget } from "./targets.ts";
import { importJobs, inspectOpportunity, motionExamples, testTarget } from "./vertical.ts";
import { visibility } from "./visibility.ts";
import { work } from "./worker.ts";

const help = [
  "pnpm gtm [--db path] [--live] command [product-id] [JSON | @file | -] [--out path]",
  "Simulation is the default. Live data uses a separate ledger. Output paths must be new.",
  "Try pnpm gtm demo for a complete loopback launch and a dashboard.",
  "Without a product ID",
  "  create @examples/launch/product.json   channels   plays motion   policy-examples   policy JSON",
  "  create @launch.json [@target.json]   target-test @examples/targets/contribution.json [@cases.json]",
  "  plays @target.json   qualify @details.json @target.json",
  "  examples   board JSON   qualify @examples/motions/job.json   jobs @examples/motions/lever.json   social-examples",
  "  creative JSON --out card.png   video-create @examples/video/launch.json --out launch.ecproj",
  "  demo-motions --out .autogtm   demo-video --out .autogtm",
  "  video-mix @examples/video/mix.json --out .autogtm/mix.mp4",
  "  video-montage @examples/video/montage.json --out reel.mp4",
  "  video-versions @examples/video/versions.json --out cuts",
  "  video-edit @launch.ecproj JSON --out edit.ecproj   video-render @edit.ecproj --out edit.mp4",
  "With a product ID",
  "  analytics PRODUCT [{\"operation\":\"report\"}]   analytics-serve PRODUCT @settings.json",
  '  audiences PRODUCT   plan PRODUCT {"audienceId":"contributors"}',
  "  mail-send PRODUCT JSON    ad-results PRODUCT JSON",
  "  cycle PRODUCT JSON   prospect-import PRODUCT @examples/launch/prospect-import.json",
  "  company-scout PRODUCT @examples/launch/company-scout.json",
  "  application PRODUCT @examples/motions/application.json [--out packet.json]",
  "  discovery PRODUCT @examples/launch/discovery.json   investor-map PRODUCT @examples/motions/investor-map.json",
  "  video-produce PRODUCT @examples/video/production.json --out NEW_DIR",
  "  video-brief PRODUCT @examples/video/brief.json",
  "  page-reel-status PRODUCT JSON",
  "  release-plan PRODUCT @examples/video/release.json   track-posts PRODUCT JSON",
  "  agenda PRODUCT   outcomes PRODUCT   job-watch PRODUCT @examples/motions/watch.json   experiment PRODUCT   review-handoff PRODUCT JSON",
  "  market-map PRODUCT @examples/launch/market-map.json   video-report PRODUCT   press-watch PRODUCT @examples/launch/press-feed.json",
  "  tools   tools-http   assistant-offer   assistant-offers   assistant-withdraw   plan   replan   brief-review   brief-history   research   research-history   visibility   claim   report   work   attest   campaign-preview   campaign-draft   distribution",
  "  community-seed   community-pull   community-inbox   community-link   community-draft   community-release",
  "  lockdown   unlock   account   challenge   resolve   lease   pause   resume   limits   advance",
  "  contact   contacts   contact-review   roster   stop   forget   apollo-search   apollo-match   apollo-profile   apollo-reconcile   credits",
  "  opportunity   opportunities   opportunity-history   stage-source   stage   asset   asset-review   draft   action   approve   deliver   schedule   run-due   reconcile",
  "  mail-verify   mail-draft   mail-poll   mail-review   history   performance   performance-history   campaign-health   campaign-signal   lookup   reply   measure   simulate-publish   social-metrics   member-share   attribute   audit   status   dashboard --out report.html",
  "See README.md for inputs, service settings, review and recovery.",
].join("\n");

function json(input?: string): unknown {
  requireThat(input, "Provide JSON, @file or - for stdin");
  const raw = input === "-" ? readFileSync(0, "utf8") : input.startsWith("@") ? readFileSync(input.slice(1), "utf8") : input;
  requireThat(Buffer.byteLength(raw) <= 8_000_000, "Input exceeds 8 MB");
  try { return JSON.parse(raw); }
  catch { throw new Error("Invalid JSON input"); }
}

function output(file?: string, ext?: string) {
  requireThat(file && (!ext || file.endsWith(ext)), "Specify --out with a new " + (ext ?? "") + " path");
  return resolve(file);
}

function save(file: string, data: string | Buffer) {
  writeFileSync(file, data, { mode:0o600, flag:"wx" });
  return { output:file, bytes: Buffer.byteLength(data) };
}

async function execute(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals:true, options:{
    live:{type:"boolean"}, db:{type:"string"}, out:{type:"string"}, help:{type:"boolean", short:"h"},
  } });
  const [command, first, second] = positionals;
  const { out, live, db } = values;
  if (!command || values.help || command === "help") return help;
  requireThat(positionals.length <= 3, "Too many arguments. Pass one JSON object or @file.");
  switch (command) {
    case "demo-video": {
      requireThat(!live && !db && !first,"Video examples are isolated rehearsals");
      const { releaseDemo } = await import("./release-demo.ts");
      return releaseDemo(out ?? ".autogtm");
    }
    case "demo-motions": {
      requireThat(!live && !db && !first,"Motion examples are isolated rehearsals");
      const { demonstrateMotions } = await import("./motion-demo.ts");
      return demonstrateMotions(out ?? ".autogtm");
    }
    case "demo":
      requireThat(!live && !db && !first, "Demo always creates its own rehearsal ledger");
      return demo(out ?? ".autogtm");
    case "plays": {
      if (!first?.startsWith("@")) return playsFor(parse(motion, first ?? "product"));
      const adapter = parse(target, json(first));
      validateTarget(adapter);
      return playsFor(adapter);
    }
    case "channels": return Object.fromEntries(channels.map(name => [name, channelBrief(name)]));
    case "examples": return motionExamples;
    case "target-test": return testTarget(json(first), second === undefined ? undefined : json(second));
    case "qualify": return inspectOpportunity(json(first), undefined, second === undefined ? undefined : parse(target, json(second)));
    case "jobs": return importJobs(json(first));
    case "board": {
      const origin = process.env.BOARDS_BASE_URL;
      const local = !origin && !live ? await startBoardsEmulator() : undefined;
      try {
        const result = await discoverJobs(json(first), live ? undefined : local ?? { origin:origin ?? "" });
        return out ? save(output(out, ".json"), JSON.stringify(result)) : result;
      } finally { await local?.close(); }
    }
    case "policy-examples": return policyExamples;
    case "policy": return evaluatePolicy(json(first));
    case "social-examples": {
      const {linkedinExample:linkedin} = await import("./professional.ts");
      const {threadsExample:threads} = await import("./threads.ts");
      const {pinsExample:pinterest} = await import("./pins.ts");
      return {...socialExamples,linkedin,threads,pinterest};
    }
    case "creative": {
      const brief = parse(S.Struct({ kind:S.Literals(["image","video"]), body:text }), json(first));
      const file = output(out, brief.kind === "image" ? ".png" : ".webm");
      const result = await renderCreative(brief.kind, brief.body);
      return { ...save(file, Buffer.from(result.data,"base64")), mediaType: result.mediaType };
    }
    case "video-create": case "video-edit": {
      const project = command === "video-create" ? makeVideo(json(first)) : editVideo({ project:json(first), changes:json(second) });
      return save(output(out,".ecproj"), JSON.stringify(project));
    }
    case "video-montage": {
      const { montage } = await import("./montage.ts");
      return montage(json(first), out ?? "");
    }
    case "video-versions": {
      const directory = output(out);
      const batch = versions(json(first));
      mkdirSync(directory,{mode:0o700});
      for (const clip of batch.versions) {
        save(join(directory,clip.projectFile),JSON.stringify(clip.project));
        if (clip.vtt && clip.vttFile) save(join(directory,clip.vttFile),clip.vtt);
      }
      const manifest = save(join(directory,"manifest.json"),JSON.stringify(batch.manifest,null,2));
      return { directory, manifest, count:batch.versions.length };
    }
    case "video-mix": {
      const {mixVideo} = await import("./audio.ts");
      return mixVideo(json(first),out ?? "");
    }
    case "video-render": return renderVideo(json(first), output(out,".mp4"));
  }
  return workspaceCommand(command, first, second, db, out, !!live);
}

async function workspaceCommand(command: string, first: string | undefined, second: string | undefined,
  db: string | undefined, out: string | undefined, live: boolean) {
  const file = db ?? (live ? ".autogtm/live.sqlite" : ".autogtm/simulation.sqlite");
  const w = new Workspace(file, !live);
  try {
    if (command === "create") return w.create(json(first), second === undefined ? undefined : json(second));
    const key = parse(id, first);
    if (command === "tools") {
      requireThat(!second && !out, "Start the tool server with one product ID");
      const { serveAssistant } = await import("./assistant-tools.ts");
      await serveAssistant(w,key);
      return;
    }
    const value = second === undefined ? {} : json(second);
    switch (command) {
      case "mail-send": {
        const { sendMail } = await import("./mail.ts");
        return await sendMail(w,key,value);
      }
      case "ad-results": {
        const { adResults } = await import("./ad-results.ts");
        return adResults(w,key,value);
      }
      case "company-scout": {
        const { companyScout } = await import("./company-scout.ts");
        return await companyScout(w,key,value);
      }
      case "application": {
        const { application } = await import("./application.ts");
        const result = await application(w,key,value);
        if (!out) return result;
        requireThat(result.acknowledged, "Review the application before exporting a private copy");
        return save(output(out,".json"), JSON.stringify(result.packet,null,2));
      }
      case "video-produce": {
        const { produceVideo } = await import("./production.ts");
        return await produceVideo(w,key,value,out);
      }
      case "page-reel-status": {
        const { pageReelEvidence } = await import("./page-reels.ts");
        return pageReelEvidence(w,key,parse(S.Struct({id}),value).id);
      }
      case "cycle": {
        const { cycle } = await import("./cycle.ts");
        return await cycle(w,key,value);
      }
      case "discovery": {
        const { discovery } = await import("./discovery.ts");
        return await discovery(w,key,value);
      }
      case "investor-map": {
        const { investorMap } = await import("./investor-map.ts");
        return investorMap(w,key,value);
      }
      case "video-brief": {
        const { videoBrief } = await import("./video-brief.ts");
        return videoBrief(w,key,value,out);
      }
      case "prospect-import": {
        const { prospectImport } = await import("./prospect-import.ts");
        return prospectImport(w,key,value);
      }
      case "release-plan": {
        const { releasePlan } = await import("./release-plan.ts");
        return releasePlan(w,key,value);
      }
      case "track-posts": {
        const { trackPosts } = await import("./release-plan.ts");
        return await trackPosts(w,key,value);
      }
      case "job-watch": {
        const { jobWatch } = await import("./job-watch.ts");
        return await jobWatch(w,key,value);
      }
      case "agenda": {
        const { agenda } = await import("./agenda.ts");
        return agenda(w,key,value);
      }
      case "outcomes": {
        const { outcomes } = await import("./outcomes.ts");
        return outcomes(w,key,value);
      }
      case "experiment": {
        const { experiment } = await import("./experiment.ts");
        return experiment(w,key,value);
      }
      case "review-handoff": {
        requireThat(process.stdin.isTTY && process.stderr.isTTY, "Open supervised review from a local terminal");
        const { reviewHandoff } = await import("./handoff.ts");
        return await reviewHandoff(w,key,value);
      }
      case "video-report": {
        const {creativeReport} = await import("./creative-report.ts");
        return w.store.transaction(() => creativeReport(w.tables(key),w.now(),value));
      }
      case "market-map": {
        const {marketMap} = await import("./market-map.ts");
        return marketMap(w,key,value);
      }
      case "press-watch": {
        const {pressWatch} = await import("./press-watch.ts");
        return await pressWatch(w,key,value);
      }
      // spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
      case "analytics": {
        const { analyticsCommand } = await import("./analytics.ts");
        const result = analyticsCommand(w,key,second === undefined ? { operation:"report" } : value);
        return out ? save(output(out,".json"),JSON.stringify(result,null,2)) : result;
      }
      case "analytics-serve":
      case "tools-http": {
        requireThat(!out,"Provide one settings document");
        const analytics = command === "analytics-serve";
        const server = analytics
          ? await (await import("./analytics.ts")).startCollector(w,key,value)
          : await (await import("./assistant-http.ts")).startAssistantHttp(w,key,value);
        process.stderr.write((analytics ? "Local analytics collector " : "Local MCP transport ") + server.endpoint + "\n");
        await new Promise<void>(resolve => {
          const close = () => { void server.close().finally(resolve); };
          process.once("SIGINT",close);
          process.once("SIGTERM",close);
        });
        return;
      }
      case "distribution": {
        const { distribution } = await import("./distribution.ts");
        return distribution(w,key,value);
      }
      case "schedule": return schedule(w,key);
      case "run-due": return await runDue(w,key,value);
      case "roster": return roster(w,key,value);
      case "visibility": {
        const report = visibility(w,key,value);
        return out ? save(output(out,".json"),JSON.stringify(report,null,2)) : report;
      }
      case "community-seed": case "community-pull": case "community-inbox":
      case "community-link": case "community-draft": case "community-release": {
        const origin = process.env.COMMUNITY_BASE_URL;
        requireThat(live || origin, "Use the original local COMMUNITY_BASE_URL service");
        const service = conversations(w,key,live ? "live" : { origin:origin ?? "" });
        if (command === "community-seed") return await service.seed(value);
        if (command === "community-pull") return await service.pull(value);
        if (command === "community-inbox") return service.inbox(value);
        if (command === "community-link") return service.link(value);
        if (command === "community-draft") return service.draft(value);
        return await service.release(value);
      }
      case "mail-verify": return await verifyMail(w,key,value);
      case "mail-draft": return await draftMail(w,key,value);
      case "mail-review": return mailReviews(w,key);
      case "mail-poll": return await pollMail(w,key,value);
      case "dashboard": return dashboard(w, key, output(out, ".html"));
      case "work": return await work(w, key, value);
      case "claim": return w.claim(key, value);
      case "research": return await w.research(key, value);
      case "apollo-search": return await w.apollo(key).search(value);
      case "apollo-match": return await w.apollo(key).enrich(value);
      case "apollo-reconcile": return w.apollo(key).reconcile(value);
      case "apollo-profile": return w.apollo(key).contact(parse(S.Struct({id}),value).id);
      case "credits": return w.apollo(key).usage();
      case "asset": return registerAsset(w, key, value);
      case "simulate-publish": return await finishUpload(w,key,value);
      case "member-share": return await shareMemberPost(w,key,value);
      case "social-metrics": return await syncSocial(w,key,value);
      case "lookup": {
        const origin = process.env.MARKETING_BASE_URL;
        requireThat(!live && origin, "Lookup needs the original local MARKETING_BASE_URL service");
        const action = w.tables(key).actions.get(parse(S.Struct({id}), value).id);
        const browser = await openRehearsal({ origin, namespace:key });
        try { return await browser.lookup(action.packet); }
        finally { await browser.close(); }
      }
      case "deliver": return await deliver(w, key, value);
      default: return w.run(key, command, value);
    }
  } finally {
    w.close();
  }
}

if (import.meta.main) {
  try {
    const result = await execute(process.argv.slice(2));
    if (result !== undefined) process.stdout.write((typeof result === "string" ? result : JSON.stringify(result,null,2)) + "\n");
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0,1200) : "Command failed";
    process.stderr.write(JSON.stringify({ error:message }) + "\n");
    process.exitCode = 1;
  }
}
