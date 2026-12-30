import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readString } from "../src/core/json.ts";
import { createEngine, createInMemoryDatabase } from "../src/index.ts";
import type { AutoGtmEngine } from "../src/index.ts";

type Row = Record<string, unknown>;

export interface HomouCall {
  method: string;
  url: string;
  path: string;
  authorized: boolean;
  body: Row;
}

export interface FakeHomou {
  calls: HomouCall[];
  projects: Row[];
  contacts: Map<string, Row>;
  approvals: Map<string, Row>;
  cards: Map<string, Row>;
  neverEmail: Row[];
  sent: Row[];
  fetchImpl: typeof fetch;
  addContact: (contact: Row) => Row;
  sayYes: (approvalId: unknown) => void;
  answerCard: (cardId: unknown, status: "sent" | "skipped" | "expired", secondsAgo?: number) => "taken" | "refused";
  setCardsKnown: (known: boolean) => void;
  setOnline: (online: boolean) => void;
}

export interface EngineWithHomou extends FakeHomou {
  engine: AutoGtmEngine;
  run: (tool: Parameters<AutoGtmEngine["execute"]>[0], args: Row) => Promise<Row>;
  close: () => void;
}

const PIPELINE = { id: "pipe-sales", name: "sales", stages: ["research", "meeting", "won"].map((name) => ({ id: `stage-${name}`, name })) };

