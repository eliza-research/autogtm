// spec/engine/index.md, "Story: Enforce outreach safety"
import { isJsonObject, readNonEmptyString } from "../core/json.ts";
import type { HomouApiResponse, HomouBridgeConfig } from "../core/types.ts";

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface HomouRequestOptions {
  method: HttpMethod;
  path: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  rawTextBody?: string;
  contentType?: string;
}

export interface HomouProjectInput {
  id?: string;
  slug?: string;
  name: string;
  domain?: string | null;
  description?: string | null;
  status?: "active" | "paused" | "archived";
}

export type HomouProjectPatch = Partial<HomouProjectInput>;

export interface HomouSegmentInput {
  id?: string;
  projectId?: string | null;
  pipelineId?: string | null;
  slug?: string;
  name: string;
  status?: "active" | "testing" | "paused" | "ignored";
  ignoredReason?: string | null;
  icpSummary?: string | null;
  disqualifiers?: string | null;
  demandScore?: number | null;
  aeoScore?: number | null;
  notes?: string | null;
}

export type HomouSegmentPatch = Partial<HomouSegmentInput>;

export interface HomouCloudflareSyncConfigInput {
  projectId: string;
  secretKey?: string;
  url?: string;
  e2e?: boolean;
}

export interface HomouTokenCreateInput {
  name: string;
  scopes?: readonly string[];
  outboundMode?: "always_ask" | "follow_user";
}

