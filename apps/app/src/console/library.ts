// spec/app/index.md, "Story: Browse the workspace"
import { Schema as S } from "effect";

const project = S.Struct({
  product: S.String, name: S.String, description: S.String, url: S.String, total: S.Int,
  sections: S.Array(S.Struct({ section: S.String, total: S.Int })),
});
const metadata = {
  id: S.Int, title: S.String, section: S.String, source: S.String, path: S.String, bytes: S.Int,
  format: S.Literals(["text", "json", "binary"]), digest: S.String,
};
const segment = S.Struct({
  slug: S.String, name: S.String, angle: S.String, fit: S.String, rationale: S.String, gap: S.String,
  experiment: S.String, measure: S.String, target: S.String, query: S.String, owner: S.String, sources: S.Array(S.String),
});
const paths = S.Array(S.String);
export const dashboardConfig = S.Struct({
  segments: S.Array(segment), asOf: S.String,
  resources: S.Struct({ fit: paths, targets: paths, outreach: paths }),
  notes: S.Struct({ fit: S.String, targets: S.String, outreach: S.String }),
});
const dashboard = S.Struct({
  ...dashboardConfig.fields,
  sources: S.Array(S.Struct({ id: S.Int, path: S.String })),
  angles: S.Array(S.Struct({ angle: S.String, targets: S.Int, outreach: S.Int })),
  owners: paths, statuses: paths, priorities: paths,
  flagged: S.Int, ir: S.Int, parked: S.Int,
});
export const decisions = ["pending", "approved", "skipped", "excluded", "relationship"] as const;
const review = S.Struct({ record: S.String, digest: S.String, decision: S.Literals(decisions) });
export type Decision = typeof decisions[number];
export type Review = typeof review.Type;
const detail = S.Struct({
  angle: S.String, priority: S.String, flagged: S.Int, status: S.String, owner: S.String, due: S.String,
  ir: S.Int, summary: S.String, template: S.String, hold: S.String, dependency: S.String, segment: S.optionalKey(S.String),
});
const segmentGroup = S.Literals(["targets", "companies", "people", "plans", "drafts", "replies", "next"]);
export type SegmentGroup = typeof segmentGroup.Type;
const scope = S.Struct({
  slug: S.String, group: segmentGroup,
  counts: S.Struct({ targets: S.Int, companies: S.Int, people: S.Int, plans: S.Int, drafts: S.Int, replies: S.Int, next: S.Int }),
  templates: S.Int, references: S.Int, suggestions: S.Int,
});
const listing = S.Struct({
  product: S.String, total: S.Int, items: S.Array(S.Struct({ ...metadata, detail: S.optionalKey(detail), inline: S.optionalKey(S.String), review: S.optionalKey(review) })),
  decisions: S.optionalKey(S.Struct({ pending: S.Int, approved: S.Int, skipped: S.Int, excluded: S.Int, relationship: S.Int })),
  dashboard: S.optionalKey(dashboard), indexStale: S.optionalKey(S.Boolean),
  scope: S.optionalKey(scope), segmentMissing: S.optionalKey(S.Boolean),
});
export interface LibraryFilters {
  step?: "targets" | "outreach" | "files" | "fit";
  segment?: string;
  group?: string;
  angle?: string;
  priority?: string;
  verification?: string;
  decision?: string;
  owner?: string;
  status?: string;
  review?: string;
}
export type Dashboard = typeof dashboard.Type;
const record = S.Struct({ ...metadata, product: S.String, text: S.NullOr(S.String), image: S.optionalKey(S.String.check(S.isPattern(/^data:image\/(png|jpeg);base64,/u))) });
export type Project = typeof project.Type;
export type Listing = typeof listing.Type;
export type Entry = typeof record.Type;

async function read(path: string): Promise<unknown> {
  const response = await fetch("/api/console/library" + path, { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error(response.status === 409
    ? "The stored file has changed. Check the source before reopening."
    : "Could not read this item from the local ledger.");
  return response.json();
}

export async function libraryProjects() {
  return S.decodeUnknownSync(S.Struct({ projects: S.Array(project), hasImports: S.Boolean }))(await read("?scope=workspace"));
}

export async function libraryPage(product: string, section: string, q: string, page: number, filters: LibraryFilters = {}) {
  const params = new URLSearchParams({ section, q, page: String(page) });
  for (const [key, value] of Object.entries<string | undefined>({ ...filters })) {
    if (value) params.set(key, value);
  }
  const data = S.decodeUnknownSync(listing)(await read("/" + encodeURIComponent(product) + "?" + params.toString()));
  if (data.product !== product) throw new Error("The selected project has changed.");
  if (filters.segment && (filters.step === "targets" || filters.step === "outreach")
    && !data.segmentMissing && data.scope?.slug !== filters.segment) throw new Error("The selected segment has changed.");
  return data;
}

export async function libraryItem(product: string, id: number) {
  const data = S.decodeUnknownSync(record)(await read("/" + encodeURIComponent(product) + "/" + id));
  if (data.product !== product || data.id !== id) throw new Error("The selected item has changed.");
  return data;
}

export async function decideProspect(product: string, { record: item, digest, decision: seen }: Review, decision: Decision) {
  const response = await fetch("/api/console/products/" + encodeURIComponent(product) + "/prospecting", {
    method: "POST", cache: "no-store", redirect: "error", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op: "review", record: item, digest, seen, decision, reviewer: "local-console-operator" }),
  });
  const reply: unknown = await response.json();
  const saved = S.decodeUnknownOption(S.Struct({ productId: S.String, record: S.String, decision: S.Literals(decisions) }))(reply);
  if (response.ok && saved._tag === "Some" && saved.value.productId === product && saved.value.record === item && saved.value.decision === decision) return;
  const failure = S.decodeUnknownOption(S.Struct({ error: S.String }))(reply);
  throw new Error(failure._tag === "Some" ? failure.value.error : "The decision may not have been saved. Refresh and check it.");
}

export const binding = { "data-story": 'spec/app/index.md, "Story: Browse the workspace"', "data-quint": "open" };
export const count = (value: number) => value.toLocaleString("en-US");
export const control = "rounded-lg border border-input bg-card px-3 py-2 text-sm font-medium hover:bg-secondary disabled:opacity-50";
export const selectClass = "min-w-0 max-w-full rounded-lg border border-input bg-card px-3 py-2 text-sm";

export function initialFilters(params: URLSearchParams): LibraryFilters {
  const step = params.get("step");
  const segment = params.get("segment");
  if (segment) return {
    step: step === "targets" || step === "outreach" || step === "files" ? step : "fit",
    segment, group: params.get("group") ?? "",
  };
  if (step === "targets" || step === "outreach") return { step, angle: params.get("angle") ?? "" };
  return { step: step === "files" ? "files" : "fit" };
}

export function projectLink(product: string, filters: LibraryFilters = {}, hq = false) {
  const params = new URLSearchParams(hq ? { hq: product } : { library: product });
  if (filters.step && (!hq || filters.segment)) params.set("step", filters.step);
  if (filters.segment) {
    params.set("segment", filters.segment);
    if (filters.group) params.set("group", filters.group);
  } else if (!hq && filters.angle && (filters.step === "targets" || filters.step === "outreach")) {
    params.set("angle", filters.angle);
  }
  return "?" + params.toString();
}

export function dashboardLink(product: string) {
  const params = new URLSearchParams(location.search);
  return projectLink(product, params.get("hq") === product && params.get("segment") ? initialFilters(params) : {});
}
