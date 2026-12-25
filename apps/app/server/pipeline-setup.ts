// spec/app/index.md, "Story: Set up projects, accounts and domains"
import { promises as dns } from "node:dns";
import { Schema as S } from "effect";
import { domainCheckable } from "../gen/app.ts";
import { type AccountRow, accountTypes, type DomainReport, type DomainRow } from "../src/console/view.ts";
import { EngineFailure } from "./engine-runner.ts";
import { isRecord, num, optStr, str } from "./ledger-reader.ts";
import { operatorName, saveOperator } from "./operator.ts";
import type { Scope } from "./pipeline-bridge.ts";

type Body = Record<string, unknown>;
export interface Audit {
  reachable(domain: string): Promise<boolean>;
  check(domain: string): Promise<unknown>;
}
type Record_ = DomainReport["setups"][number]["records"][number];

const refuse = (status: number, message: string): never => { throw new EngineFailure(status, message); };
const rows = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : [];
const doc = (value: unknown): Body => isRecord(value) ? value : {};
const reservedName = /(?:^|\.)(?:example|test|invalid|localhost|local)$|(?:^|\.)example\.(?:com|net|org)$/u;

async function projectStatus({ engine, flags }: Scope, id: string) {
  return doc(await engine.read([...flags, "status", id]));
}
const roster = async ({ engine, flags }: Scope, id: string) => doc(await engine.read([...flags, "accounts", id]));

// spec/engine/index.md, "Projects are kept outside the codebase"
async function accounts(current: Scope, id: string): Promise<{ accounts: AccountRow[] }> {
  const [status, listed] = await Promise.all([projectStatus(current, id), roster(current, id)]);
  const states = new Map(rows(status.accounts).map(row => [str(row.id), str(row.status, "ready")]));
  const kept = rows(listed.accounts);
  const enrolled = rows(status.accountDetails);
  const saved = (row: Body | undefined): Pick<AccountRow, "profile" | "owner" | "vaultItem" | "login" | "accountType" | "label" | "notes"> => {
    const login = str(row?.login);
    return {
      profile: optStr(row?.profile), owner: optStr(row?.owner), vaultItem: optStr(row?.vaultItem),
      login: login === "ready" || login === "needs-login" || login === "warming" ? login : "unknown",
      accountType: accountTypes.find(kind => kind === row?.accountType) ?? null, label: optStr(row?.label), notes: optStr(row?.notes),
    };
  };
  return {
    accounts: [
      ...enrolled.map(row => ({
        id: str(row.id), channel: str(row.channel), sender: str(row.sender), status: states.get(str(row.id)) ?? "ready",
        dailyCap: num(row.dailyCap), warmupDay: num(row.warmupDay), ...saved(kept.find(item => str(item.id) === str(row.id))),
      })),
      ...kept.filter(item => !enrolled.some(row => str(row.id) === str(item.id))).map(item => ({
        id: str(item.id), channel: str(item.channel), sender: str(item.sender), status: "not enrolled", dailyCap: 0, warmupDay: 0, ...saved(item),
      })),
    ],
  };
}

const live: Audit = {
  async reachable(domain) {
    try {
      await dns.resolveNs(domain);
      return true;
    } catch (error) {
      const code = isRecord(error) ? str(error.code) : "";
      return code === "ENOTFOUND" || code === "ENODATA";
    }
  },
  check: () => Promise.reject(new EngineFailure(502, "No domain check is available.")),
};

const reports = new Map<string, DomainReport>();
export const forgetReports = () => { reports.clear(); };

function report(domain: string, raw: unknown, reachable: boolean, checkedAt: number): DomainReport {
  const result = doc(raw);
  const [mx, spf, dmarc, dkim] = [result.mx, result.spf, result.dmarc, result.dkim].map(doc);
  const state = (found: boolean) => reachable ? found ? "ok" as const : "missing" as const : "unknown" as const;
  const selectors = Array.isArray(dkim.verifiedSelectors) ? dkim.verifiedSelectors.map(item => str(item)) : [];
  return {
    domain, checkedAt, provider: optStr(mx.providerHint), grade: reachable ? str(result.grade, "F") : "",
    state: !reachable ? "unknown" : result.readyForColdEmail === true ? "ready" : "fix",
    checks: [
      { name: "MX", state: state(mx.valid === true), detail: rows(mx.records).map(row => str(row.exchange)).join(", ") },
      { name: "SPF", state: state(spf.valid === true), detail: str(spf.record) },
      { name: "DMARC", state: state(dmarc.valid === true), detail: str(dmarc.record) },
      { name: "DKIM", state: state(selectors.length > 0), detail: selectors.join(", ") },
    ],
    fixes: reachable ? rows(result.fixes).map(row => ({
      type: str(row.recordType), host: str(row.host), issue: str(row.issue), record: str(row.suggestedRecord),
    })) : [],
    setups: rows(result.providerBlueprints).map(setup => ({
      id: str(setup.id), name: str(setup.name), summary: str(setup.summary),
      records: rows(setup.records).map((row): Record_ => ({
        type: str(row.type), host: str(row.host), value: str(row.value), purpose: str(row.purpose),
        ...(typeof row.priority === "number" ? { priority: row.priority } : {}),
      })),
    })),
  };
}

