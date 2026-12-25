// spec/app/index.md, "Story: Set up projects, accounts and domains"
import { promises as dns } from "node:dns";
import { Schema as S } from "effect";
import { domainCheckable } from "../gen/app.ts";
import { accountDraft, type AccountRow, accountStamp, type DomainReport, type DomainRow } from "../src/console/view.ts";
import { EngineFailure } from "./engine-runner.ts";
import { isRecord, num, optStr, str } from "./ledger-reader.ts";
import { operatorName, saveOperator } from "./operator.ts";
import type { Scope } from "./pipeline-bridge.ts";
import { changed, readRecord, readRecords } from "./pipeline-records.ts";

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

export const shortId = (text: string) => text.normalize("NFKD").replaceAll(/\p{M}/gu, "").toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-")
  .replace(/^-/u, "").slice(0, 60).replace(/-$/u, "");

// spec/app/index.md, "Story: Set up projects, accounts and domains"
function freeId(text: string, taken: ReadonlySet<string>) {
  const base = shortId(text);
  if (!base) return refuse(400, "Use at least one letter or number.");
  let id = base;
  for (let turn = 2; taken.has(id); turn += 1) id = base + "-" + String(turn);
  return id;
}

export function segmentId({ dbPath }: Scope, project: string, name: string) {
  const { brief } = readRecord(dbPath, "workspace", "product", project);
  if (isRecord(brief) && brief.audiences) return refuse(400, "Choose an audience for this segment.");
  return freeId(name, new Set(readRecords(dbPath, project, "prospect-segment").map(row => str(row.id))));
}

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
  const saved = (row: Body | undefined): Pick<AccountRow, "profile" | "owner" | "vaultItem" | "login"> => {
    const login = str(row?.login);
    return {
      profile: optStr(row?.profile), owner: optStr(row?.owner), vaultItem: optStr(row?.vaultItem),
      login: login === "ready" || login === "needs-login" || login === "warming" ? login : "unknown",
    };
  };
  const broken = ({ login }: AccountRow) => login === "needs-login" ? 0 : 1;
  const all = [
    ...enrolled.map(row => ({
      id: str(row.id), channel: str(row.channel), sender: str(row.sender), status: states.get(str(row.id)) ?? "ready",
      dailyCap: num(row.dailyCap), warmupDay: num(row.warmupDay), postalAddress: optStr(row.postalAddress), ...saved(kept.find(item => str(item.id) === str(row.id))),
    })),
    ...kept.filter(item => !enrolled.some(row => str(row.id) === str(item.id))).map(item => ({
      id: str(item.id), channel: str(item.channel), sender: str(item.sender), status: "not enrolled", dailyCap: 0, warmupDay: 0, postalAddress: null, ...saved(item),
    })),
  ];
  return { accounts: all.toSorted((a, b) => broken(a) - broken(b)) };
}

const fields = {
  channel: "channel", sender: "address or handle", profile: "browser profile", owner: "owner", vaultItem: "password manager item", postalAddress: "postal address",
} as const;
const address = /^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[a-z]{2,}$/iu;

// spec/engine/index.md, "One canonical sender belongs to a single account and product"
async function enroll({ engine, flags, dbPath }: Scope, project: string, id: string, sender: string, postalAddress: string) {
  const kept = Object.entries(readRecord(dbPath, project, "account", id)).filter(([key]) => !["productId", "takeover", "created"].includes(key));
  const known: Body = Object.fromEntries(kept);
  if (known.postalAddress === postalAddress) return;
  const first = { id, channel: "email", sender, browser: true, dailyCap: 10, warmupDay: 1, risk: 0, linkFree: true, suspended: false };
  await engine.write([...flags, "account", project, JSON.stringify({ ...first, ...known, postalAddress })]);
}

