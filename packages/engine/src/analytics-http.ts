// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { BlockList, isIP } from "node:net";
import { Schema as S } from "effect";
import { countSignal } from "../gen/engine.ts";
import { active } from "./authority.ts";
import { measurementRecipient } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { label, type Tables } from "./records.ts";

const settings = S.Struct({
  port:S.optionalKey(S.Int), trustedProxy:S.optionalKey(S.Boolean),
  proxyCidrs:S.optionalKey(S.Array(label)), proxyCsv:S.optionalKey(label),
  proxyHosts:S.optionalKey(S.Array(label)), proxyAgents:S.optionalKey(S.Array(label)),
});
const pixel = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const mail = /^\/gtm\/([A-Za-z0-9_-]{43})\/(open\.gif|click)$/;
const web = /^\/gtm\/([A-Za-z0-9_-]{43})\/(page|cta|conversion)\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/;
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const mailAgents = /^mozilla\/5\.0$|apple[ -]?mail|mail[ -]?privacy[ -]?protection|googleimageproxy|yahoo[ -]?mailproxy|image[ -]?proxy/i;
const bots = /^$|proofpoint|mimecast|barracuda|safelinks|urlscan|linkpreview|facebookexternalhit|bot\b|spider|crawler|headless|scanner|curl\/|wget\/|python-requests|prefetch|^node$/i;

function filter(config: typeof settings.Type) {
  const ranges = new BlockList();
  const csv = config.proxyCsv ? readFileSync(config.proxyCsv, "utf8").split(/\r?\n/).map(line =>
    line.split(",", 1)[0].trim().replace(/^"([^"]+)"$/, "$1")).filter(s => s && !s.startsWith("#") && !/^cidr$/i.test(s)) : [];
  requireThat(!config.proxyCsv || csv.length, "Expected proxy ranges in CSV column one");
  for (const entry of ["17.0.0.0/8", ...config.proxyCidrs ?? [], ...csv]) {
    const [ip, bits, ...extra] = entry.split("/");
    const family = isIP(ip);
    requireThat(family && !extra.length && /^\d{1,3}$/.test(bits) && Number(bits) <= (family === 4 ? 32 : 128),
      "Invalid proxy CIDR");
    ranges.addSubnet(ip, Number(bits), family === 4 ? "ipv4" : "ipv6");
  }
  const hosts = ["icloud.com","apple.com","icloud-content.com","googleusercontent.com","protection.outlook.com",
    ...config.proxyHosts ?? []].map(name => name.toLowerCase());
  requireThat(hosts.every(host => hostPattern.test(host)), "Expected a DNS suffix for each verified proxy host");
  const agents = config.proxyAgents?.map(name => name.toLowerCase());
  return (request: IncomingMessage, ip: string, host: string, open: boolean) => {
    if (open && ranges.check(ip, isIP(ip) === 4 ? "ipv4" : "ipv6")) return "network";
    if (open && hosts.some(suffix => host === suffix || host.endsWith("." + suffix))) return "host";
    if (["purpose","sec-purpose","x-purpose","x-moz"].some(key =>
      /prefetch|prerender|preview/i.test(String(request.headers[key] ?? "")))) return "preload";
    const agent = (request.headers["user-agent"] ?? "").trim().toLowerCase();
    if (bots.test(agent) || open && mailAgents.test(agent) || agents?.some(value => agent.includes(value))) return "agent";
    return undefined;
  };
}

function eligible(tables: Tables, source: ReturnType<Tables["analyticsSources"]["get"]>, at: number) {
  if (source.revoked || source.expiresAt <= at) return false;
  if (!source.actionId) return true;
  const action = tables.actions.find(source.actionId);
  const packet = action?.packet;
  if (!action || action.erased || action.state.phase !== "Confirmed" || !action.receipt ||
    !packet?.tracking || !packet.contactId || fingerprint(packet.tracking.token) !== source.id ||
    action.fingerprint !== tables.mail.find(source.actionId)?.fingerprint ||
    tables.optouts.find(source.actionId)) return false;
  try {
    return source.recipientHash === measurementRecipient(tables, packet.productId, packet.contactId, packet.campaign, source.audience, at);
  } catch { return false; }
}