export interface HomouBridge {
  readonly baseUrl: string;
  readonly hasToken: boolean;
  request<T = unknown>(options: HomouRequestOptions): Promise<HomouApiResponse<T>>;
  getHealth(): Promise<HomouApiResponse<unknown>>;
  ping(): Promise<HomouApiResponse<unknown>>;
  listProjects(): Promise<HomouApiResponse<unknown>>;
  getProject(id: string): Promise<HomouApiResponse<unknown>>;
  createProject(input: HomouProjectInput): Promise<HomouApiResponse<unknown>>;
  updateProject(id: string, patch: HomouProjectPatch): Promise<HomouApiResponse<unknown>>;
  deleteProject(id: string): Promise<HomouApiResponse<unknown>>;
  listSegments(query?: {
    projectId?: string;
    pipelineId?: string;
    status?: string;
    includeIgnored?: boolean;
  }): Promise<HomouApiResponse<unknown>>;
  getSegment(id: string): Promise<HomouApiResponse<unknown>>;
  createSegment(input: HomouSegmentInput): Promise<HomouApiResponse<unknown>>;
  updateSegment(id: string, patch: HomouSegmentPatch): Promise<HomouApiResponse<unknown>>;
  deleteSegment(id: string): Promise<HomouApiResponse<unknown>>;
  listCompanies(params?: {
    search?: string;
    projectId?: string;
    segmentId?: string;
    limit?: number;
  }): Promise<HomouApiResponse<unknown>>;
  queryCompanies(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  findExistingCompanies(params: { name?: string; website?: string }): Promise<HomouApiResponse<unknown>>;
  getCompany(id: string): Promise<HomouApiResponse<unknown>>;
  createCompany(body: Record<string, unknown> & { projectId?: string; segmentId?: string }): Promise<HomouApiResponse<unknown>>;
  updateCompany(id: string, body: Record<string, unknown> & { projectId?: string; segmentId?: string }): Promise<HomouApiResponse<unknown>>;
  deleteCompany(id: string): Promise<HomouApiResponse<unknown>>;
  listContacts(params?: {
    search?: string;
    companyId?: string;
    projectId?: string;
    segmentId?: string;
    limit?: number;
  }): Promise<HomouApiResponse<unknown>>;
  queryContacts(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  findExistingContacts(params: { email?: string; phone?: string; name?: string }): Promise<HomouApiResponse<unknown>>;
  getContact(id: string): Promise<HomouApiResponse<unknown>>;
  createContact(body: Record<string, unknown> & { projectId?: string; segmentId?: string }): Promise<HomouApiResponse<unknown>>;
  updateContact(id: string, body: Record<string, unknown> & { projectId?: string; segmentId?: string }): Promise<HomouApiResponse<unknown>>;
  deleteContacts(ids: readonly string[]): Promise<HomouApiResponse<unknown>>;
  mergeContacts(id: string, otherId: string, take?: readonly string[]): Promise<HomouApiResponse<unknown>>;
  findDuplicateContacts(): Promise<HomouApiResponse<unknown>>;
  importContacts(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  importContactsCsv(csvText: string): Promise<HomouApiResponse<unknown>>;
  exportContactsCsv(query?: Record<string, string | number | boolean | undefined>): Promise<HomouApiResponse<string>>;
  tagContacts(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listPipelines(params?: { projectId?: string }): Promise<HomouApiResponse<unknown>>;
  createPipeline(body: Record<string, unknown> & { projectId?: string }): Promise<HomouApiResponse<unknown>>;
  updatePipeline(id: string, body: Record<string, unknown> & { projectId?: string }): Promise<HomouApiResponse<unknown>>;
  listOpportunities(params?: {
    pipelineId?: string;
    contactId?: string;
    companyId?: string;
    projectId?: string;
    segmentId?: string;
    status?: string;
    search?: string;
  }): Promise<HomouApiResponse<unknown>>;
  queryOpportunities(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  countOpportunities(body?: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  getOpportunity(id: string): Promise<HomouApiResponse<unknown>>;
  createOpportunity(body: Record<string, unknown> & { projectId?: string; segmentId?: string }): Promise<HomouApiResponse<unknown>>;
  updateOpportunity(id: string, body: Record<string, unknown> & { projectId?: string; segmentId?: string }): Promise<HomouApiResponse<unknown>>;
  deleteOpportunity(id: string): Promise<HomouApiResponse<unknown>>;
  listConversations(params?: {
    view?: string;
    channel?: string;
    search?: string;
    limit?: number;
  }): Promise<HomouApiResponse<unknown>>;
  getConversation(id: string): Promise<HomouApiResponse<unknown>>;
  updateConversation(id: string, body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listMessages(params?: {
    conversationId?: string;
    contactId?: string;
    before?: number;
    limit?: number;
  }): Promise<HomouApiResponse<unknown>>;
  sendMessage(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listScheduledMessages(contactId?: string): Promise<HomouApiResponse<unknown>>;
  cancelScheduledMessage(id: string): Promise<HomouApiResponse<unknown>>;
  listApprovals(status?: string): Promise<HomouApiResponse<unknown>>;
  getApprovalCount(): Promise<HomouApiResponse<unknown>>;
  getApproval(id: string): Promise<HomouApiResponse<unknown>>;
  stageApproval(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  editApproval(id: string, args: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  approveApproval(id: string, always?: boolean): Promise<HomouApiResponse<unknown>>;
  denyApproval(id: string): Promise<HomouApiResponse<unknown>>;
  acquireLock(body: {
    targetKey?: string;
    contactId?: string;
    ownerId: string;
    ttlSeconds?: number;
  }): Promise<HomouApiResponse<unknown>>;
  renewLock(body: {
    targetKey?: string;
    contactId?: string;
    ownerId: string;
    fencingToken: number;
    ttlSeconds?: number;
  }): Promise<HomouApiResponse<unknown>>;
  releaseLock(body: {
    targetKey?: string;
    contactId?: string;
    ownerId: string;
    fencingToken?: number;
  }): Promise<HomouApiResponse<unknown>>;
  getLock(contactIdOrTargetKey: string): Promise<HomouApiResponse<unknown>>;
  listBlocklist(): Promise<HomouApiResponse<unknown>>;
  addBlocklist(values: readonly string[], extra?: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listWorkflows(): Promise<HomouApiResponse<unknown>>;
  getWorkflow(id: string): Promise<HomouApiResponse<unknown>>;
  createWorkflow(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  updateWorkflow(id: string, body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  checkWorkflow(id: string, practice?: boolean): Promise<HomouApiResponse<unknown>>;
  publishWorkflow(id: string, body?: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  pauseWorkflow(id: string): Promise<HomouApiResponse<unknown>>;
  unpublishWorkflow(id: string, stopRuns?: boolean): Promise<HomouApiResponse<unknown>>;
  enrollWorkflowPeople(id: string, body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  getWorkflowStats(id: string, range?: string): Promise<HomouApiResponse<unknown>>;
  listMailboxes(): Promise<HomouApiResponse<unknown>>;
  updateMailbox(id: string, body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  checkMailbox(id: string): Promise<HomouApiResponse<unknown>>;
  getMailboxProtection(): Promise<HomouApiResponse<unknown>>;
  updateMailboxProtection(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  getSendingToday(): Promise<HomouApiResponse<unknown>>;
  listTasks(params?: {
    contactId?: string;
    companyId?: string;
    opportunityId?: string;
    done?: boolean;
  }): Promise<HomouApiResponse<unknown>>;
  createTask(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  updateTask(id: string, body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  deleteTask(id: string): Promise<HomouApiResponse<unknown>>;
  listNotes(params?: {
    contactId?: string;
    companyId?: string;
    opportunityId?: string;
  }): Promise<HomouApiResponse<unknown>>;
  createNote(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  updateNote(id: string, body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  deleteNote(id: string): Promise<HomouApiResponse<unknown>>;
  listTags(): Promise<HomouApiResponse<unknown>>;
  createTag(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listFields(): Promise<HomouApiResponse<unknown>>;
  createField(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listSmartLists(object?: string): Promise<HomouApiResponse<unknown>>;
  saveSmartList(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listCalendars(): Promise<HomouApiResponse<unknown>>;
  listAppointments(params?: { contactId?: string; calendarId?: string; upcoming?: boolean }): Promise<HomouApiResponse<unknown>>;
  bookAppointment(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  listKnowledge(): Promise<HomouApiResponse<unknown>>;
  createKnowledge(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  getToday(timezone?: string): Promise<HomouApiResponse<unknown>>;
  getOverview(params?: Record<string, string | number | boolean | undefined>): Promise<HomouApiResponse<unknown>>;
  getConnections(): Promise<HomouApiResponse<unknown>>;
  setPracticeMode(on: boolean): Promise<HomouApiResponse<unknown>>;
  search(q: string): Promise<HomouApiResponse<unknown>>;
  emitEvent(body: Record<string, unknown>): Promise<HomouApiResponse<unknown>>;
  getSyncStatus(): Promise<HomouApiResponse<unknown>>;
  triggerSync(): Promise<HomouApiResponse<unknown>>;
  configureCloudflareSync(input: HomouCloudflareSyncConfigInput): Promise<HomouApiResponse<unknown>>;
  getCloudflareSyncConfig(): Promise<HomouApiResponse<unknown>>;
  getCloudflareSyncStatus(): Promise<HomouApiResponse<unknown>>;
  pushCloudflareSync(): Promise<HomouApiResponse<unknown>>;
  pullCloudflareSync(): Promise<HomouApiResponse<unknown>>;
  listTokens(): Promise<HomouApiResponse<unknown>>;
  createToken(input: HomouTokenCreateInput): Promise<HomouApiResponse<unknown>>;
  revokeToken(id: string): Promise<HomouApiResponse<unknown>>;
}

function normalizeHomouBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/api") ? trimmed.slice(0, -4) : trimmed;
}

function buildApiUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | boolean | undefined>,
): string {
  const cleanPath = path.startsWith("/api/")
    ? path
    : path.startsWith("/")
      ? `/api${path}`
      : `/api/${path}`;
  const url = new URL(`${baseUrl}${cleanPath}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) {
        url.searchParams.set(k, String(v));
      }
    }
  }
  return url.toString();
}

export function createHomouBridge(config: HomouBridgeConfig): HomouBridge {
  const baseUrl = normalizeHomouBaseUrl(config.baseUrl);
  const token = config.token?.trim() ? config.token.trim() : undefined;
  const fetchImpl = config.fetchImpl ?? fetch;

  async function request<T = unknown>(options: HomouRequestOptions): Promise<HomouApiResponse<T>> {
    const url = buildApiUrl(baseUrl, options.path, options.query);
    const headers: Record<string, string> = {};
    if (token) {
      headers["authorization"] = `Bearer ${token}`;
    } else {
      headers["x-crm"] = "1";
    }
    let bodyPayload: string | undefined;
    if (options.rawTextBody !== undefined) {
      headers["content-type"] = options.contentType ?? "text/plain; charset=utf-8";
      bodyPayload = options.rawTextBody;
    } else if (options.body !== undefined) {
      headers["content-type"] = options.contentType ?? "application/json";
      bodyPayload = JSON.stringify(options.body);
    }

    try {
      const response = await fetchImpl(url, {
        method: options.method,
        headers,
        ...(bodyPayload !== undefined ? { body: bodyPayload } : {}),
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
        return { ok: false, status: response.status, error: errMsg, data: parsed as T };
      }
      return { ok: true, status: response.status, data: parsed as T };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, status: 0, error: `Homou unreachable at ${baseUrl}: ${msg}` };
    }
  }

  return {
    baseUrl,
    hasToken: Boolean(token),
    request,
    getHealth: () => request({ method: "GET", path: "/health" }),
    ping: () => request({ method: "GET", path: "/connections" }),
    listProjects: () => request({ method: "GET", path: "/projects" }),
    getProject: (id) => request({ method: "GET", path: `/projects/${encodeURIComponent(id)}` }),
    createProject: (input) => request({ method: "POST", path: "/projects", body: input }),
    updateProject: (id, patch) => request({ method: "PATCH", path: `/projects/${encodeURIComponent(id)}`, body: patch }),
    deleteProject: (id) => request({ method: "DELETE", path: `/projects/${encodeURIComponent(id)}` }),
    listSegments: (query) => request({ method: "GET", path: "/segments", ...(query ? { query } : {}) }),
    getSegment: (id) => request({ method: "GET", path: `/segments/${encodeURIComponent(id)}` }),
    createSegment: (input) => request({ method: "POST", path: "/segments", body: input }),
    updateSegment: (id, patch) => request({ method: "PATCH", path: `/segments/${encodeURIComponent(id)}`, body: patch }),
    deleteSegment: (id) => request({ method: "DELETE", path: `/segments/${encodeURIComponent(id)}` }),
    listCompanies: (params) => request({ method: "GET", path: "/companies", ...(params ? { query: params } : {}) }),
    queryCompanies: (body) => request({ method: "POST", path: "/companies/query", body }),
    findExistingCompanies: (params) => request({ method: "GET", path: "/companies/existing", query: params }),
    getCompany: (id) => request({ method: "GET", path: `/companies/${encodeURIComponent(id)}` }),
    createCompany: (body) => request({ method: "POST", path: "/companies", body }),
    updateCompany: (id, body) => request({ method: "PATCH", path: `/companies/${encodeURIComponent(id)}`, body }),
    deleteCompany: (id) => request({ method: "DELETE", path: `/companies/${encodeURIComponent(id)}` }),
    listContacts: (params) => request({ method: "GET", path: "/contacts", ...(params ? { query: params } : {}) }),
    queryContacts: (body) => request({ method: "POST", path: "/contacts/query", body }),
    findExistingContacts: (params) => request({ method: "GET", path: "/contacts/existing", query: params }),
    getContact: (id) => request({ method: "GET", path: `/contacts/${encodeURIComponent(id)}` }),
    createContact: (body) => request({ method: "POST", path: "/contacts", body }),
    updateContact: (id, body) => request({ method: "PATCH", path: `/contacts/${encodeURIComponent(id)}`, body }),
    deleteContacts: (ids) => request({ method: "POST", path: "/contacts/delete", body: { ids } }),
    mergeContacts: (id, otherId, take) =>
      request({
        method: "POST",
        path: `/contacts/${encodeURIComponent(id)}/merge`,
        body: { otherId, ...(take ? { take } : {}) },
      }),
    findDuplicateContacts: () => request({ method: "GET", path: "/contacts/duplicates" }),
    importContacts: (body) => request({ method: "POST", path: "/contacts/import", body }),
    importContactsCsv: (csvText) =>
      request({ method: "POST", path: "/contacts/import-csv", rawTextBody: csvText, contentType: "text/csv; charset=utf-8" }),
    exportContactsCsv: (query) =>
      request<string>({ method: "GET", path: "/contacts/export.csv", ...(query ? { query } : {}) }),
    tagContacts: (body) => request({ method: "POST", path: "/contacts/tags", body }),
    listPipelines: (params) => request({ method: "GET", path: "/pipelines", ...(params ? { query: params } : {}) }),
    createPipeline: (body) => request({ method: "POST", path: "/pipelines", body }),
    updatePipeline: (id, body) => request({ method: "PATCH", path: `/pipelines/${encodeURIComponent(id)}`, body }),
    listOpportunities: (params) => request({ method: "GET", path: "/opportunities", ...(params ? { query: params } : {}) }),
    queryOpportunities: (body) => request({ method: "POST", path: "/opportunities/query", body }),
    countOpportunities: (body) => request({ method: "POST", path: "/opportunities/counts", body: body ?? {} }),
    getOpportunity: (id) => request({ method: "GET", path: `/opportunities/${encodeURIComponent(id)}` }),
    createOpportunity: (body) => request({ method: "POST", path: "/opportunities", body }),
    updateOpportunity: (id, body) => request({ method: "PATCH", path: `/opportunities/${encodeURIComponent(id)}`, body }),
    deleteOpportunity: (id) => request({ method: "DELETE", path: `/opportunities/${encodeURIComponent(id)}` }),
    listConversations: (params) => request({ method: "GET", path: "/conversations", ...(params ? { query: params } : {}) }),
    getConversation: (id) => request({ method: "GET", path: `/conversations/${encodeURIComponent(id)}` }),
    updateConversation: (id, body) => request({ method: "PATCH", path: `/conversations/${encodeURIComponent(id)}`, body }),
    listMessages: (params) => request({ method: "GET", path: "/messages", ...(params ? { query: params } : {}) }),
    sendMessage: (body) => request({ method: "POST", path: "/messages", body }),
    listScheduledMessages: (contactId) =>
      request({ method: "GET", path: "/messages/scheduled", ...(contactId ? { query: { contactId } } : {}) }),
    cancelScheduledMessage: (id) => request({ method: "DELETE", path: `/messages/${encodeURIComponent(id)}/scheduled` }),
    listApprovals: (status) =>
      request({ method: "GET", path: "/ai/approvals", ...(status ? { query: { status } } : {}) }),
    getApprovalCount: () => request({ method: "GET", path: "/ai/approvals/count" }),
    getApproval: (id) => request({ method: "GET", path: `/ai/approvals/${encodeURIComponent(id)}` }),
    stageApproval: (body) => request({ method: "POST", path: "/ai/approvals", body }),
    editApproval: (id, args) => request({ method: "PATCH", path: `/ai/approvals/${encodeURIComponent(id)}`, body: { args } }),
    approveApproval: (id, always) =>
      request({
        method: "POST",
        path: `/ai/approvals/${encodeURIComponent(id)}/approve`,
        body: always !== undefined ? { always } : {},
      }),
    denyApproval: (id) => request({ method: "POST", path: `/ai/approvals/${encodeURIComponent(id)}/deny` }),
    acquireLock: (body) => {
      const rawKey = body.targetKey ?? body.contactId ?? "";
      const targetKey = rawKey.includes(":") ? rawKey : `contact:${rawKey}`;
      return request({
        method: "POST",
        path: "/locks/acquire",
        body: { targetKey, ownerId: body.ownerId, ...(body.ttlSeconds !== undefined ? { ttlSeconds: body.ttlSeconds } : {}) },
      });
    },
    renewLock: (body) => {
      const rawKey = body.targetKey ?? body.contactId ?? "";
      const targetKey = rawKey.includes(":") ? rawKey : `contact:${rawKey}`;
      return request({
        method: "POST",
        path: "/locks/renew",
        body: {
          targetKey,
          ownerId: body.ownerId,
          fencingToken: body.fencingToken,
          ...(body.ttlSeconds !== undefined ? { ttlSeconds: body.ttlSeconds } : {}),
        },
      });
    },
    releaseLock: (body) => {
      const rawKey = body.targetKey ?? body.contactId ?? "";
      const targetKey = rawKey.includes(":") ? rawKey : `contact:${rawKey}`;
      return request({
        method: "POST",
        path: "/locks/release",
        body: {
          targetKey,
          ownerId: body.ownerId,
          ...(body.fencingToken !== undefined ? { fencingToken: body.fencingToken } : {}),
        },
      });
    },
    getLock: (contactIdOrTargetKey) => {
      const targetKey = contactIdOrTargetKey.includes(":") ? contactIdOrTargetKey : `contact:${contactIdOrTargetKey}`;
      return request({ method: "GET", path: "/locks", query: { targetKey } });
    },
    listBlocklist: () => request({ method: "GET", path: "/blocklist" }),
    addBlocklist: (values, extra) =>
      request({
        method: "POST",
        path: "/blocklist",
        body: {
          ...(values.length > 0 ? { values: [...values] } : {}),
          ...(extra ?? {}),
        },
      }),
    listWorkflows: () => request({ method: "GET", path: "/workflows" }),
    getWorkflow: (id) => request({ method: "GET", path: `/workflows/${encodeURIComponent(id)}` }),
    createWorkflow: (body) => request({ method: "POST", path: "/workflows", body }),
    updateWorkflow: (id, body) => request({ method: "PATCH", path: `/workflows/${encodeURIComponent(id)}`, body }),
    checkWorkflow: (id, practice) =>
      request({
        method: "GET",
        path: `/workflows/${encodeURIComponent(id)}/check`,
        ...(practice !== undefined ? { query: { practice } } : {}),
      }),
    publishWorkflow: (id, body) =>
      request({ method: "POST", path: `/workflows/${encodeURIComponent(id)}/publish`, body: body ?? {} }),
    pauseWorkflow: (id) => request({ method: "POST", path: `/workflows/${encodeURIComponent(id)}/pause` }),
    unpublishWorkflow: (id, stopRuns) =>
      request({
        method: "POST",
        path: `/workflows/${encodeURIComponent(id)}/unpublish`,
        body: { stopRuns: stopRuns ?? false },
      }),
    enrollWorkflowPeople: (id, body) =>
      request({ method: "POST", path: `/workflows/${encodeURIComponent(id)}/people`, body }),
    getWorkflowStats: (id, range) =>
      request({
        method: "GET",
        path: `/workflows/${encodeURIComponent(id)}/stats`,
        ...(range ? { query: { range } } : {}),
      }),
    listMailboxes: () => request({ method: "GET", path: "/mailboxes" }),
    updateMailbox: (id, body) => request({ method: "PATCH", path: `/mailboxes/${encodeURIComponent(id)}`, body }),
    checkMailbox: (id) => request({ method: "POST", path: `/mailboxes/${encodeURIComponent(id)}/check` }),
    getMailboxProtection: () => request({ method: "GET", path: "/mailboxes/protection" }),
    updateMailboxProtection: (body) => request({ method: "PATCH", path: "/mailboxes/protection", body }),
    getSendingToday: () => request({ method: "GET", path: "/mailboxes/today" }),
    listTasks: (params) => request({ method: "GET", path: "/tasks", ...(params ? { query: params } : {}) }),
    createTask: (body) => request({ method: "POST", path: "/tasks", body }),
    updateTask: (id, body) => request({ method: "PATCH", path: `/tasks/${encodeURIComponent(id)}`, body }),
    deleteTask: (id) => request({ method: "DELETE", path: `/tasks/${encodeURIComponent(id)}` }),
    listNotes: (params) => request({ method: "GET", path: "/notes", ...(params ? { query: params } : {}) }),
    createNote: (body) => request({ method: "POST", path: "/notes", body }),
    updateNote: (id, body) => request({ method: "PATCH", path: `/notes/${encodeURIComponent(id)}`, body }),
    deleteNote: (id) => request({ method: "DELETE", path: `/notes/${encodeURIComponent(id)}` }),
    listTags: () => request({ method: "GET", path: "/tags" }),
    createTag: (body) => request({ method: "POST", path: "/tags", body }),
    listFields: () => request({ method: "GET", path: "/fields" }),
    createField: (body) => request({ method: "POST", path: "/fields", body }),
    listSmartLists: (object) =>
      request({ method: "GET", path: "/lists", ...(object ? { query: { object } } : {}) }),
    saveSmartList: (body) => request({ method: "POST", path: "/lists", body }),
    listCalendars: () => request({ method: "GET", path: "/calendars" }),
    listAppointments: (params) => request({ method: "GET", path: "/appointments", ...(params ? { query: params } : {}) }),
    bookAppointment: (body) => request({ method: "POST", path: "/appointments", body }),
    listKnowledge: () => request({ method: "GET", path: "/knowledge" }),
    createKnowledge: (body) => request({ method: "POST", path: "/knowledge", body }),
    getToday: (timezone) =>
      request({ method: "GET", path: "/reports/today", ...(timezone ? { query: { timezone } } : {}) }),
    getOverview: (params) => request({ method: "GET", path: "/reports/overview", ...(params ? { query: params } : {}) }),
    getConnections: () => request({ method: "GET", path: "/connections" }),
    setPracticeMode: (on) => request({ method: "POST", path: "/account/practice", body: { on } }),
    search: (q) => request({ method: "GET", path: "/search", query: { q } }),
    emitEvent: (body) => request({ method: "POST", path: "/events/emit", body }),
    getSyncStatus: () => request({ method: "GET", path: "/sync/status" }),
    triggerSync: () => request({ method: "POST", path: "/sync/now" }),
    configureCloudflareSync: (input) => request({ method: "POST", path: "/sync/cloudflare/config", body: input }),
    getCloudflareSyncConfig: () => request({ method: "GET", path: "/sync/cloudflare/config" }),
    getCloudflareSyncStatus: () => request({ method: "GET", path: "/sync/cloudflare/status" }),
    pushCloudflareSync: () => request({ method: "POST", path: "/sync/cloudflare/push" }),
    pullCloudflareSync: () => request({ method: "POST", path: "/sync/cloudflare/pull" }),
    listTokens: () => request({ method: "GET", path: "/tokens" }),
    createToken: (input) => request({ method: "POST", path: "/tokens", body: input }),
    revokeToken: (id) => request({ method: "DELETE", path: `/tokens/${encodeURIComponent(id)}` }),
  };
}
