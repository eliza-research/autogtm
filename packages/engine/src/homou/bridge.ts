// spec/engine/index.md, "Story: Enforce outreach safety"
import { isJsonObject, readNonEmptyString } from "../core/json.ts";
import type { HomouApiResponse, MarketStatus } from "../core/types.ts";

export type HttpMethod = "GET" | "POST" | "PATCH";

type Query = Record<string, string | number | boolean | undefined>;
type Body = Record<string, unknown>;

interface HomouSegmentInput {
  projectId?: string;
  pipelineId?: string;
  slug: string;
  name: string;
  status: MarketStatus;
  ignoredReason: string | null;
  icpSummary: string | null;
  disqualifiers: string | null;
  demandScore: number | null;
  aeoScore: number | null;
  notes: string | null;
}

export interface HomouBridge {
  readonly baseUrl: string;
  readonly hasToken: boolean;
  request: (options: { method: HttpMethod; path: string; body?: unknown; query?: Query }) => Promise<HomouApiResponse>;
  getHealth: () => Promise<HomouApiResponse>;
  ping: () => Promise<HomouApiResponse>;
  listProjects: () => Promise<HomouApiResponse>;
  createProject: (body: { slug: string; name: string; domain?: string; status: "active" }) => Promise<HomouApiResponse>;
  listSegments: (query: { projectId?: string; includeIgnored: boolean }) => Promise<HomouApiResponse>;
  createSegment: (body: HomouSegmentInput) => Promise<HomouApiResponse>;
  updateSegment: (id: string, body: HomouSegmentInput) => Promise<HomouApiResponse>;
  listCompanies: (query: { projectId?: string; segmentId?: string; limit: number }) => Promise<HomouApiResponse>;
  getCompany: (id: string) => Promise<HomouApiResponse>;
  createCompany: (body: Body) => Promise<HomouApiResponse>;
  updateCompany: (id: string, body: Body) => Promise<HomouApiResponse>;
  listContacts: (query: { projectId?: string; segmentId?: string; limit: number }) => Promise<HomouApiResponse>;
  queryContacts: (body: { cold: "last"; limit: number; offset: number }) => Promise<HomouApiResponse>;
  getContact: (id: string) => Promise<HomouApiResponse>;
  createContact: (body: Body) => Promise<HomouApiResponse>;
  updateContact: (id: string, body: Body) => Promise<HomouApiResponse>;
  listPipelines: (query: { projectId?: string }) => Promise<HomouApiResponse>;
  createPipeline: (body: Body) => Promise<HomouApiResponse>;
  getOpportunity: (id: string) => Promise<HomouApiResponse>;
  createOpportunity: (body: Body) => Promise<HomouApiResponse>;
  updateOpportunity: (id: string, body: Body) => Promise<HomouApiResponse>;
  listConversations: (query: { limit: number }) => Promise<HomouApiResponse>;
  stageApproval: (body: Body) => Promise<HomouApiResponse>;
  getApproval: (id: string) => Promise<HomouApiResponse>;
  denyApproval: (id: string) => Promise<HomouApiResponse>;
  listSocial: (query: { contactId?: string; limit?: number }) => Promise<HomouApiResponse>;
  addSocial: (body: Body) => Promise<HomouApiResponse>;
  getSocial: (id: string) => Promise<HomouApiResponse>;
  updateSocial: (id: string, body: Body) => Promise<HomouApiResponse>;
  addBlocklist: (body: { values?: readonly string[]; digests?: readonly string[]; reason: string; sticky: true }) => Promise<HomouApiResponse>;
  createTask: (body: Body) => Promise<HomouApiResponse>;
  updateTask: (id: string, body: Body) => Promise<HomouApiResponse>;
  createNote: (body: Body) => Promise<HomouApiResponse>;
  createField: (body: Body) => Promise<HomouApiResponse>;
  saveSmartList: (body: Body) => Promise<HomouApiResponse>;
  createKnowledge: (body: Body) => Promise<HomouApiResponse>;
  getToday: () => Promise<HomouApiResponse>;
  search: (q: string) => Promise<HomouApiResponse>;
  getCloudflareSyncStatus: () => Promise<HomouApiResponse>;
  getSupabaseStatus: () => Promise<HomouApiResponse>;
  getHostStatus: () => Promise<HomouApiResponse>;
  createToken: (body: { name: string; outboundMode: "always_ask" }) => Promise<HomouApiResponse>;
}

export function normalizeHomouBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/api") ? trimmed.slice(0, -4) : trimmed;
}

