// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { registerAsset } from "../src/assets.ts";
import { deliver, syncSocial } from "../src/delivery.ts";
import { Workspace } from "../src/engine.ts";
import { startPinsEmulator, type PinsFault } from "../src/pins-emulator.ts";
import { pinPublication, pinsExample, publishPin, readPin } from "../src/pins.ts";
import { rehearsalIdentity } from "../src/social-network.ts";

const { accountId, boardId, channel, altText, text, title, link, assetHash } = pinsExample;
const lookup = (receipt?:string) => ({ channel, accountId, receipt });
const review = () => ({ boardId, title, altText, text, link, assetHash, submittedAt:Date.now() });
const observation = (comments:number | null) => ({ views:null, likes:null, comments, shares:null });
const digest = (data:Buffer) => createHash("sha256").update(data).digest("hex");

async function local(fault:PinsFault = "success", seed?:unknown) {
  const service = await startPinsEmulator(0, 100000, seed, fault);
  onTestFinished(service.close);
  return service;
}

const jpeg = Buffer.from("ffd8ffdb004300" + "01".repeat(64) + "ffc0000b080001000101011100ffc40026" +
  "0001" + "00".repeat(16) + "1001" + "00".repeat(16) + "ffda0008010100003f003fffd9", "hex");

it("binds the original PNG, exact public board and account through approval, delayed receipt and one read-only recovery", async () => {
  const workspace = new Workspace(":memory:");
  const folder = mkdtempSync(join(tmpdir(), "pins-"));
  onTestFinished(() => { workspace.close(); rmSync(folder, {recursive:true, force:true}); });
  const product = "notes";
  const file = join(folder, "studio.png");
  const run = (command:string, value:unknown) => workspace.run(product, command, value);
  workspace.create({ brief:{id:product, name:"Field Notes", description:"Audio walks", audience:"Venues", url:link,
    markets:["Queens"], goals:["Pilot"], channels:[channel]} });
  run("account", {id:"studio", channel, sender:"field_notes_rehearsal", providerId:accountId, risk:0,
    dailyCap:3, warmupDay:2, suspended:false, linkFree:false});
  const bytes = Buffer.from(pinsExample.imageBase64, "base64");
  writeFileSync(file, bytes);
  registerAsset(workspace, product, { id:"palette", path:file, description:altText });
  run("asset-review", { id:"palette", stage:"VideoQa", safetyLintPass:true, qaApproved:true, evidence:"Checked the original image" });
  const post = {id:"swatch", kind:"post", channel, accountId:"studio", provider:true, original:true, target:boardId, asset:"palette",
    source:link, campaign:"pilot", subject:title, body:text, altText, link, review:"Checked accessibility", rights:"Studio original"};
  for (const patch of [{original:false}, {target:"public"}, {altText:""}, {link:"https://elsewhere.example/"}]) {
    expect(() => run("draft", {...post, ...patch})).toThrow();
  }
  run("draft", post);
  const tables = workspace.tables(product);
  const selection = { id:post.id, fingerprint:tables.actions.get(post.id).fingerprint };
  run("approve", {...selection, reviewer:"Demo operator"});
  const service = await local("delayed");
  const send = () => deliver(workspace, product, {...selection, intent:"rehearse", path:file}, {social:service});
  writeFileSync(file, jpeg);
  await expect(send()).rejects.toThrow();
  expect(tables.actions.get(post.id).state.attempts).toBe(0);
  writeFileSync(file, bytes);
  const {action} = await send();
  expect(action).toMatchObject({ pendingReceipt:"100001", state:{phase:"Uncertain", attempts:1} });
  const check = {id:post.id};
  await expect(syncSocial(workspace, product, check, await local())).rejects.toThrow();
  expect(await syncSocial(workspace, product, check, service)).toEqual(observation(3));
  expect(tables.actions.get(post.id)).toMatchObject({receipt:"100001", state:{phase:"Confirmed", attempts:1}});
  expect(tables.video.get(post.id)).toMatchObject({views:null, comments:3});
  await expect(send()).rejects.toThrow();
  expect(service.history()).toMatchObject([{id:"100001", reads:2, measurements:1}]);
});

it("recovers an opaque JPEG receipt after restart without keeping credentials, URLs, media or copy", async () => {
  const service = await local("delayed");
  const submission = {...pinsExample, imageBase64:jpeg.toString("base64"), assetHash:digest(jpeg),
    title:"A gray test swatch", altText:"A single mid-gray pixel on the rehearsal board."};
  const expected = {...review(), title:submission.title, altText:submission.altText, assetHash:submission.assetHash};
  const result = await publishPin(submission, service);
  expect(result).toMatchObject({state:"uncertain", receipt:"100001"});
  const snapshot = service.snapshot();
  const saved = JSON.stringify(snapshot);
  for (const hidden of [submission.title, submission.altText, text, link, submission.imageBase64, submission.assetHash, "rehearsal-pinterest"]) {
    expect(saved).not.toContain(hidden);
  }
  const restored = await local("success", snapshot);
  expect((await rehearsalIdentity(service))[1]).not.toEqual((await rehearsalIdentity(restored))[1]);
  const key = lookup(result.receipt);
  expect(await pinPublication(key, restored, expected)).toEqual({receipt:"100001", result:observation(3)});
  for (const patch of [{assetHash}, {title}, {altText}, {text:"Different copy"}, {link:"https://example.example/"},
    {submittedAt:expected.submittedAt - 2 * 86400000}]) {
    await expect(pinPublication(key, restored, {...expected, ...patch})).rejects.toThrow();
  }
  expect(restored.snapshot().sequence).toBe(snapshot.sequence);
  for (const seed of [{...snapshot, token:"private"}, {...snapshot, posts:[...snapshot.posts, ...snapshot.posts]},
    {...snapshot, sequence:1}, {...snapshot, posts:[{...snapshot.posts[0], reads:0, measurements:1}]}]) {
    await expect(startPinsEmulator(0, 100000, seed)).rejects.toThrow("Invalid Pin rehearsal");
  }
});

