// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
import { randomUUID } from "node:crypto";
import { Schema as S } from "effect";
import { communityEligible, suppress, touchAllowed } from "../gen/engine.ts";
import { canSendOutreach, maxPlatformReportRisk } from "../gen/engine__marketingPolicy.ts";
import { active, identity, reading } from "./authority.ts";
import { communityReplyFingerprint, pullCommunity, replyCommunity,
  type CommunityComment, type CommunityPage, type CommunityPost, type CommunityTransport } from "./community.ts";
import { seedCommunityPost } from "./community-emulator.ts";
import { incomingText, timestamp } from "./community-input.ts";
import { block, counted, day, isSuppressed, linkAliases } from "./contacts.ts";
import { propose, reserve, reserved, settle } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, label, text } from "./records.ts";
import { rehearsal, SocialFailure } from "./social-network.ts";
import { SocialFlight } from "./social-flight.ts";
import type { SocialOutcome } from "./social-types.ts";

const postInput = S.Struct({ postId: id });
const matchInput = S.Struct({ postId: id, key: id, contactId: id, reviewer: label, evidence: text });
const message = S.Struct({ postId: id, key: id, digest: id, id, text });
const approval = S.Struct({ id, fingerprint: id, reading: S.optionalKey(reading) });
const observation = S.Struct({
  post: S.Struct({ channel: S.Literals(["youtube", "instagram"]), accountId: label, receipt: label, state: S.Literal("confirmed") }),
  key: id, digest: id, commentId: label, threadId: label, authorId: label, text: incomingText, updatedAt: timestamp,
  kind: S.Literals(["positive", "objection", "decline", "stop", "bounce", "delay", "away", "minor", "report", "neutral"]),
  suppressed: S.Boolean, canReply: S.Boolean,
});
const snapshot = S.Struct({
  token: id, transport: label, at: amount, state: S.Literals(["pending", "failed", "partial", "complete", "conflict"]),
  keys: S.Array(id), hasMore: S.Boolean,
});
const cachedComment = S.Struct({
  postId: id, comment: observation, conflict: S.Boolean, observedAt: amount, revisions: amount,
  priorAuthors: S.optionalKey(S.Array(id)),
});
const authorLink = S.Struct({ contactId: id, reviewer: label, evidenceDigest: id, identity: id, at: amount });
const reservation = S.Struct({
  productId: id, postId: id, actionId: id, author: id, digest: id, fingerprint: id, at: amount,
});
const tombstone = S.Struct({ at: amount });
const author = ({ post, authorId }: CommunityComment) => fingerprint([post.channel, post.accountId, authorId]);
const authorRoute = (key: string) => ({ "$community": key });
const route = (row: CommunityComment) => authorRoute(author(row));
const privateRequest = /\b(?:dms?|pms?|direct messag(?:e|es|ing)|private messag(?:e|es|ing)|(?:text|message|call|email|contact|inbox) (?:me|us)|privately|phone number|whatsapp|telegram)\b|(?:\d[\s+().-]*){7}/iu;