// spec/app/index.md, "A domain check covers only the project's own domains"
async function domains(current: Scope, id: string): Promise<{ domains: DomainRow[] }> {
  return {
    domains: rows((await roster(current, id)).domains).map(row => {
      const domain = str(row.domain);
      const shared = row.freeMailbox === true;
      const reserved = reservedName.test(domain);
      return {
        domain, checkable: domainCheckable(true, shared, reserved), report: reports.get(domain) ?? null,
        note: shared ? "A free mailbox. Its provider manages the records." : reserved ? "A made-up name for practice." : "",
      };
    }),
  };
}

async function checkDomain(current: Scope, id: string, domain: string) {
  const known = (await domains(current, id)).domains.find(row => row.domain === domain);
  if (!known?.checkable) return refuse(400, "Check only this project's own website and email domains.");
  const audit = current.audit ?? { ...live, check: name => current.engine.read(["check-domain", JSON.stringify({ domain: name })]) };
  const reachable = await audit.reachable(domain);
  reports.set(domain, report(domain, reachable ? await audit.check(domain) : {}, reachable, Date.now()));
  return domains(current, id);
}

// spec/engine/index.md, "Share progress without delegating dispatch"
async function sync(current: Scope, id: string, method: string, body: Body) {
  const { engine, flags } = current;
  const reviewer = str(body.reviewer);
  const read = async () => doc(await engine.read([...flags, "prospect-sync", id]));
  const before = await read();
  const base = optStr(before.digest);
  const input = body.op === "export" ? { op: "export", base, reviewer }
    : body.op === "import" ? { op: "import", base, reviewer, snapshot: body.snapshot } : undefined;
  if (method === "POST" && !input) return refuse(400, "Choose to prepare or read a handoff.");
  const status = method === "POST" && input ? doc(await engine.write([...flags, "prospect-sync", id], input)) : before;
  const snapshot = isRecord(status.snapshot) ? status.snapshot : null;
  return {
    role: str(status.role), digest: optStr(status.digest), next: str(status.next),
    briefMatches: typeof status.briefMatches === "boolean" ? status.briefMatches : null,
    snapshot: snapshot && { sequence: num(snapshot.sequence), asOf: num(snapshot.asOf) },
    handoff: snapshot ? JSON.stringify(snapshot, null, 2) : null,
  };
}

const words = S.NonEmptyString;
const newProject = S.Struct({
  name: words, url: words, offer: words, audience: words, goal: words, markets: S.NonEmptyArray(words),
  motion: S.optionalKey(S.Literals(["product", "job", "recruit", "gpu", "fundraise"])),
  gmail: S.optionalKey(words), postalAddress: S.optionalKey(words),
});

export async function setupRoute(current: Scope, method: string, [id, part]: readonly string[], body: Body, reviewer: () => string) {
  const post = method === "POST";
  if (!id && post) {
    const offer = S.decodeUnknownOption(newProject, { onExcessProperty: "error" })(body);
    if (offer._tag === "None") return refuse(400, "Add a name, website, offer, audience, goal and place.");
    await current.engine.write([...current.flags, "create", JSON.stringify(offer.value)]);
    return { ok: true };
  }
  if (id === "operator" && post) {
    const name = str(body.name).trim().toLowerCase();
    if (!operatorName.test(name)) return refuse(400, "Use 2 to 64 lowercase letters, numbers or hyphens, starting with a letter.");
    saveOperator(current, name);
    return { operator: name };
  }
  if (!id || !current.projects.some(row => row.id === id)) return undefined;
  if (part === "accounts") {
    if (post) await current.engine.write([...current.flags, "accounts", id, JSON.stringify(body)]);
    return accounts(current, id);
  }
  if (part === "domains") return post ? checkDomain(current, id, str(body.domain)) : domains(current, id);
  if (part === "sync") return sync(current, id, method, post ? { ...body, reviewer: reviewer() } : body);
  return undefined;
}
