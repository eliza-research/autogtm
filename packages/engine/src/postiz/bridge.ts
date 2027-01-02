// spec/engine/index.md, "Story: Run digital influencers / An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so"
import { isJsonObject, readNonEmptyString, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";

export const DEFAULT_POSTIZ_URL = "http://localhost:4007";
const API = "/api/public/v1";

export interface PostizAnswer {
  ok: boolean;
  status: number;
  data: unknown;
  error?: string;
}

export interface PostizChannel {
  id: string;
  name: string;
  platform: string;
  handle: string | null;
  disabled: boolean;
  needsReconnect: boolean;
}

export interface PostizPost {
  id: string;
  reported: string;
  url: string | null;
  error: string | null;
  publishDate: string | null;
  channelId: string | null;
}

export interface PostizMedia {
  id: string;
  path: string;
}

export interface PostizBridge {
  readonly baseUrl: string;
  ping: () => Promise<PostizAnswer>;
  listChannels: () => Promise<PostizChannel[] | { error: string }>;
  upload: (name: string, bytes: Uint8Array, type: string) => Promise<PostizMedia | { error: string }>;
  createPost: (body: JsonObject) => Promise<{ id: string } | { error: string }>;
  listPosts: (fromMs: number, toMs: number) => Promise<PostizPost[] | { error: string }>;
  deletePost: (id: string) => Promise<PostizAnswer>;
  readNumbers: (path: string, days: number) => Promise<JsonObject[] | { error: string }>;
}

export function normalizePostizUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "").replace(/\/api$/, "");
}

export function postizKeyRef(workspaceId: string, postizUrl: string): string {
  return `postiz:${workspaceId}@${normalizePostizUrl(postizUrl)}`;
}

function describeFailure(status: number, data: unknown): string {
  const said = isJsonObject(data) ? (readNonEmptyString(data, "msg") ?? readNonEmptyString(data, "message")) : typeof data === "string" ? data.slice(0, 200) : undefined;
  return said ? `HTTP ${status}: ${said}` : `HTTP ${status}`;
}

function readChannel(row: unknown): PostizChannel[] {
  if (!isJsonObject(row)) return [];
  const id = readNonEmptyString(row, "id");
  const platform = readNonEmptyString(row, "identifier");
  if (!id || !platform) return [];
  return [
    {
      id,
      platform,
      name: readString(row, "name") ?? "",
      handle: readNonEmptyString(row, "profile") ?? null,
      disabled: row["disabled"] === true,
      needsReconnect: row["refreshNeeded"] === true,
    },
  ];
}

function readPost(row: unknown): PostizPost[] {
  if (!isJsonObject(row)) return [];
  const id = readNonEmptyString(row, "id");
  if (!id) return [];
  const channel = isJsonObject(row["integration"]) ? row["integration"] : {};
  return [
    {
      id,
      reported: readNonEmptyString(row, "state") ?? "QUEUE",
      url: readNonEmptyString(row, "releaseURL") ?? null,
      error: readNonEmptyString(row, "error") ?? null,
      publishDate: readNonEmptyString(row, "publishDate") ?? null,
      channelId: readNonEmptyString(channel, "id") ?? null,
    },
  ];
}

export function createPostizBridge(options: { baseUrl: string; apiKey?: string; fetchImpl?: typeof fetch }): PostizBridge {
  const baseUrl = normalizePostizUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? fetch;

  const send = async (method: string, path: string, body?: JsonObject | FormData): Promise<PostizAnswer> => {
    try {
      const isForm = body instanceof FormData;
      const response = await fetchImpl(`${baseUrl}${API}${path}`, {
        method,
        headers: { ...(options.apiKey ? { Authorization: options.apiKey } : {}), ...(body && !isForm ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: isForm ? body : JSON.stringify(body) } : {}),
      });
      const text = await response.text();
      const data: unknown = text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text;
      return response.ok ? { ok: true, status: response.status, data } : { ok: false, status: response.status, data, error: describeFailure(response.status, data) };
    } catch (err) {
      return { ok: false, status: 0, data: null, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const refuse = (answer: PostizAnswer) => ({ error: answer.error ?? `HTTP ${answer.status}` });

  return {
    baseUrl,
    ping: () => send("GET", "/is-connected"),
    listChannels: async () => {
      const answer = await send("GET", "/integrations");
      return answer.ok && Array.isArray(answer.data) ? answer.data.flatMap(readChannel) : refuse(answer);
    },
    upload: async (name, bytes, type) => {
      const form = new FormData();
      form.append("file", new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), name);
      const answer = await send("POST", "/upload", form);
      const id = isJsonObject(answer.data) ? readNonEmptyString(answer.data, "id") : undefined;
      const path = isJsonObject(answer.data) ? readNonEmptyString(answer.data, "path") : undefined;
      return answer.ok && id && path ? { id, path } : refuse(answer);
    },
    createPost: async (body) => {
      const answer = await send("POST", "/posts", body);
      const first: unknown = Array.isArray(answer.data) ? answer.data[0] : undefined;
      const id = isJsonObject(first) ? readNonEmptyString(first, "postId") : undefined;
      return answer.ok && id ? { id } : refuse(answer);
    },
    listPosts: async (fromMs, toMs) => {
      const range = new URLSearchParams({ startDate: new Date(fromMs).toISOString(), endDate: new Date(toMs).toISOString() });
      const answer = await send("GET", `/posts?${range.toString()}`);
      const posts = isJsonObject(answer.data) ? answer.data["posts"] : answer.data;
      return answer.ok && Array.isArray(posts) ? posts.flatMap(readPost) : refuse(answer);
    },
    deletePost: (id) => send("DELETE", `/posts/${encodeURIComponent(id)}`),
    readNumbers: async (path, days) => {
      const answer = await send("GET", `/analytics/${path}?date=${days}`);
      return answer.ok && Array.isArray(answer.data) ? answer.data.filter(isJsonObject) : refuse(answer);
    },
  };
}