function communityTables({ store }: Workspace, productId: string) {
  return {
    comments: store.collection(productId, "community-comment", cachedComment),
    pages: store.collection(productId, "community-page", snapshot),
    links: store.collection(productId, "community-link", authorLink),
    redactions: store.collection(productId, "community-redaction", tombstone),
    claims: store.collection("workspace", "community-reservation", reservation),
  };
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
export function forgetCommunity(workspace: Workspace, productId: string, contactId: string, at: number): void {
  const tables = workspace.tables(productId);
  const { comments, pages, links, redactions, claims } = communityTables(workspace, productId);
  if (!links.list().some(link => link.contactId === contactId)) return;
  const linked = new Set(workspace.store.activity(productId).filter(row => row.collection === "community-link")
    .map(row => parse(id, row.key)));
  const authors = new Set([...linked].filter(key => links.find(key)?.contactId === contactId));

  const keys = new Set<string>();
  const posts = new Set<string>();
  for (const row of comments.list()) {
    if (authors.has(author(row.comment)) || row.priorAuthors?.some(key => authors.has(key))) {
      keys.add(row.comment.key);
      posts.add(row.postId);
    }
  }
  const actions = tables.actions.list();
  for (const { packet } of actions) {
    const key = packet.community?.key;
    if (!key || keys.has(key)) continue;
    const claim = claims.find(key);
    if (claim?.productId === productId && authors.has(claim.author)) {
      keys.add(key);
      posts.add(claim.postId);
    }
  }
  const related = actions.filter(row => row.packet.community && keys.has(row.packet.community.key));
  requireThat(!related.some(reserved), "Reconcile pending actions before erasing");

  for (const key of authors) {
    const profiles = authorRoute(key);
    if (!isSuppressed(tables, profiles)) block(tables, profiles, at, "erased");
    links.erase(key, at);
    redactions.put(key, { at }, at, "community author erased");
  }
  for (const key of keys) {
    comments.erase(key, at);
    redactions.put(key, { at }, at, "community comment erased");
  }
  for (const postId of posts) {
    const page = pages.find(postId);
    if (!page) continue;
    const remaining = page.keys.filter(key => !keys.has(key));
    if (remaining.length !== page.keys.length) pages.put(postId, { ...page, keys: remaining }, at, "community page redacted");
  }
  for (const action of related) {
    const { packet, state, created, reservedAt, verifiedAt } = action;
    const receiptHash = action.receipt ? fingerprint(action.receipt) : action.receiptHash;
    tables.actions.put(packet.id, {
      erased: true, state, created, fingerprint: action.fingerprint,
      ...(reservedAt !== undefined ? { reservedAt } : {}), ...(verifiedAt !== undefined ? { verifiedAt } : {}),
      ...(receiptHash ? { receiptHash } : {}),
      packet: {
        id: packet.id, productId, accountId: packet.accountId, accountHash: packet.accountHash,
        channel: packet.channel, campaign: packet.campaign, kind: packet.kind, community: packet.community,
        sender: "withheld", body: "withheld", source: "withheld", target: "withheld",
      },
    }, at, "community reply erased");
  }
  const replies = new Set(related.map(row => row.packet.id));
  for (const result of tables.results.list()) {
    if (replies.has(result.actionId)) tables.results.put(result.id, { ...result, evidence: "withheld" }, at, "erased attribution evidence");
  }
}

export function conversations(workspace: Workspace, productId: string, transport: CommunityTransport) {
  const { store } = workspace;
  const tables = workspace.tables(productId);
  const origin = transport === "live" ? undefined : rehearsal(transport);
  requireThat((origin || transport === "live") && !!origin === workspace.simulated, "Select the workspace's community transport");
  const endpoint = origin ?? "live";
  const service = origin ? { origin } : "live";
  const { comments, pages, links, redactions, claims } = communityTables(workspace, productId);
  const reads = store.collection(productId, "community-usage", S.Struct({ pages: amount }));

  function publication(postId: string, checkHealth: boolean) {
    const parent = tables.actions.get(postId);
    const { packet, receipt } = parent;
    const { channel, accountId } = packet;
    requireThat(!parent.erased && packet.productId === productId && packet.kind === "post" && packet.provider &&
      parent.state.phase === "Confirmed" && receipt && (channel === "youtube" || channel === "instagram") &&
      packet.privacy !== "private" && !packet.madeForKids, "Select a confirmed eligible provider publication");
    const account = tables.accounts.get(accountId);
    const owner = tables.senders.find(fingerprint(channel + ":provider:" + account.providerId));
    requireThat(account.providerId && account.productId === productId && account.channel === channel && account.sender === packet.sender &&
      owner?.productId === productId && owner.accountId === account.id, "Publication does not match the registered provider account");
    if (checkHealth) {
      requireThat(active(tables, productId) && !account.suspended && !account.takeover && account.risk <= maxPlatformReportRisk &&
        account.warmupDay > 0, "Community operations paused or awaiting account review");
      requireThat(!tables.actions.list().some(row => row.state.phase === "Confirmed" &&
        row.packet.kind === "archive" && row.packet.target === postId), "Publication is archived");
    }
    const post: CommunityPost = { channel, accountId: account.providerId, receipt, state: "confirmed" };
    return { post, parent, account };
  }

  function begin(postId: string) {
    const { post } = publication(postId, true);
    const at = workspace.now();
    const current = pages.find(postId);
    requireThat(current?.state !== "pending" || at >= current.at + 120000, "Community observation already in progress");
    const today = String(Math.floor(at / day));
    const used = reads.find(today)?.pages ?? 0;
    const { limits } = tables.products.get(productId);
    requireThat(used < (limits.communityReads ?? limits.turns), "Daily community read allowance reached");
    reads.put(today, { pages: used + 1 }, at, "community read reserved");
    const token = randomUUID();
    pages.put(postId, { token, transport: endpoint, at, state: "pending", keys: [], hasMore: true }, at, "community preflight");
    return { post, token };
  }

  function failed(postId: string, token: string, takeover: boolean) {
    const at = workspace.now();
    const current = pages.get(postId);
    if (current.token === token && current.state === "pending") {
      pages.put(postId, { ...current, state: "failed", at }, at, "community read failed");
    }
    if (takeover) {
      const { account } = publication(postId, false);
      tables.accounts.put(account.id, { ...account, takeover: true }, at, "community permissions require review");
    }
  }

  function observe(postId: string, token: string, page: CommunityPage) {
    const at = workspace.now();
    const current = pages.get(postId);
    requireThat(current.token === token && current.state === "pending", "Expired community observation");
    const { post } = publication(postId, false);
    let changed = 0, conflict = false, stopped = false;
    const keys: string[] = [];
    for (const row of page.comments) {
      requireThat(fingerprint(row.post) === fingerprint(post), "Comment belongs to another publication");
      if (row.suppressed || suppress(row.kind)) {
        if (!isSuppressed(tables, route(row))) block(tables, route(row), at, "public refusal");
        stopped = true;
      }
      if (redactions.find(row.key)) continue;
      if (redactions.find(author(row))) {
        redactions.put(row.key, { at }, at, "community comment erased");
        continue;
      }
      keys.push(row.key);
      const prior = comments.find(row.key);
      const ambiguous = !!prior && (prior.conflict || prior.postId !== postId || prior.comment.authorId !== row.authorId ||
        prior.comment.threadId !== row.threadId);
      conflict ||= ambiguous;
      if (!prior || fingerprint(prior.comment) !== fingerprint(row) || prior.conflict !== ambiguous) {
        const priorAuthors = new Set(prior?.priorAuthors);
        if (prior && prior.comment.authorId !== row.authorId) priorAuthors.add(author(prior.comment));
        comments.put(row.key, { postId, comment: row, observedAt: at, conflict: ambiguous,
          ...(priorAuthors.size ? { priorAuthors: [...priorAuthors] } : {}),
          revisions: (prior?.revisions ?? 0) + (prior?.comment.digest === row.digest ? 0 : 1) }, at, "community observation");
        changed++;
      }
    }
    if (stopped) workspace.purge(at);
    const state = conflict ? "conflict" : page.hasMore ? "partial" : "complete";
    pages.put(postId, { ...current, at, state, keys, hasMore: page.hasMore }, at, "community page ingested");
    return changed;
  }

  function status(row: ReturnType<typeof comments.get>, page: typeof snapshot.Type | undefined) {
    const { comment } = row;
    const claim = claims.find(comment.key);
    const blocked = comment.suppressed || isSuppressed(tables, route(comment));
    const current = !!page && page.transport === endpoint && page.keys.includes(comment.key) && !row.conflict;
    const eligible = communityEligible(comment.post.state === "confirmed", page?.state === "complete", current,
      comment.canReply, blocked, !!claim);
    return { eligible, current, blocked, actionId: claim?.actionId };
  }

  function list(postId: string) {
    const { post, account } = publication(postId, false);
    const page = pages.find(postId);
    const order = new Map(page?.keys.map((key, index) => [key, index]));
    const replies = new Map(tables.actions.list().flatMap(row => row.packet.parent === postId && row.packet.community &&
      (row.state.phase !== "Cancelled" || row.state.attempts > 0) ? [[row.packet.community.key, row] as const] : []));
    const entries = comments.list().filter(row => row.postId === postId).map(row => {
      const reply = replies.get(row.comment.key);
      const state = status(row, page);
      return { ...row.comment, ...state, eligible: state.eligible && !reply, actionId: state.actionId ?? reply?.packet.id,
        phase: reply?.state.phase, revisions: row.revisions, conflict: row.conflict, observedAt: row.observedAt };
    }).sort((a, b) => (order.get(a.key) ?? order.size) - (order.get(b.key) ?? order.size) || b.observedAt - a.observedAt);
    return { post, postId, accountId: account.id, transport: page?.transport ?? endpoint, state: page?.state ?? "unread",
      hasMore: page?.hasMore ?? false, observedAt: page?.at, comments: entries };
  }

  function checked(postId: string, key: string, digest: string, actionId?: string) {
    const linked = publication(postId, true);
    const row = comments.get(key);
    const { comment } = row;
    requireThat(row.postId === postId && comment.digest === digest && fingerprint(comment.post) === fingerprint(linked.post),
      "Select the exact comment revision from this publication");
    requireThat(status(row, pages.find(postId)).eligible, "Comment unavailable, incomplete, suppressed or already answered");
    requireThat(!tables.actions.list().some(item => item.packet.id !== actionId && item.packet.community?.key === key &&
      item.state.phase !== "Cancelled"), "Review the existing reply first");
    return { ...linked, comment };
  }

  function approved(input: typeof approval.Type) {
    const action = tables.actions.get(input.id);
    const { packet } = action;
    const { community, parent } = packet;
    requireThat(parent && community && action.reviewedBy && action.state.phase === "Approved" &&
      action.fingerprint === input.fingerprint && input.fingerprint === fingerprint(packet) && community.transport === endpoint,
    "Missing exact approval for this public reply and transport");
    const linked = checked(parent, community.key, community.digest, input.id);
    const reply = { comment: linked.comment, text: packet.body };
    requireThat(packet.kind === "comment" && packet.target === linked.comment.commentId && packet.accountId === linked.account.id &&
      packet.accountHash === identity(linked.account) && communityReplyFingerprint(reply, service) === community.fingerprint,
    "Public reply or account changed");
    const at = workspace.now();
    const used = tables.actions.list().filter(row => counted(row) &&
      (reserved(row) || Math.floor((row.reservedAt ?? 0) / day) === Math.floor(at / day)));
    const sent = used.filter(row => row.packet.contactId || row.packet.community).length;
    const onAccount = used.filter(row => row.packet.accountId === linked.account.id);
    const touches = claims.list().filter(row => row.author === author(linked.comment) && at - row.at < day).length;
    requireThat(!onAccount.some(reserved) && canSendOutreach(false, false, !active(tables, productId), sent,
      tables.products.get(productId).limits.sends) && touchAllowed(false, false, false, false, false, 0, 0, 0, 0,
      touches, onAccount.length, linked.account.dailyCap, linked.account.risk, false, linked.account.suspended),
    "Community activity or quota holds this reply");
    return { parent, community, reply, reviewedBy: action.reviewedBy };
  }

  return {
    async seed(value: unknown) {
      requireThat(service !== "live", "Community fixtures are local only");
      const { postId } = parse(postInput, value);
      const { post } = publication(postId, true);
      return seedCommunityPost(post, service);
    },
    async pull(value: unknown) {
      const { postId } = parse(postInput, value);
      const { post, token } = store.transaction(() => begin(postId));
      try {
        const page = await pullCommunity({ post }, service);
        return store.transaction(() => {
          const changed = observe(postId, token, page);
          return { ...list(postId), changed };
        });
      } catch (error) {
        store.transaction(() => failed(postId, token, error instanceof SocialFailure && error.state === "takeover"));
        throw error;
      }
    },
    inbox(value: unknown) {
      const { postId } = parse(postInput, value);
      return store.transaction(() => list(postId));
    },
    link(value: unknown) {
      const input = parse(matchInput, value);
      return store.transaction(() => {
        const at = workspace.now();
        const { post } = publication(input.postId, false);
        const row = comments.get(input.key);
        requireThat(!row.conflict && row.postId === input.postId && fingerprint(row.comment.post) === fingerprint(post),
          "Cannot link a conflicting identity or an unrelated comment");
        const contact = tables.contacts.get(input.contactId);
        const key = author(row.comment);
        const profileHash = fingerprint(contact.profiles);
        const prior = links.find(key);
        requireThat(!prior || (prior.contactId === input.contactId && prior.identity === profileHash), "Conflicting author link");
        const result = links.put(key, { contactId: contact.id, identity: profileHash, at, reviewer: input.reviewer,
          evidenceDigest: fingerprint(input.evidence) }, at, "operator verified author link");
        linkAliases(tables, { ...contact.profiles, ...route(row.comment) }, at);
        const suppressed = isSuppressed(tables, route(row.comment));
        if (suppressed) workspace.purge(at);
        return { ...result, suppressed };
      });
    },
    draft(value: unknown) {
      const input = parse(message, value);
      return store.transaction(() => {
        const { comment, parent, account } = checked(input.postId, input.key, input.digest);
        requireThat(!privateRequest.test(input.text.normalize("NFKC")), "Public answers cannot solicit private contact");
        const binding = { key: input.key, digest: input.digest, transport: endpoint,
          fingerprint: communityReplyFingerprint({ comment, text: input.text }, service) };
        const action = propose(tables, productId, {
          id: input.id, kind: "comment", accountId: account.id, channel: account.channel, parent: input.postId,
          campaign: parent.packet.campaign, source: comment.post.receipt, target: comment.commentId, body: input.text,
        }, workspace.now(), workspace.simulated, binding);
        return { action, comment, transport: endpoint };
      });
    },
    async release(value: unknown) {
      const input = parse(approval, value);
      const { parent, reply, token } = store.transaction(() => {
        const authorized = approved(input);
        return { ...authorized, ...begin(authorized.parent) };
      });
      const flight = randomUUID();
      const guard = new SocialFlight(workspace,productId,input,flight);
      const response = guard.outcome(await replyCommunity(reply, claim => store.transaction(() => {
        const { community, reviewedBy } = approved(input);
        const { key, digest, authorId, commentId, post } = reply.comment;
        requireThat(fingerprint(claim) === fingerprint({ ...post, key, digest, authorId, commentId, fingerprint: community.fingerprint }),
          "Unexpected provider claim");
        const at = workspace.now();
        const row = reserve(tables, productId, input.id, at, input.fingerprint, {
          token: flight, community: community.fingerprint, reading: input.reading,
        });
        claims.put(key, { productId, postId: parent, actionId: row.packet.id, author: author(reply.comment), digest,
          fingerprint: community.fingerprint, at }, at, "public reply reserved");
        return { state: "reserved", fingerprint: community.fingerprint, suppressed: false, reviewedBy };
      }), service, page => store.transaction(() => observe(parent, token, page)), guard));
      return store.transaction(() => {
        const row = tables.actions.get(input.id);
        if (row.flight?.tokenHash !== fingerprint(flight)) {
          failed(parent, token, response.state === "takeover");
          return { action: row, outcome: response };
        }
        const repeated = response.receipt && tables.actions.list().some(other => other.packet.channel === row.packet.channel &&
          (other.receipt === response.receipt || other.receiptHash === fingerprint(response.receipt)));
        const outcome: SocialOutcome = response.state === "confirmed" && (!response.receipt || repeated) ?
          { state: "uncertain", text: "Missing a distinct public reply receipt. Reconcile with the provider." } : response;
        const result = outcome.state === "rejected" ? "cancelled" : outcome.state;
        const action = settle(tables, { id: input.id, outcome: result, evidence: outcome.receipt ?? outcome.text }, workspace.now(), flight);
        return { action, outcome };
      });
    },
  };
}
