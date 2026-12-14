// spec/engine/index.md, "Story: Review one exact action before release"
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { Schema as S } from "effect";
import { chromium } from "playwright";
import { handoffAvailable, sameAccount } from "../gen/engine.ts";
import { canSendOutreach } from "../gen/engine__marketingPolicy.ts";
import { requireCampaignEvidence } from "./agents.ts";
import { checkAsset } from "./assets.ts";
import { active, identity } from "./authority.ts";
import { handoff, surfaces } from "./browser-surfaces.ts";
import { checkRecipient, counted, day } from "./contacts.ts";
import { requireDistributionEvidence } from "./distribution-check.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { opportunityBinding } from "./opportunities.ts";
import { id, type Action } from "./records.ts";
import { currentBrief } from "./revisions.ts";
import { reserved } from "./spending.ts";

const reviewUrl = "https://handoff.invalid/review";
const templateHash = "3ba9e033667d80e780aa1d6d5dbc6c0cbc76e0fd20254d78e8ff2567ce13fce6";
const request = S.Struct({ id, fingerprint:id });
const client = promisify(execFile);
const mail = "https://mail.google.com/mail/#drafts";
const direct = ["message", "reply"];
const social = ["post", "comment", ...direct];
const routes = new Map<string, [string, string[]]>([
  ...["email", "sales", "vc", "partners", "referral", "press", "creators", "podcast"].map(
    (channel):[string, [string, string[]]] => [channel, [mail, direct]]),
  ["whatsapp", ["https://web.whatsapp.com/", direct]],
  ["sms", ["https://messages.google.com/web/", direct]],
  ["telegram", ["https://web.telegram.org/", social]],
  ["linkedin", ["https://www.linkedin.com/feed/", social]],
  ["x", ["https://x.com/home", social]],
  ["instagram", ["https://www.instagram.com/", ["post", ...direct]]],
  ["facebook", ["https://www.facebook.com/", social]],
  ["threads", ["https://www.threads.com/", social]],
  ["bluesky", ["https://bsky.app/", social]],
  ["tiktok", ["https://www.tiktok.com/studio", ["post"]]],
  ["youtube", ["https://studio.youtube.com/", ["post"]]],
  ["reddit", ["https://www.reddit.com/", social]],
  ["discord", ["https://discord.com/channels/@me", social]],
  ["slack", ["https://app.slack.com/", social]],
  ["pinterest", ["https://www.pinterest.com/", social]],
  ["producthunt", ["https://www.producthunt.com/", ["submit", "comment", "post"]]],
  ["newsletter", ["https://substack.com/", ["post"]]],
  ["events", ["https://www.eventbrite.com/", ["submit", "post"]]],
]);
const guides = "1624552cbd4c76129aacc0adaae82e6276ca9390415372c87e2d7dd08c93ac6f";
const privateFields = /(?:-----BEGIN .*PRIVATE KEY-----|\b(?:api[_ -]?key|authorization|password|secret|access[_ -]?token|refresh[_ -]?token|cookie|signature|session[_ -]?id)\s*[:=]|\bbearer\s+\S+|\b(?:sk[-_]|gh[pousr]_|github_pat_|AKIA|xox[baprs]-|eyJ)[a-z0-9_.-]{12,}|https?:\/\/[^/\s]+@|[?&#](?:auth|key|sig|token|code|session|credential)=|\b(?:file|javascript|data|blob|chrome|smb):(?:\/|text|image|application|alert)|[\u202a-\u202e\u2066-\u2069])/iu;

function safe<T>(reason:string, run:()=>T) {
  try { return run(); }
  catch { throw new Error(reason); }
}

function publisher(packet:Action["packet"]) {
  const path = routes.get(packet.channel);
  requireThat(path && path[1].includes(packet.kind), "Use an eligible human publisher and supported action");
  const selected = surfaces.get(packet.channel);
  const approved = fingerprint([...routes.keys()].map(channel => [channel, surfaces.get(channel)]));
  requireThat(selected && approved === guides && path[0] === selected.url,
    "The approved publisher or its instructions changed");
  const help = safe("Publisher instructions unavailable", () => handoff(packet));
  requireThat(help.url === path[0], "Publisher location changed");
  return { label:selected.label, url:path[0], instructions:help.instructions };
}

function review(workspace:Workspace, productId:string, input:unknown) {
  const key = safe("Provide only the reserved action ID and its exact fingerprint", () => parse(request, input));
  requireThat(!workspace.simulated, "Use a live operator workspace for supervised handoffs");
  const tables = safe("Select the owning product", () => workspace.tables(productId));
  return () => workspace.store.transaction(() => {
    safe("Campaign ledger changed outside the engine", () => workspace.store.verify());
    const at = workspace.now();
    const row = safe("No reserved action in this product", () => tables.actions.get(key.id));
    const { packet } = row;
    const product = tables.products.get(productId);
    const account = safe("The original account is unavailable", () => tables.accounts.get(packet.accountId));
    const exact = packet.productId === productId && packet.id === key.id && row.fingerprint === key.fingerprint
      && row.fingerprint === fingerprint(packet) && !!row.reviewedBy && !row.erased;
    const supervised = !packet.scenario && !packet.provider && !packet.community && !packet.amountCents && !packet.imageUrl
      && !packet.videoUrl && !packet.privacy && packet.madeForKids === undefined && packet.synthetic === undefined
      && !("providerSubmittedAt" in row) && !row.flight && !row.pendingReceipt && !row.receipt && !row.receiptHash && !row.result && !tables.mail.find(packet.id)
      && row.reservedAt !== undefined && row.reservedAt <= at && !account.device
      && (tables.devices.find(account.id)?.expires ?? 0) <= row.reservedAt;
    const healthy = active(tables, productId) && !tables.mode.get("clock").simulated
      && sameAccount(productId, account.productId, !account.suspended, product.paused)
      && account.channel === packet.channel && account.sender === packet.sender && packet.accountHash === identity(account)
      && currentBrief(product, packet.briefHash) && !account.takeover && account.risk <= 24 && account.warmupDay > 0
      && (packet.dueAt ?? 0) <= at;
    requireThat(handoffAvailable(row.state, exact, supervised, healthy) && row.reviewedBy,
      !exact ? "Check the original approval, product and fingerprint" :
        !healthy ? "Review unavailable while the product, account or campaign is changed, paused or unsafe" :
          "Select a single pending, unpaid handoff without a provider, device, mail draft or prior result");
    const service = publisher(packet);
    const used = tables.actions.list().filter(other => other.packet.id !== packet.id && counted(other)
      && (reserved(other) || Math.floor((other.reservedAt ?? 0) / day) === Math.floor(at / day)));
    const onAccount = used.filter(other => other.packet.accountId === account.id);
    requireThat(!onAccount.some(reserved) && onAccount.length < account.dailyCap, "Another claim or a revised account cap blocks review");
    if (packet.contactId) {
      requireThat(tables.permissions.find(packet.contactId), "Require a current operator permission review");
      requireThat(canSendOutreach(false, false, product.paused, used.filter(other => other.packet.contactId || other.packet.community).length,
        product.limits.sends), "Outreach capacity has changed");
      safe("Check current contact permission, suppression, local time and sender safety",
        () => checkRecipient(tables, row, at, onAccount.length, account.dailyCap));
    }
    safe("Review campaign, opportunity and creative evidence again", () => {
      requireCampaignEvidence(tables, packet, at);
      requireDistributionEvidence(tables, packet, at);
      requireThat(opportunityBinding(tables, productId, packet, at) === packet.opportunityHash, "Changed opportunity");
      checkAsset(tables, packet);
    });
    const fields = {
      source:service.label + " · " + packet.kind, route:product.brief.name + " · " + packet.campaign,
      sender:packet.sender, target:packet.target, account:packet.accountId, subject:packet.subject ?? "", body:packet.body,
      reviewer:row.reviewedBy, rights:packet.rights ?? "No separate rights statement", review:packet.review ?? "No separate review note",
      media:packet.asset && packet.assetHash ? packet.asset + " · SHA-256 " + packet.assetHash : "No attachment",
      guide:service.instructions, publisher:service.url, action:packet.id, fingerprint:row.fingerprint,
    };
    requireThat(Object.values(fields).every(text => !privateFields.test(text)
      && !/[\p{Cc}\p{Cs}]/u.test(text.replaceAll(/[\r\n\t]/g, ""))), "Remove credentials or unsafe controls and review a new packet");
    const seal = fingerprint([fields, account, row.reservedAt, product.limits,
      packet.contactId && [tables.contacts.get(packet.contactId), tables.permissions.get(packet.contactId)]]);
    return { fields, seal };
  });
}

function desktop() {
  const env: Record<string, string> = { PATH:"/usr/bin:/bin" };
  for (const name of ["HOME", "TMPDIR", "LANG", "USER", "DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS", "SystemRoot", "TEMP", "USERPROFILE"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

async function show(workspace:Workspace, productId:string, input:unknown, interactive:boolean) {
  const verify = review(workspace, productId, input);
  const initial = verify();
  const html = safe("Private review template unavailable", () => readFileSync(new URL("../../../prototype/handoff.html", import.meta.url), "utf8"));
  requireThat(createHash("sha256").update(html).digest("hex") === templateHash, "Private review template needs verification");
  requireThat(!process.env.PWDEBUG && !process.env.DEBUG && !process.env.PW_TEST_CONNECT_WS_ENDPOINT,
    "Close debugging and remote browser connections before private review");
  const browser = await chromium.launch({ headless:!interactive, env:desktop(),
    args:["--disable-background-networking", "--disable-component-update", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server"] })
    .catch(() => { throw new Error("Start a local Chromium desktop with Playwright installed"); });
  try {
    const context = await browser.newContext({ acceptDownloads:false, serviceWorkers:"block", viewport:null });
    const page = await context.newPage();
    context.on("page", other => { if (other !== page) void other.close().catch(() => undefined); });
    const challenge = randomUUID();
    let loaded = false;
    let seen = false;
    let ended = false;
    let opening:Promise<boolean> | undefined;
    await context.routeWebSocket("**/*", async socket => { await socket.close(); });
    await context.route("**/*", async route => {
      const req = route.request();
      if (loaded || req.url() !== reviewUrl || req.method() !== "GET" || req.resourceType() !== "document"
        || req.frame() !== page.mainFrame()) return route.abort("blockedbyclient");
      loaded = true;
      return route.fulfill({ contentType:"text/html;charset=utf-8", body:html, headers:{
        "Cache-Control":"no-store", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff",
        "Content-Security-Policy":"frame-ancestors 'none'", "Cross-Origin-Opener-Policy":"same-origin",
        "Permissions-Policy":"camera=(), microphone=(), geolocation=(), clipboard-read=()" + (interactive ? "" : ", clipboard-write=()"),
      } });
    });
    await page.exposeBinding("checkHandoff", async (source, operation:unknown, proof:unknown) => {
      if (ended || source.page !== page || source.frame !== page.mainFrame() || page.url() !== reviewUrl || page.isClosed()) return false;
      if (operation === "view" ? seen : !seen || proof !== challenge) return false;
      try {
        const current = verify();
        requireThat(current.seal === initial.seal, "Review changed");
        if (operation === "view") {
          seen = true;
          return { challenge, interactive, fields:current.fields };
        }
        if (operation === "check" || operation === "copy-body" || (operation === "copy-subject" && current.fields.subject)) return true;
        if (operation !== "open" || opening) return false;
        if (interactive) {
          const executable = process.platform === "darwin" ? "/usr/bin/open" : process.platform === "linux" ? "/usr/bin/xdg-open" : undefined;
          requireThat(executable, "The operating system has no approved publisher launcher");
          opening = client(executable, [current.fields.publisher], { env:desktop(), timeout:10000, maxBuffer:8192, shell:false })
            .then(() => true, () => false);
          requireThat(await opening, "The publisher could not be opened");
        } else opening = Promise.resolve(false);
        return true;
      } catch {
        ended = true;
        return false;
      }
    });
    await page.goto(reviewUrl, { waitUntil:"domcontentloaded" });
    await page.getByRole("main").waitFor({ state:"visible", timeout:5000 });
    requireThat(seen && !ended, "Invalid review session");
    const closed = page.waitForEvent("close", { timeout:0 }).catch(() => undefined).then(async () => {
      ended = true;
      await browser.close().catch(() => undefined);
      return { id:initial.fields.action, opened:await opening ?? false };
    });
    return { page, closed };
  } catch {
    await browser.close().catch(() => undefined);
    throw new Error("Private view unavailable. Verify the reservation, publisher and permissions again");
  }
}

export function previewHandoff(workspace:Workspace, productId:string, input:unknown) {
  return show(workspace, productId, input, false);
}

export async function reviewHandoff(workspace:Workspace, productId:string, input:unknown) {
  const { closed } = await show(workspace, productId, input, true);
  return closed;
}