function buildApiUrl(baseUrl: string, path: string, query: Query = {}): string {
  const url = new URL(`${baseUrl}/api${path}`);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined) {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

export function createHomouBridge(config: { baseUrl: string; token?: string; fetchImpl?: typeof fetch }): HomouBridge {
  const baseUrl = normalizeHomouBaseUrl(config.baseUrl);
  const token = config.token?.trim() ? config.token.trim() : undefined;
  const fetchImpl = config.fetchImpl ?? fetch;

  const request: HomouBridge["request"] = async (options) => {
    try {
      const response = await fetchImpl(buildApiUrl(baseUrl, options.path, options.query), {
        method: options.method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : { "x-crm": "1" }),
          ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      const contentType = response.headers.get("content-type") ?? "";
      let parsed: unknown;
      if (contentType.includes("application/json")) {
        parsed = await response.json();
      } else {
        parsed = await response.text();
      }
      if (!response.ok) {
        const errMsg =
          isJsonObject(parsed)
            ? (readNonEmptyString(parsed, "error") ?? readNonEmptyString(parsed, "message") ?? `Homou HTTP ${response.status}`)
            : typeof parsed === "string" && parsed.trim().length > 0
              ? parsed.trim()
              : `Homou HTTP ${response.status}`;
        return { ok: false, status: response.status, error: errMsg, data: parsed };
      }
      return { ok: true, status: response.status, data: parsed };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, status: 0, error: `Homou unreachable at ${baseUrl}: ${msg}` };
    }
  };

  return {
    baseUrl,
    hasToken: Boolean(token),
    request,
    getHealth: () => request({ method: "GET", path: "/health" }),
    ping: () => request({ method: "GET", path: "/connections" }),
    listProjects: () => request({ method: "GET", path: "/projects" }),
    createProject: (body) => request({ method: "POST", path: "/projects", body }),
    listSegments: (query) => request({ method: "GET", path: "/segments", query }),
    createSegment: (body) => request({ method: "POST", path: "/segments", body }),
    updateSegment: (id, body) => request({ method: "PATCH", path: `/segments/${encodeURIComponent(id)}`, body }),
    listCompanies: (query) => request({ method: "GET", path: "/companies", query }),
    getCompany: (id) => request({ method: "GET", path: `/companies/${encodeURIComponent(id)}` }),
    createCompany: (body) => request({ method: "POST", path: "/companies", body }),
    updateCompany: (id, body) => request({ method: "PATCH", path: `/companies/${encodeURIComponent(id)}`, body }),
    listContacts: (query) => request({ method: "GET", path: "/contacts", query }),
    queryContacts: (body) => request({ method: "POST", path: "/contacts/query", body }),
    getContact: (id) => request({ method: "GET", path: `/contacts/${encodeURIComponent(id)}` }),
    createContact: (body) => request({ method: "POST", path: "/contacts", body }),
    updateContact: (id, body) => request({ method: "PATCH", path: `/contacts/${encodeURIComponent(id)}`, body }),
    listPipelines: (query) => request({ method: "GET", path: "/pipelines", query }),
    createPipeline: (body) => request({ method: "POST", path: "/pipelines", body }),
    getOpportunity: (id) => request({ method: "GET", path: `/opportunities/${encodeURIComponent(id)}` }),
    createOpportunity: (body) => request({ method: "POST", path: "/opportunities", body }),
    updateOpportunity: (id, body) => request({ method: "PATCH", path: `/opportunities/${encodeURIComponent(id)}`, body }),
    listConversations: (query) => request({ method: "GET", path: "/conversations", query }),
    stageApproval: (body) => request({ method: "POST", path: "/ai/approvals", body }),
    getApproval: (id) => request({ method: "GET", path: `/ai/approvals/${encodeURIComponent(id)}` }),
    denyApproval: (id) => request({ method: "POST", path: `/ai/approvals/${encodeURIComponent(id)}/deny` }),
    listSocial: (query) => request({ method: "GET", path: "/social", query }),
    addSocial: (body) => request({ method: "POST", path: "/social", body }),
    getSocial: (id) => request({ method: "GET", path: `/social/${encodeURIComponent(id)}` }),
    updateSocial: (id, body) => request({ method: "PATCH", path: `/social/${encodeURIComponent(id)}`, body }),
    addBlocklist: (body) => request({ method: "POST", path: "/blocklist", body }),
    createTask: (body) => request({ method: "POST", path: "/tasks", body }),
    updateTask: (id, body) => request({ method: "PATCH", path: `/tasks/${encodeURIComponent(id)}`, body }),
    createNote: (body) => request({ method: "POST", path: "/notes", body }),
    createField: (body) => request({ method: "POST", path: "/fields", body }),
    saveSmartList: (body) => request({ method: "POST", path: "/lists", body }),
    createKnowledge: (body) => request({ method: "POST", path: "/knowledge", body }),
    getToday: () => request({ method: "GET", path: "/reports/today" }),
    search: (q) => request({ method: "GET", path: "/search", query: { q } }),
    getCloudflareSyncStatus: () => request({ method: "GET", path: "/sync/cloudflare/status" }),
    getSupabaseStatus: () => request({ method: "GET", path: "/supabase/status" }),
    getHostStatus: () => request({ method: "GET", path: "/host" }),
    createToken: (body) => request({ method: "POST", path: "/tokens", body }),
  };
}
