import { Schema as S } from "effect";
import { hasEvidence, holdAccount, launchReady, mayInspect } from "../gen/engine.ts";
import { assistantCampaigns } from "./assistant-outreach.ts";
import { attest, queue } from "./agents.ts";
import { reviewBrief, revisionHash, verifyReferences } from "./revisions.ts";
import { forgetCommunity } from "./conversations.ts";
import { forgetAnalytics } from "./analytics.ts";
import { campaign } from "./campaign.ts";
import { reviewAsset } from "./assets.ts";
import { campaignHealth, campaignOutcome, campaignOutcomeClaim } from "./spending.ts";
import { active, enroll, lease, operator } from "./authority.ts";
import { addContact, block, canonical, isSuppressed, receive, reviewContact, sourceUrl, stopContact } from "./contacts.ts";
import { approve, propose, reserved, settle } from "./dispatch.ts";
import { enrichment } from "./enrichment.ts";
import { fingerprint, Ledger, parse, requireThat } from "./ledger.ts";
import { amount, brief, clock, collections, defaults, id, label, limits, target, text, product as productRecord, type Tables } from "./records.ts";
import { attribute, measure, observePerformance, snapshot } from "./report.ts";
import { inspectHtml, inspectPages, withResearchBrowser, type PageEvidence, type ResearchBrowser } from "./research.ts";
import { planLaunch } from "./strategy.ts";
import { advance, forgetQualifications, listOpportunities, qualify, stageSource } from "./opportunities.ts";

const key = S.Struct({ id });
const withEvidence = S.Struct({ id, evidence: text });

// spec/engine/index.md, "Story: Plan a launch from product evidence"
export class Workspace {
  readonly store: Ledger;
  readonly simulated: boolean;
  readonly meta: ReturnType<typeof this.metadata>;

  // spec/engine/index.md, "Story: Research markets and search visibility"
  static readonly withResearchBrowser = withResearchBrowser;
  readonly researchBrowser?: ResearchBrowser;

  constructor(path: string, simulated = true, researchBrowser?: ResearchBrowser) {
    this.researchBrowser = researchBrowser;
    this.store = new Ledger(path);
    this.simulated = simulated;
    this.meta = this.metadata();
    try {
      this.store.transaction(() => {
        const prior = this.meta.find("clock");
        if (prior) requireThat(prior.simulated === simulated, "Cannot mix simulated and live data");
        const principal = simulated ? "simulation" : operator(path, !prior);
        if (prior && !simulated) requireThat(prior.principal === principal, "Unauthorized workspace operator");
        this.store.principal = principal;
        if (!prior) this.meta.put("clock", { simulated, time:0, principal }, Date.now(), "workspace created");
        else {
          if (simulated && prior.principal === undefined) {
            this.meta.put("clock", { ...prior, principal }, this.now(), "restored simulation identity");
          }
          this.purge(this.now());
        }
      });
    } catch (error) {
      this.close();
      throw error;
    }
  }
  private metadata() { return this.store.collection("workspace", "mode", clock); }
  close() { this.store.close(); }
  now() { return this.meta.get("clock").time || Date.now(); }

  create(value: unknown, adapter?: unknown) {
    const input = parse(S.Struct({ brief, limits: S.optionalKey(limits) }), value);
    requireThat(adapter === undefined || !input.brief.target, "Supply one target adapter");
    const info = adapter === undefined ? input.brief : { ...input.brief, target: parse(target, adapter) };
    const tables = collections(this.store, info.id);
    sourceUrl(info.url);
    requireThat(info.id !== "workspace" && launchReady(info.name, info.audience, info.markets.length, info.goals.length, info.channels.length),
      "Missing product, markets, audience, goals or channels");
    requireThat(new Set(info.channels).size === info.channels.length, "Duplicate channel");
    const tasks = planLaunch(info);
    const version = fingerprint(tasks);
    return this.store.transaction(() => {
      requireThat(!tables.products.find(info.id), "Product already exists");
      const created = this.now();
      verifyReferences(info,created);
      const product = tables.products.put(info.id, { brief: info, limits: input.limits ?? defaults, paused: false, created, version }, created, "planned");
      return { product, tasks: tasks.length };
    });
  }