export function createFakeHomou(newId: (made: number) => string = () => randomUUID()): FakeHomou {
  const calls: HomouCall[] = [];
  const projects: Row[] = [];
  const contacts = new Map<string, Row>();
  const records = new Map<string, Row>();
  const approvals = new Map<string, Row>();
  const cards = new Map<string, Row>();
  const neverEmail: Row[] = [];
  const sent: Row[] = [];
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  let online = true;
  let areCardsKnown = true;
  let made = 0;

  const addContact: FakeHomou["addContact"] = (contact) => {
    made += 1;
    const { firstName = "", lastName = "" } = contact as { firstName?: string; lastName?: string };
    const row = { id: newId(made), name: `${firstName} ${lastName}`.trim(), dnd: {}, custom: {}, additionalEmails: [], additionalPhones: [], ...contact };
    contacts.set(row.id, row);
    return row;
  };

  const isLeftAlone = (contactId: unknown) => ((contacts.get(String(contactId))?.["dnd"] ?? {}) as Row)["all"] === true;
  const showCard = (card: Row) => ({ ...card, contactName: contacts.get(String(card["contactId"]))?.["name"] });

  const answerSocial = (method: string, id: string, action: string, body: Row, contactId: string | null): [unknown, number?] => {
    if (!areCardsKnown) return [{ error: "Not found", code: "not_found" }, 404];
    if (action || id === "answers") return [{ error: "Only a person says what became of it", code: "person_only" }, 403];
    if (method === "GET" && !id) return [[...cards.values()].filter((card) => !contactId || card["contactId"] === contactId).map(showCard)];
    const card = cards.get(id || String(body["id"]));
    const { site, kind } = card ?? body;
    const address = body["address"];
    const isOnSite = typeof address !== "string" || !address.includes("/") || new URL(address).hostname.includes(`${String(site)}.`);
    const known = method === "POST" ? contacts.has(String(body["contactId"])) : card !== undefined;
    if (!known) return [{ error: method === "POST" ? "Contact not found" : "Message not found", code: "not_found" }, 404];
    if (card && method !== "PATCH") return [showCard(card)];
    if (card && card["status"] !== "waiting") return [{ error: "This was answered already.", code: "decided" }, 409];
    if (!isOnSite || (kind === "comment" && !String(address ?? card?.["address"]).startsWith("https://"))) return [{ error: `That is not a page on ${String(site)}`, code: "address" }, 400];
    if (card) return [showCard(Object.assign(card, body, { updatedAt: Number(card["updatedAt"]) + 1 }))];
    if (isLeftAlone(body["contactId"])) return [{ error: "They asked to be left alone, so nothing goes to them", code: "dnd" }, 409];
    made += 1;
    const added = { id: newId(made), address: null, reason: null, decidedAt: null, notedAt: null, updatedAt: Date.now(), ...body, status: "waiting" };
    cards.set(added.id, added);
    return [showCard(added), 201];
  };

  const answer = (method: string, path: string, body: Row, query: URLSearchParams): [unknown, number?] => {
    const projectId = query.get("projectId");
    const [, table = "", id = "", action = ""] = /^\/([^/]+)(?:\/([^/]+))?(?:\/(.+))?$/.exec(path) ?? [];
    if (table === "social") return answerSocial(method, id, action, body, query.get("contactId"));
    if (path === "/pipelines" && method === "GET") return [[PIPELINE]];
    if (path === "/projects") {
      if (method === "POST") projects.push({ id: `project-${projects.length + 1}`, ...body });
      return [method === "POST" ? projects.at(-1) : projects];
    }
    if (path === "/contacts/query") {
      const offset = Number(body["offset"] ?? 0);
      return [{ total: contacts.size, rows: [...contacts.values()].slice(offset, offset + Number(body["limit"] ?? 50)) }];
    }
    if (table === "blocklist" && method === "POST") {
      const { values = [], digests = [] } = body as { values?: string[]; digests?: string[] };
      const listed = [...values.map((value) => ({ value, digest: digest(value) })), ...digests.map((item) => ({ value: `sha256:${item}`, digest: item }))];
      neverEmail.push(...listed.filter((entry) => !neverEmail.some((known) => known["digest"] === entry.digest)));
      return [neverEmail];
    }
    if (path === "/ai/approvals" && method === "POST") {
      const input = { ...((body["args"] ?? body["input"]) as Row) };
      const contactId = readString(input, "contactId") ?? readString(body, "contactId") ?? "";
      if (contactId && !contacts.has(contactId)) return [{ error: "Contact not found" }, 404];
      made += 1;
      const approval = { id: newId(made), tool: body["tool"], args: { ...input, contactId }, status: "pending" };
      approvals.set(approval.id, approval);
      return [approval, 201];
    }
    if (table === "ai") {
      const approval = approvals.get(action.replace("/deny", ""));
      if (!approval) return [{ error: "Approval not found" }, 404];
      if (action.endsWith("/deny") && approval["status"] === "pending") approval["status"] = "denied";
      return [approval];
    }
    const store = table === "contacts" ? contacts : records;
    if (method === "POST" && !id) {
      if (table === "contacts") return [addContact(body), 201];
      made += 1;
      const record = { id: newId(made), ...body };
      records.set(record.id, record);
      return [record, 201];
    }
    if (table === "contacts" || method === "PATCH") {
      const record = store.get(id);
      const rows = [...contacts.values()].filter((contact) => !projectId || contact["projectId"] === projectId);
      if (!record) return id ? [{ error: "Not found" }, 404] : [{ total: rows.length, rows }];
      if (method !== "PATCH") return [record];
      const custom = Object.entries({ ...(record["custom"] as Row | undefined), ...(body["custom"] as Row | undefined) }).filter(([, value]) => value !== null && value !== "");
      return [Object.assign(record, body, table === "contacts" ? { custom: Object.fromEntries(custom) } : {})];
    }
    return [{ ok: true }];
  };

  return {
    calls,
    projects,
    contacts,
    approvals,
    cards,
    neverEmail,
    sent,
    addContact,
    answerCard: (cardId, status, secondsAgo = 60) => {
      const card = cards.get(String(cardId));
      if (card?.["status"] !== "waiting" || (status === "sent" && isLeftAlone(card["contactId"]))) return "refused";
      const decidedAt = status === "expired" ? null : Date.now() - secondsAgo * 1000;
      Object.assign(card, { status, decidedAt, notedAt: status === "sent" && secondsAgo > 6 ? Date.now() : null });
      if (status === "sent") sent.push({ to: card["contactId"], on: card["site"], body: card["text"] });
      return "taken";
    },
    setCardsKnown: (known) => {
      areCardsKnown = known;
    },
    sayYes: (approvalId) => {
      const approval = approvals.get(String(approvalId));
      if (approval?.["status"] !== "pending") return;
      const args = approval["args"] as Row;
      const contact = contacts.get(String(args["contactId"]));
      const email = readString(contact ?? {}, "email") ?? "";
      const names = [email, email.replace(/^.*@/, "")].map(digest);
      const dnd = (contact?.["dnd"] ?? {}) as Row;
      const isSilent = dnd["all"] === true || dnd[approval["tool"] === "send_sms" ? "sms" : "email"] === true;
      const refused = isSilent || neverEmail.some((entry) => names.includes(String(entry["digest"])));
      approval["status"] = refused ? "failed" : "approved";
      if (!refused) sent.push({ to: email || contact?.["phone"], body: args["body"] });
    },
    setOnline: (next) => {
      online = next;
    },
    fetchImpl: (input, init) => {
      if (!online) return Promise.reject(new Error("connection refused"));
      const url = new URL(input instanceof Request ? input.url : input);
      const path = url.pathname.replace(/^\/api/, "");
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Row) : {};
      calls.push({ method, url: url.toString(), path, authorized: new Headers(init?.headers).has("authorization"), body });
      const [value, status = 200] = answer(method, path, body, url.searchParams);
      return Promise.resolve(new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } }));
    },
  };
}

export async function engineWithHomou(options: { modules?: readonly string[] } = {}): Promise<EngineWithHomou> {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-fake-homou-"));
  const homou = createFakeHomou((made) => `homou-${made}`);
  const engine = createEngine(createInMemoryDatabase(), { actorId: "alice", secretsPath: join(dir, "secrets.enc"), fetchImpl: homou.fetchImpl });
  const run: EngineWithHomou["run"] = async (tool, args) => {
    const res = await engine.execute(tool, args);
    if (!res.ok) throw new Error(res.error);
    return res.data ?? {};
  };
  await run("gtm_setup", { op: "init", name: "Fake Homou", slug: "fake", homou_url: "http://127.0.0.1:4747", homou_token: "hm_live_test" });
  for (const module of options.modules ?? []) await run("gtm_setup", { op: "modules.enable", module });
  engine.db
    .prepare(
      "INSERT INTO entity_links (id, workspace_id, local_kind, local_key, homou_table, homou_id, updated_at) SELECT 'pipeline-link', id, 'pipeline', 'sales', 'pipelines', 'pipe-sales', 1 FROM workspaces",
    )
    .run();
  homou.calls.length = 0;
  return {
    ...homou,
    engine,
    run,
    close: () => {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
