// spec/engine/index.md, "Story: Run digital influencers / An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so"
import { readNonEmptyString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createPostizBridge, DEFAULT_POSTIZ_URL, normalizePostizUrl, postizKeyRef } from "../postiz/bridge.ts";
import { readPostizSettings } from "../postiz/launcher.ts";
import { loadEncryptedSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse } from "./context.ts";

const TOOL = "gtm_setup";
const SERVER_ERROR = 500;

function chooseUrl(args: JsonObject, ws: WorkspaceRow | undefined): string {
  return normalizePostizUrl(readNonEmptyString(args, "postiz_url") ?? ws?.postiz_url ?? DEFAULT_POSTIZ_URL);
}

export async function connectPostiz(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
  const url = chooseUrl(args, ws);
  const ref = postizKeyRef(ws.id, url);
  const apiKey = readNonEmptyString(args, "postiz_key") ?? loadEncryptedSecret(ref, ctx.secretsPath);
  if (!apiKey) {
    return errResponse(TOOL, op, `Connecting needs postiz_key. Sign in at ${url}, open Settings, Developers, Public API, and copy the key. Nothing was changed`);
  }
  const bridge = createPostizBridge({ baseUrl: url, apiKey, fetchImpl: ctx.fetchImpl });
  const accepted = await bridge.ping();
  if (!accepted.ok) {
    const why = accepted.status === 0 ? `Postiz does not answer at ${url}. Start it with gtm postiz start` : `Postiz at ${url} did not accept this key: ${accepted.error ?? accepted.status}`;
    return errResponse(TOOL, op, `${why}. Nothing was changed${ws.postiz_key_ref ? ", and the key saved before is still in use" : ""}`);
  }
  saveEncryptedSecret(ref, apiKey, ctx.secretsPath);
  ctx.db.prepare("UPDATE workspaces SET postiz_url = ?, postiz_key_ref = ?, updated_at = ? WHERE id = ?").run(url, ref, Date.now(), ws.id);
  const channels = await bridge.listChannels();
  return okResponse(TOOL, op, {
    workspace_id: ws.id,
    postiz_url: url,
    connected: true,
    channels: "error" in channels ? [] : channels,
    note: "The person who owns each login connects it in Postiz under Add Channel. Then link it with gtm influencer channel.link (persona, platform)",
  });
}

export async function describePostiz(ctx: EngineContext, ws: WorkspaceRow | undefined, op: string, args: JsonObject): Promise<ToolResponse> {
  const url = chooseUrl(args, ws);
  const apiKey = ws?.postiz_key_ref ? loadEncryptedSecret(ws.postiz_key_ref, ctx.secretsPath) : undefined;
  const bridge = createPostizBridge({ baseUrl: url, ...(apiKey ? { apiKey } : {}), fetchImpl: ctx.fetchImpl });
  const answer = await bridge.ping();
  const running = answer.status > 0 && answer.status < SERVER_ERROR;
  const channels = running && answer.ok ? await bridge.listChannels() : [];
  const settings = readPostizSettings();
  const next = !running
    ? "Start Postiz with gtm postiz start"
    : !answer.ok
      ? `Sign in at ${url}, copy the key under Settings, Developers, Public API, and run gtm postiz connect --postiz-key <key>`
      : "error" in channels || channels.length === 0
        ? `The person who owns each login connects it at ${url} under Add Channel`
        : "Link each channel with gtm influencer channel.link (persona, platform), then queue approved pieces with post.queue";
  return okResponse(TOOL, op, {
    postiz_url: url,
    running,
    connected: answer.ok,
    channels: "error" in channels ? [] : channels,
    settings_file: settings.envFile,
    keys_set: settings.set,
    files_public: settings.storesFilesPublicly,
    ...(settings.written && !settings.storesFilesPublicly
      ? { note: "Files are kept on this computer. TikTok and Instagram fetch a video from a public address, so they need the CLOUDFLARE_ values and STORAGE_PROVIDER=cloudflare in the settings file" }
      : {}),
    next,
  });
}