  tables(productId: string) {
    const tables = collections(this.store, parse(id, productId));
    tables.products.get(productId);
    return tables;
  }

  // spec/engine/index.md, "Story: Enrich a selected professional through Apollo"
  apollo(productId: string) {
    return enrichment(this.store, this.tables(productId), productId, this.simulated, () => this.now());
  }

  purge(at: number) {
    for (const product of this.store.collection("workspace", "product", productRecord).list()) {
      this.apollo(product.brief.id).purge(at);
    }
  }

  // spec/engine/index.md, "Story: Research markets and search visibility"
  async research(productId: string, value: unknown) {
    const tables = this.tables(productId);
    const input = parse(S.Union([S.Struct({ intent:S.Literal("public-read"), urls: S.mutable(S.Array(label)).check(S.isMinLength(1), S.isMaxLength(20)) }),
      S.Struct({ url: label, html: S.NonEmptyString.check(S.isMaxLength(2_000_000)) })]), value);
    requireThat(mayInspect("urls" in input,"intent" in input && input.intent === "public-read",!active(tables,productId)), "Research paused or missing public read intent");
    const observations = "urls" in input ? await inspectPages(input.urls, this.researchBrowser)
      : [await inspectHtml(input.url, input.html, this.researchBrowser)];
    return this.store.transaction(() => {
      requireThat(active(tables, productId), "Research paused");
      return observations.map(row => this.observe(tables, row, "urls" in input ? "page" : "document"));
    });
  }

  private observe(tables: Tables, row: PageEvidence, origin: "page" | "document") {
    const at = this.now();
    const usable = hasEvidence(row.url, row.facts.length, !!row.error);
    const entry = { ...row, at, usable, origin };
    const key = fingerprint(!this.simulated && origin === "document" ? ["document",row.url] : row.url);
    const prior = tables.research.find(key);
    if (prior && !tables.captures.find(fingerprint(prior))) tables.captures.put(fingerprint(prior),prior,at,"previous evidence");
    if (!tables.captures.find(fingerprint(entry))) tables.captures.put(fingerprint(entry),entry,at,"evidence capture");
    return tables.research.put(key,entry,at,usable ? "evidence" : "unavailable");
  }

  // spec/engine/index.md, "Story: Coordinate parallel agents"
  claim(productId: string, value: unknown) {
    const input = parse(S.Struct({ agent: label, taskId: S.optionalKey(id), audienceId: S.optionalKey(id) }), value);
    return this.store.transaction(() => queue(this.tables(productId), productId, this.now()).claim(input.agent, input.taskId, input.audienceId));
  }

