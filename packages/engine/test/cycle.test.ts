// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { cycle } from "../src/cycle.ts";
import { Workspace } from "../src/engine.ts";
import { jobWatch } from "../src/job-watch.ts";
import { socialExamples } from "../src/social.ts";

const productId = "field-notes";
const fixture:unknown = JSON.parse(readFileSync(new URL("../../../examples/launch/product.json",import.meta.url),"utf8"));
const reviewer = "studio-manager";
const read = {op:"report"};

function setup() {
  const dir = mkdtempSync(join(tmpdir(),"autogtm-cycle-"));
  const db = join(dir,"launch.sqlite");
  const w = new Workspace(db);
  onTestFinished(() => {w.close(); rmSync(dir,{recursive:true,force:true});});
  w.create(fixture);
  const tables = w.tables(productId);
  const run = (command:string,input:unknown) => w.run(productId,command,input);
  const invoke = (input:unknown) => cycle(w,productId,input);
  run("advance",{milliseconds:0});
  run("account",{id:"studio",channel:"x",sender:"studio",providerId:socialExamples.x.accountId,dailyCap:4,
    warmupDay:4,risk:0,suspended:false,linkFree:true});
  function select(id:string, approved = true) {
    run("draft",{id,channel:"x",kind:"post",provider:true,accountId:"studio",target:"public",campaign:"market",
      source:"https://field-notes.example/pilot",body:"Stop for a tea at the hidden market.",dueAt:w.now()+1000,
      rights:"Original",review:"Reviewed rehearsal"});
    const {fingerprint} = tables.actions.get(id);
    if (approved) run("approve",{id,fingerprint,reviewer});
    return {id,fingerprint,intent:"rehearse"};
  }
  async function preview(plan:unknown) {
    const receipt = await invoke({plan});
    if (receipt.op !== "preview") throw new Error("Missing cycle preview");
    return {plan,preview:receipt.preview,reviewer};
  }
  return {w,db,tables,run,invoke,select,preview};
}

test("an exact cycle releases a due post once, survives a second operator and refreshes metrics without another send", async () => {
  const {db,tables,run,invoke,select,preview} = setup();
  const item = select("week-one");
  const plan = {id:"morning",productId,publish:[item]};
  await expect(invoke({plan})).rejects.toThrow("due");
  run("advance",{milliseconds:2000});
  const request = await preview(plan);
  expect(tables.actions.get(item.id).state.attempts).toBe(0);
  const other = new Workspace(db);
  onTestFinished(() => other.close());
  const releases = await Promise.all([invoke(request),cycle(other,productId,request)]);
  expect(releases.filter(row => row.op === "receipt" && !row.replay)).toHaveLength(1);
  expect(await cycle(other,productId,request)).toMatchObject({op:"receipt",status:"complete",replay:true,
    progress:[{name:"publish",completed:1,held:0}]});
  expect(tables.actions.get(item.id).state).toMatchObject({phase:"Confirmed",attempts:1});
  run("advance",{milliseconds:3600000});
  const inputs = {id:"readback",productId,measure:{intent:"read-metrics",items:[{id:item.id,fingerprint:item.fingerprint}]}};
  expect(await invoke(await preview(inputs))).toMatchObject({status:"complete",progress:[{name:"measure",completed:1}]});
  expect(tables.samples.list().at(-1)).toMatchObject({actionId:item.id,views:83});
  const history = await cycle(other,productId,read);
  if (history.op !== "report") throw new Error("Expected cycle history");
  expect(history.items.map(row => row.id)).toEqual(["readback","morning"]);
  expect(JSON.stringify(history)).not.toMatch(/hidden market|studio-manager|field-notes\.example/);
  expect(tables.actions.get(item.id).state.attempts).toBe(1);
  await expect(invoke({...request,plan:{...plan,publish:undefined}})).rejects.toThrow();
});

test("rejects altered or unapproved actions, implicit external sharing, other products, arbitrary commands and stale authorization", async () => {
  const {w,tables,run,invoke,select,preview} = setup();
  const draft = select("draft",false);
  const item = select("approved");
  run("advance",{milliseconds:2000});
  const plan = {id:"hold",productId,publish:[item]};
  const before = w.store.verify();
  for (const publish of [[draft],[item,item],[{...item,intent:"publish"}],[{...item,fingerprint:"altered"}]]) {
    await expect(invoke({plan:{...plan,publish}})).rejects.toThrow();
  }
  for (const fields of [{productId:"another"},{pages:{urls:["https://field-notes.example"]}},
    {agents:{agent:"codex",turns:1,parallel:1}},{command:"approve"},{spend:100}]) {
    await expect(invoke({plan:{...plan,...fields}})).rejects.toThrow();
  }
  const request = await preview(plan);
  await expect(invoke({...request,preview:"wrong"})).rejects.toThrow();
  expect(w.store.verify()).toEqual(before);
  run("pause",{reason:"Stop for review"});
  await expect(invoke(request)).rejects.toThrow();
  expect(tables.actions.get(item.id).state.attempts).toBe(0);
});

test("stops a run at an unavailable public source and never tries the later publication", async () => {
  const {run,tables,invoke,select,preview} = setup();
  const item = select("later");
  run("advance",{milliseconds:2000});
  const plan = {id:"stopped",productId,pages:{intent:"public-read",urls:["http://127.0.0.1/"]},publish:[item]};
  expect(await invoke({plan})).toMatchObject({op:"preview",realPublicReads:true,steps:["pages","publish"]});
  const request = await preview(plan);
  expect(await invoke(request)).toMatchObject({status:"review",progress:[{name:"pages",completed:0,held:1}]});
  expect(await invoke(request)).toMatchObject({status:"review",replay:true});
  expect(tables.actions.get(item.id).state.attempts).toBe(0);
});

// spec/engine/index.md, "Story: Discover open roles on a public job board"
test("rechecks an existing board selection and refuses a stale watch preview", async () => {
  const w = new Workspace(":memory:");
  onTestFinished(() => w.close());
  w.create({brief:{id:"search",motion:"job",name:"Job search",description:"Work on audio products.",
    audience:"Hiring teams",url:"https://example.org/",markets:["Remote"],goals:["Review openings"],channels:["research"]}});
  const role = {id:"engineering",op:"scan"};
  await jobWatch(w,"search",{...role,boards:[{employer:"Demo Studio",provider:"greenhouse",board:"example"}],roles:["Engineer"]});
  const plan = {productId:"search",id:"weekday",jobs:{id:role.id,intent:"rehearse"}};
  const preview = await cycle(w,"search",{plan});
  if (preview.op !== "preview") throw new Error("Expected watch selection");
  await jobWatch(w,"search",role);
  await expect(cycle(w,"search",{plan,preview:preview.preview,reviewer})).rejects.toThrow();
  const next = await cycle(w,"search",{plan});
  if (next.op !== "preview") throw new Error("Expected fresh preview");
  expect(await cycle(w,"search",{plan,preview:next.preview,reviewer})).toMatchObject({
    status:"complete",progress:[{name:"jobs",completed:1,held:0}]});
  expect(await jobWatch(w,"search",{...role,op:"report"})).toMatchObject({revision:3});
});