it("limits readback to the submitted fictional Pin fields and forgets them when the local service closes", async () => {
  const service = await local();
  const first = { ...pinsExample, title: "Rehearsal blue swatch", altText: "Blue studio swatch",
    text: "Rehearsal museum tour 9.", link: "https://museum.example/" };
  const second = { ...pinsExample, title: "Rehearsal amber palette", altText: "Amber sample square",
    text: "Rehearsal gallery class 23.", link: "https://gallery.example/" };
  const other = { ...second, title: "Custom fictional copy outside the test vocabulary" };
  for (const packet of [first, second, other]) expect((await publishPin(packet, service)).state).toBe("confirmed");
  const get = async (origin: string, id: string) => {
    const result = await fetch(origin + "/v5/pins/" + id, {
      headers: { authorization: "Bearer rehearsal-pinterest" }, redirect: "error",
    });
    expect(result.status).toBe(200);
    const data: unknown = await result.json();
    expect(data).not.toHaveProperty("media_source");
    return data;
  };
  for (const [id, packet] of [["100001", first], ["100002", second]] as const) {
    expect(await get(service.origin, id)).toMatchObject({
      id, board_id: boardId, title: packet.title, description: packet.text, link: packet.link, alt_text: packet.altText,
    });
  }
  const hidden = await get(service.origin, "100003");
  const snapshot = service.snapshot();
  const saved = JSON.stringify(snapshot);
  for (const packet of [first, second, other]) {
    for (const field of [packet.title, packet.altText, packet.text, packet.link, packet.imageBase64]) {
      expect(saved).not.toContain(field);
    }
  }
  const restored = await local("success", snapshot);
  const after = await get(restored.origin, "100001");
  for (const field of ["title", "description", "link", "alt_text"]) {
    expect(hidden).not.toHaveProperty(field);
    expect(after).not.toHaveProperty(field);
  }
});

it("only maps an observed lifetime comment count and never aliases impressions, saves, clicks or reactions", async () => {
  for (const [fault, count] of [["success",3], ["missing-metrics",null], ["unrelated-metrics",null], ["zero-comments",0]] as const) {
    const service = await local(fault);
    const expected = review();
    const result = await publishPin(pinsExample, service);
    expect(result).toMatchObject({state:"confirmed", receipt:"100001"});
    expect(await pinPublication(lookup(result.receipt), service, expected)).toEqual({receipt:"100001", result:observation(count)});
    expect(service.history()).toMatchObject([{reads:2, measurements:1}]);
  }
});

it("fails closed on wrong ownership, ad boards, refusal, lost acknowledgement and mismatched readback", async () => {
  for (const fault of ["wrong-account", "wrong-board", "wrong-owner", "unauthorized", "secret", "ad-only", "rate-limit", "rejected"] as const) {
    const service = await local(fault);
    expect(["rejected","takeover"]).toContain((await publishPin(pinsExample, service)).state);
    expect(service.history()).toEqual([]);
  }
  for (const fault of ["lost", "ambiguous", "switched", "wrong-id", "wrong-author", "wrong-text", "wrong-image", "stale"] as const) {
    const service = await local(fault);
    const result = await publishPin(pinsExample, service);
    expect(result.state).toBe("uncertain");
    if (fault === "lost" || fault === "ambiguous") expect(result.receipt).toBeUndefined();
    else await expect(pinPublication(lookup(result.receipt), service, review())).rejects.toThrow();
    expect(service.history()).toHaveLength(1);
  }
});

it("keeps rehearsal local and rejects changed bytes, unapproved copy, bad identifiers and unrelated inputs", async () => {
  const service = await local();
  expect(readPin(pinsExample, "local")).toEqual(pinsExample);
  expect(() => readPin(pinsExample)).toThrow("rehearsal");
  for (const patch of [{boardId:"001"}, {accountId:"../account"}, {original:false}, {altText:" "}, {title:"x".repeat(101)},
    {altText:"y".repeat(501)}, {text:"z".repeat(801)}, {text:"hello\u0000world"}, {text:"https://other.example/"},
    {imageBase64:pinsExample.imageBase64 + "\n"}, {assetHash:"0".repeat(64)}, {imageBase64:"data:image/png;base64,AAAA"},
    {link:"https://127.0.0.1/"}, {link:"https://user@notes.example/"}, {link:"https://notes.example/?key=test"},
    {link:"https://notes.example/#login"}, {link:"file:///private/notes"}, {token:"private"}, {sponsor_id:"123"}]) {
    expect((await publishPin({...pinsExample, ...patch}, service)).state).toBe("rejected");
  }
  for (const origin of ["https://example.invalid", "http://localhost:10101", "http://127.1:10101", service.origin + "/v5"]) {
    expect((await publishPin(pinsExample, {origin})).state).toBe("rejected");
  }
  for (const receipt of [boardId, accountId, "00001", "../user_account", "100001?field=private", "100001/analytics"]) {
    await expect(pinPublication(lookup(receipt), service, review())).rejects.toThrow();
  }
  const blocked = await fetch(service.origin + "/health", {headers:{origin:"https://other.example"}, redirect:"error"});
  expect(blocked.status).toBe(400);
  await blocked.body?.cancel();
  const anonymous = await fetch(service.origin + "/v5/user_account", {redirect:"error"});
  expect(anonymous.status).toBe(401);
  await anonymous.body?.cancel();
  expect(service.history()).toEqual([]);
});