  run(productId: string, command: string, value: unknown = {}) {
    const tables = this.tables(productId);
    return this.store.transaction(() => {
      const product = tables.products.get(productId);
      const at = this.now();
      switch (command) {
        case "advance": {
          requireThat(this.simulated, "The live clock cannot be changed");
          const { milliseconds } = parse(S.Struct({ milliseconds: amount }), value);
          const advanced = this.meta.put("clock", { simulated: true, time: at + milliseconds, principal: this.store.principal }, at, "simulation clock");
          this.purge(advanced.time);
          return advanced;
        }
        case "pause": case "resume": {
          const { reason } = parse(S.Struct({ reason: label }), value);
          return tables.products.put(productId, { ...product, paused: command === "pause" }, at, command + " " + fingerprint(reason));
        }
        case "limits": return tables.products.put(productId, { ...product, limits: parse(limits, value) }, at, "limits changed");
        case "brief-review": {
          const result = reviewBrief(tables,productId,value,at);
          if (result.committed) this.purge(at);
          return result;
        }
        case "brief-history": return tables.revisions.list();
        case "research-history": {
          const {url} = parse(S.Struct({url:label}),value);
          return tables.captures.list().filter(entry => entry.url === url);
        }
        case "audiences": return product.brief.audiences ?? [];
        case "plan": {
          const { audienceId } = parse(S.Struct({ audienceId: S.optionalKey(id) }), value);
          const tasks = queue(tables, productId, at).tasks.filter(task => !audienceId || task.audienceId === audienceId);
          requireThat(tasks.length, "Unknown audience for this product");
          return tasks;
        }
        case "replan": {
          const version = revisionHash(planLaunch(product.brief),product.revision);
          requireThat(parse(S.Struct({ version: id }), value).version === version, "Review the current plan version first");
          return tables.products.put(productId, { ...product, version }, at, "plan reviewed");
        }
        case "assistant-offer": return assistantCampaigns(this,productId).offer(value);
        case "assistant-withdraw": return assistantCampaigns(this,productId).withdraw(value);
        case "assistant-offers": return assistantCampaigns(this,productId).list();
        case "attest": return attest(tables, productId, value, at);
        case "report": {
          const input = parse(S.Struct({ taskId: id, token: id, report: S.Json }), value);
          return queue(tables, productId, at).report(input.taskId, input.token, input.report);
        }
        // spec/engine/index.md, "Story: Freeze operations and separate product accounts"
        case "lockdown": case "unlock": {
          const input = parse(S.Struct({ reason:text, reviewer:label }), value);
          return tables.control.put("lockdown", { locked:command === "lockdown", reviewer:input.reviewer, at,
            reasonDigest:fingerprint(input.reason) }, at, command);
        }
        case "account": return enroll(tables, productId, value, at);
        // spec/engine/index.md, "Story: Lease a healthy account and resolve takeover"
        case "challenge": case "resolve": {
          const input = parse(withEvidence, value);
          const account = tables.accounts.get(input.id);
          const device = tables.devices.find(input.id);
          if (device) tables.devices.put(input.id, { ...device, expires:0 }, at, "invalidate device lease");
          requireThat(holdAccount(command === "challenge", account.takeover), "Account is not challenged");
          return tables.accounts.put(input.id, { ...account, takeover: command === "challenge" }, at,
            command + " " + fingerprint(input.evidence));
        }
        case "lease": return lease(tables, productId, value, at);
        // spec/engine/index.md, "Story: Qualify companies and manage introductions"
        case "contact": return addContact(tables, productId, value, at);
        case "contact-review": return reviewContact(tables,productId,value,at);
        case "contacts": {
          const filter = parse(S.Struct({ company: S.optionalKey(label), segment: S.optionalKey(label), role: S.optionalKey(label), industry: S.optionalKey(label) }), value);
          return tables.contacts.list().filter(row => Object.entries(filter).every(([field,v]) => Reflect.get(row,field) === v))
            .map(row => ({ ...row, suppressed: isSuppressed(tables, row.profiles) })).sort((a,b) => b.score - a.score);
        }
        case "forget": {
          const { id: contactId } = parse(key, value);
          const contact = tables.contacts.get(contactId);
          const related = tables.actions.list().filter(row => row.packet.contactId === contactId);
          requireThat(!related.some(reserved), "Reconcile pending actions before erasing");
          block(tables, contact.profiles, at, "erased");
          forgetCommunity(this,productId,contactId,at);
          forgetAnalytics(tables,contactId,at);
          const targets = new Set(Object.values(contact.profiles).map(v => canonical("email",v)));
          for (const account of tables.accounts.list()) {
            if (!account.mail) continue;
            const allowlist = account.mail.allowlist.filter(item => !targets.has(canonical("email",item)));
            if (allowlist.length !== account.mail.allowlist.length) tables.accounts.put(account.id,
              { ...account, mail:{...account.mail, allowlist} },at,"forgotten recipient removed");
          }
          for (const action of related) {
            const { packet } = action;
            if (tables.mail.find(packet.id)) tables.mail.erase(packet.id, at);
            const erased = "withheld-" + fingerprint(contactId);
            tables.actions.put(packet.id, { state:action.state, fingerprint:action.fingerprint, created:action.created, erased:true,
              ...(action.reservedAt ? { reservedAt:action.reservedAt } : {}), ...(action.verifiedAt ? { verifiedAt:action.verifiedAt } : {}),
              ...(action.receipt ? { receiptHash:fingerprint(action.receipt) } : {}),
              packet:{ id:packet.id, accountId:packet.accountId, productId, accountHash:packet.accountHash, campaign:packet.campaign,
                channel:packet.channel, kind:packet.kind, sender:"withheld", body:"withheld", source:"withheld", contactId:erased, target:"withheld" }
            }, at, "erased contact copy");
            for (const outcome of tables.results.list().filter(row => row.actionId === packet.id)) {
              tables.results.put(outcome.id, { ...outcome, evidence:"withheld" }, at, "erased attribution evidence");
            }
          }
          forgetQualifications(tables, contactId, at);
          if (tables.permissions.find(contactId)) tables.permissions.erase(contactId,at);
          tables.contacts.erase(contactId, at);
          this.purge(at);
          return { erased: true };
        }
        // spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
        case "opportunity": return qualify(tables, productId, value, at);
        case "opportunity-history": {
          const { id } = parse(key, value);
          return tables.qualifications.list().filter(row => row.id === id);
        }
        case "stage-source": return stageSource(tables, productId, value, at);
        case "stage": return advance(tables, productId, value, at);
        case "opportunities": return listOpportunities(tables, productId, at);
        case "campaign-preview": case "campaign-draft":
          return campaign(tables, productId, value, at, this.simulated, command === "campaign-draft");
        case "asset-review": return reviewAsset(tables, value, at);
        case "campaign-health": return campaignHealth(tables, parse(S.Struct({ campaign:id }), value).campaign);
        case "campaign-signal": {
          const { signal, ...evidence } = parse(S.Struct({ signal:campaignOutcome, url:text, observedOn:label, reviewer:label, note:text }), value);
          return attest(tables, productId, { ...evidence, claim:campaignOutcomeClaim(signal) }, at);
        }
        case "draft": return propose(tables, productId, value, at, this.simulated);
        case "action": return tables.actions.get(parse(key, value).id);
        case "approve": return approve(tables, value, at);
        case "reconcile": return settle(tables, value, at);
        // spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
        case "reply": case "stop": {
          const result = command === "reply" ? receive(tables, value, at) : stopContact(tables, value, at);
          this.purge(at);
          return result;
        }
        case "attribute": return attribute(tables, value, at);
        case "performance": return observePerformance(tables,value,at);
        case "performance-history": {
          const { id } = parse(key, value);
          return tables.performance.list().filter(row => row.actionId === id).sort((a,b) => a.observed - b.observed);
        }
        case "history": {
          const input = parse(key, value);
          return tables.samples.list().filter(row => row.actionId === input.id).sort((a,b) => a.observed - b.observed);
        }
        case "measure": return measure(tables, value, at);
        case "audit": return { ...this.store.verify(), activity: this.store.activity(productId) };
        case "status": return { settings: product, creative:tables.creative.list(), control:tables.control.find("lockdown"), accountDetails: tables.accounts.list().map(({mail,...details}) => ({...details,...(mail ? {mail:{enabled:mail.enabled,configured:mail.configured,verifiedAt:mail.verifiedAt,recipients:mail.allowlist.length}} : {})})), research: tables.research.list(), replies: tables.replies.list(),
          outcomes: tables.results.list(), media: tables.media.list(), credits: this.apollo(productId).usage(),
          ...snapshot(tables, productId, at, this.simulated) };
        default: throw new Error("Unknown workspace command " + command);
      }
    });
  }
}
