// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { Schema as S } from "effect";
import { deviceRelease, flightReady } from "../gen/engine.ts";
import { maxPlatformReportRisk } from "../gen/engine__marketingPolicy.ts";
import { checkAsset } from "./assets.ts";
import { active, holder, identity, type reading } from "./authority.ts";
import { canonical, day } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import type { Action, Tables } from "./records.ts";
import { currentBrief } from "./revisions.ts";
import type { SocialOutcome } from "./social-types.ts";

type Selection = {id:string; fingerprint:string; reading?:typeof reading.Type};
const stopped = "Social write stopped. Review the reservation, workspace, account and creative before any further action.";
export class SocialWriteStopped extends Error {}

function check(tables:Tables, productId:string, row:Action, selection:Selection, claim:boolean, at:number) {
  const {packet} = row;
  const product = tables.products.get(productId);
  const account = tables.accounts.get(packet.accountId);
  const current = !!row.reviewedBy && !row.erased && packet.id === selection.id && packet.productId === productId &&
    row.fingerprint === selection.fingerprint && row.fingerprint === fingerprint(packet) &&
    product.brief.id === productId && product.brief.channels.includes(packet.channel) && currentBrief(product,packet.briefHash);
  const owned = !!account.providerId && account.id === packet.accountId && account.productId === productId &&
    account.channel === packet.channel && account.sender === packet.sender && identity(account) === packet.accountHash &&
    [canonical(account.channel,account.sender),account.channel+":provider:"+account.providerId].every(route => {
      const owner = tables.senders.find(fingerprint(route));
      return owner?.accountId === account.id && owner.productId === productId;
    });
  const healthy = !account.suspended && !account.takeover && account.risk <= maxPlatformReportRisk &&
    account.warmupDay > 0 && account.dailyCap > 0;
  requireThat(flightReady(claim,current,owned,healthy,active(tables,productId)),stopped);
  checkAsset(tables,packet);
  const lease = holder(tables,account.id,at);
  const data = selection.reading;
  if (account.device || lease || data) {
    requireThat(lease && data && deviceRelease(lease.worker,data.worker,lease.expires,at,
      lease.tokenHash === fingerprint(data.token),data.observed,data.online,data.battery,data.temperature,
      lease.day === Math.floor(at/day) ? Math.max(0,lease.used-1) : 0,account.warmupDay,account.takeover,false,false),stopped);
  }
}

function initiate<T>(workspace:Workspace, verify:()=>void, send:()=>Promise<T>) {
  return new Promise<T>(resolve => {
    workspace.store.transaction(() => {
      verify();
      resolve(send());
    });
  });
}

type Stage = NonNullable<Action["providerStage"]>;
type Rehearsal = {originHash?:string; snapshot?:()=>unknown};

export class SocialFlight {
  readonly #workspace:Workspace;
  readonly #verify:()=>void;
  #started = false;
  #blocked = false;
  #challenged = false;
  readonly #challenge:()=>void;
  readonly #save:(receipt:string,stage:Stage)=>void;