type Exclusion = ReturnType<ReturnType<typeof filter>>;
function record(tables: Tables, source: string, event: string, nonce: string | undefined, excluded: Exclusion,
  consent: boolean, enabled: boolean, at: number) {
  if (!consent || !enabled) return;
  const key = source + ":" + event;
  const stats = { ...tables.analyticsCounts.find(key) ?? {
    raw:0, accepted:0, duplicate:0, network:0, host:0, agent:0, preload:0,
  } };
  const seenKey = nonce && fingerprint([key, nonce]);
  const duplicate = seenKey ? !!tables.analyticsSeen.find(seenKey) : stats.accepted > 0;
  stats.raw++;
  if (countSignal(consent, enabled, !!excluded, duplicate)) {
    stats.accepted++;
    if (seenKey) tables.analyticsSeen.put(seenKey, true, at, "page signal deduplicated");
  } else stats[excluded ?? "duplicate"]++;
  tables.analyticsCounts.put(key, stats, at, "measurement request");
}

function trusted(request: IncomingMessage, secret: string) {
  const value = request.headers["x-autogtm-proxy-key"];
  return typeof value === "string" && Buffer.byteLength(value) === Buffer.byteLength(secret) &&
    timingSafeEqual(Buffer.from(value), Buffer.from(secret));
}

export async function startCollector(workspace: Workspace, productId: string, input: unknown) {
  const tables = workspace.tables(productId);
  const config = parse(settings, input);
  const port = config.port ?? 0;
  const key = config.trustedProxy ? process.env.AUTOGTM_ANALYTICS_PROXY_KEY : undefined;
  requireThat(!config.trustedProxy || (key && /^[A-Za-z0-9_-]{32,256}$/.test(key)), "Set AUTOGTM_ANALYTICS_PROXY_KEY for the trusted local edge");
  requireThat(port === 0 || port >= 1024 && port <= 65535, "Invalid local collector port");
  const classify = filter(config);

  function route(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Connection", "close");
    const headers = req.headers;
    const peer = req.socket.remoteAddress;
    if (peer !== "127.0.0.1" || key && !trusted(req, key)) return res.writeHead(403).end();
    const ip = key ? headers["x-autogtm-client-ip"] : peer;
    const name = key ? headers["x-autogtm-client-host"] : undefined;
    if (typeof ip !== "string" || !isIP(ip) || name !== undefined && (typeof name !== "string" || !hostPattern.test(name)) ||
      Object.values(req.headersDistinct).some(items => items && items.length > 1) ||
      Number(headers["content-length"] ?? 0) !== 0 || "transfer-encoding" in headers) return res.writeHead(400).end();
    const match = req.method === "GET" ? mail.exec(req.url ?? "") : req.method === "POST" ? web.exec(req.url ?? "") : null;
    if (!match) return res.writeHead(404).end();
    const [, token, event, nonce] = match;
    const result = workspace.store.transaction(() => {
      const source = tables.analyticsSources.find(fingerprint(token));
      if (!source || !!source.actionId === !!nonce || event === "click" && !source.destination) return;
      if (nonce && (headers.origin !== source.origin || headers["x-autogtm-consent"] !== "1")) return;
      const at = workspace.now();
      const consent = headers.dnt !== "1" && headers["sec-gpc"] !== "1" && eligible(tables, source, at);
      const excluded = classify(req, ip, name?.toLowerCase() ?? "", event === "open.gif");
      record(tables, source.id, event, nonce, excluded, consent, active(tables, productId), at);
      return source;
    });
    if (!result) return res.writeHead(404).end();
    if (event === "open.gif") return res.writeHead(200, { "Content-Type":"image/gif" }).end(pixel);
    if (event === "click" && result.destination) return res.writeHead(302, { Location:result.destination }).end();
    return res.writeHead(204).end();
  }

  const server = createServer({ requestTimeout:10000, headersTimeout:5000, maxHeaderSize:16384 }, (request, response) => {
    try { route(request, response); }
    catch { response.writeHead(500).end(); }
  });
  server.maxConnections = 32;
  server.maxRequestsPerSocket = 1;
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  requireThat(address && typeof address !== "string", "Missing loopback listener");
  const origin = "http://127.0.0.1:" + String(address.port);
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  return { origin, endpoint:origin + "/gtm/", close };
}