async function saveAccount(current: Scope, id: string, body: Body) {
  const input = S.decodeUnknownOption(accountDraft, { onExcessProperty: "error" })(body);
  if (input._tag === "None") return refuse(400, "Fill in the channel and the address or handle, then save again.");
  const { postalAddress: written, seen, ...account } = input.value;
  for (const [key, label] of Object.entries(fields) as [keyof typeof fields, string][]) {
    const value = input.value[key];
    if (value && (value.length > 320 || /\p{Cc}/u.test(value))) return refuse(400, "Shorten the " + label + " and keep it on one line.");
  }
  const [channel, sender, postalAddress] = [account.channel.trim(), account.sender.trim(), written?.trim()];
  if (!channel) return refuse(400, "Choose a channel.");
  if (!sender) return refuse(400, "Write the address or handle.");
  const mails = channel === "email";
  if (mails && !address.test(sender)) return refuse(400, "Write a full email address, for example maya@company.example.");
  const { accounts: known } = await accounts(current, id);
  const before = known.find(row => row.id === account.id);
  if (seen !== undefined && (!before || accountStamp(before) !== seen)) return refuse(409, changed);
  if (before && before.status !== "not enrolled" && (before.channel !== channel || before.sender !== sender)) {
    return refuse(409, "This account already sends. Add the new address as another account.");
  }
  if (before?.postalAddress && postalAddress === "") return refuse(400, "This mailbox needs its postal address.");
  const { brief } = readRecord(current.dbPath, "workspace", "product", id);
  if (mails && postalAddress && !(isRecord(brief) && Array.isArray(brief.channels) && brief.channels.includes(channel))) {
    return refuse(409, "This project does not use email yet. Your agent can add it. Save the account without a postal address until then.");
  }
  const same = known.find(row => row.channel === channel && row.sender.toLowerCase() === sender.toLowerCase());
  if (!account.id && same && !(postalAddress && !same.postalAddress)) return refuse(409, "This account is already here. Edit it instead.");
  const key = account.id ?? same?.id ?? freeId(channel + "-" + sender, new Set(known.map(row => row.id)));
  await current.engine.write([...current.flags, "accounts", id, JSON.stringify({ ...account, id: key, channel, sender })]);
  if (mails && postalAddress) await enroll(current, id, key, sender, postalAddress);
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

const notHandoff = /^(?:Use a redacted handoff|Invalid handoff digest)/u;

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
  const status = method === "POST" && input ? doc(await engine.write([...flags, "prospect-sync", id], input).catch((error: unknown) => {
    throw error instanceof EngineFailure && notHandoff.test(error.message) ? new EngineFailure(400, "That file is not a handoff. Ask for a new one.") : error;
  })) : before;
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
    if (offer._tag === "None") return refuse(400, "Fill in the name, website, offer, audience, goal and place.");
    const name = offer.value.name.trim().toLowerCase();
    if (!/[\p{L}\p{N}]/u.test(name)) return refuse(400, "Use at least one letter or number in the name.");
    if (!/^https:\/\//iu.test(offer.value.url.trim())) return refuse(400, "Start the website with https://");
    if (current.projects.some(row => row.name.toLowerCase() === name || row.id === shortId(name))) return refuse(409, "A project with this name is already here. Use another name.");
    await current.engine.write([...current.flags, "create", JSON.stringify(offer.value)]);
    const added = readRecords(current.dbPath, "workspace", "product").map(row => isRecord(row.brief) ? str(row.brief.id) : "")
      .find(key => !current.projects.some(row => row.id === key));
    return { ok: true, id: added ?? "" };
  }
  if (id === "operator" && post) {
    const name = shortId(str(body.name));
    if (!operatorName.test(name)) return refuse(400, "Write your name with at least two letters, for example Maya Lopez.");
    saveOperator(current, name);
    return { operator: name };
  }
  if (!id || !current.projects.some(row => row.id === id)) return undefined;
  if (part === "accounts") {
    if (post) await saveAccount(current, id, body);
    return accounts(current, id);
  }
  if (part === "domains") return post ? checkDomain(current, id, str(body.domain)) : domains(current, id);
  if (part === "sync") return sync(current, id, method, post ? { ...body, reviewer: reviewer() } : body);
  return undefined;
}