  constructor(workspace:Workspace, productId:string, selection:Selection, token:string, rehearsal:Rehearsal = {}) {
    this.#workspace = workspace;
    const tables = workspace.tables(productId);
    const tokenHash = fingerprint(token);
    let anchor:number|undefined;
    const reserved = workspace.store.db.prepare("SELECT MAX(seq) AS seq FROM events WHERE scope=? AND collection='action' AND key=?");
    const changed = workspace.store.db.prepare(
      "SELECT 1 FROM events WHERE seq > ? AND " +
      "((scope='workspace' AND ((collection='control' AND key='lockdown') OR (collection='product' AND key=?))) " +
      "OR (scope=? AND collection='account' AND key=?)) LIMIT 1");
    this.#verify = () => {
      const at = workspace.now();
      const row = tables.actions.get(selection.id);
      anchor ??= parse(S.Int,reserved.get(productId,selection.id)?.seq);
      const clock = tables.mode.get("clock");
      const claim = !!(row.packet.provider || row.packet.community) && row.state.phase === "Reserved" && row.state.attempts === 1 &&
        row.flight?.tokenHash === tokenHash && row.flight.until > at && clock.simulated === workspace.simulated &&
        clock.principal === workspace.store.principal &&
        !changed.get(anchor,productId,productId,row.packet.accountId);
      check(tables,productId,row,selection,claim,at);
    };
    this.#challenge = () => {
      const row = tables.actions.get(selection.id);
      requireThat(row.packet.productId === productId && row.fingerprint === selection.fingerprint,"Provider claim changed");
      workspace.run(productId,"challenge",{id:row.packet.accountId,evidence:"Social provider rejected authorization during release"});
    };
    this.#save = (receipt,stage) => workspace.store.transaction(() => {
      const row = tables.actions.get(selection.id);
      requireThat(row.packet.provider && row.state.phase === "Reserved" && row.flight?.tokenHash === tokenHash &&
        row.fingerprint === selection.fingerprint && row.fingerprint === fingerprint(row.packet) && row.packet.productId === productId,
        "The original social reservation is no longer held");
      if (stage === "publishing") this.#beforeWrite();
      const at = workspace.now();
      if (workspace.simulated) {
        const {originHash,snapshot} = rehearsal;
        requireThat(originHash || snapshot,"Missing the original rehearsal service");
        tables.simulation.put(selection.id,{at,...(originHash ? {originHash} : {}),
          ...(snapshot ? {state:parse(S.Json,snapshot())} : {})},at,"social recovery source");
      }
      tables.actions.put(selection.id,{...row,providerStage:stage,pendingReceipt:receipt},at,"provider "+stage);
    });
  }

  #beforeWrite() {
    try {
      requireThat(!this.#blocked && !this.#challenged,stopped);
      this.#verify();
    } catch {
      this.#blocked = true;
      throw new SocialWriteStopped(stopped);
    }
  }

  checkpoint(receipt:string,stage:Stage) { this.#save(receipt,stage); }

  challenge() {
    this.#challenged = true;
    this.#challenge();
  }

  static require(local:string|undefined, flight?:SocialFlight) {
    requireThat(flight ? flight.#workspace.simulated === !!local : !!local,"A live write requires a current social reservation");
  }

  static write<T>(local:string|undefined, flight:SocialFlight|undefined, send:()=>Promise<T>):Promise<T> {
    SocialFlight.require(local,flight);
    if (!flight) return send();
    return initiate(flight.#workspace,() => {
      flight.#beforeWrite();
      flight.#started = true;
    },send);
  }

  outcome(result:SocialOutcome):SocialOutcome {
    if (this.#challenged) return {state:"takeover",text:"Provider authorization was challenged. Resolve the account and inspect any pending receipt before continuing.",
      ...(result.receipt ? {receipt:result.receipt} : {})};
    if (!this.#blocked) return result;
    if (!this.#started) return {state:"rejected",text:stopped};
    return {state:"uncertain",text:stopped+" Inspect prior provider activity. Do not retry.",
      ...(result.receipt ? {receipt:result.receipt} : {})};
  }
}

export function creatorWrite<T>(
  workspace:Workspace, productId:string, prior:Action, snapshot:unknown, send:()=>Promise<T>, telemetry?:typeof reading.Type,
) {
  return initiate(workspace,() => {
    const tables = workspace.tables(productId);
    const id = prior.packet.id;
    const row = tables.actions.get(id);
    const claim = workspace.simulated && row.state.phase === "Uncertain" && !!row.pendingReceipt &&
      fingerprint(prior) === fingerprint(row) && fingerprint(snapshot) === fingerprint(tables.simulation.get(id));
    check(tables,productId,row,{id,fingerprint:prior.fingerprint,reading:telemetry},claim,workspace.now());
  },send);
}
