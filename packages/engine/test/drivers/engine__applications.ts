// spec/engine/applications.md, "Story: Submit only when everything allows it"
import type { Driver, Options } from "../../gen/engine__applications.conformance.ts";
import type { Event } from "../../gen/engine__applications.ts";
import { applications, openingEvent } from "../../src/applications.vibe";
import { active } from "../../src/authority.vibe";
import { Workspace } from "../../src/engine.vibe";
import type { FormPage, FormSite, Planner } from "../../src/form-site.vibe";
import { defaultSwitches, machineState, OpeningRefusal, openingStore, ownerDay } from "../../src/opening-store.vibe";

const product = "product";
const workspace = new Workspace(":memory:");
workspace.create({ brief: {
  id: product, name: "Trial", url: "https://demo.example", description: "Fictional job search",
  markets: ["North"], audience: "Hiring teams", goals: ["Apply"], channels: ["newsletter"],
} });
const store = openingStore(workspace.store, product);
const employer = "Example Co";
const role = "Technical Writer";
const fields = [
  { key: "name", label: "Name", kind: "text" as const, required: true, options: [] },
  { key: "resume", label: "Resume", kind: "file" as const, required: false, options: [], upload: "resume" as const },
];
let page: FormPage = { url: "", fields, hasSubmit: true };
let known = false;
const site: FormSite = {
  read: (url) => Promise.resolve({ ...page, url }),
  fill: (url, values) => Promise.resolve({
    readBack: true, shown: values, hold: () => Promise.resolve(), close: () => Promise.resolve(),
    click: () => Promise.resolve({ confirmed: true, captcha: false, code: false, invalid: false }),
  }),
  close: () => Promise.resolve(),
};
const planner: Planner = () => ({ values: { name: "Sam Example" }, missing: known ? [] : ["How many years of experience do you have?"] });
const url = (key: string) => "https://jobs.example/apply/" + key;
const send = (value: unknown) => applications(workspace, product, value, { site, planner, terminal: true });
const operational = () => active(workspace.tables(product), product);
const reviewer = { reviewer: "owner" };

async function discover(key: string, onlyOwner: boolean, maybeDuplicate: boolean, knownFacts: boolean, noForm: boolean) {
  if (maybeDuplicate) for (const other of ["Editor", "Designer"]) {
    await send({ op: "report", employer, role: other, url: "https://jobs.example/earlier/" + other });
  }
  page = !onlyOwner ? { url: "", fields, hasSubmit: true }
    : noForm ? { url: "", fields: [], hasSubmit: false } : { url: "", fields, hasSubmit: true, ownerOnly: "LinkedIn Easy Apply" };
  known = knownFacts;
  const added = await send({ op: "add", id: key, kind: "job", url: url(key), employer, role, source: "board",
    titleBps: 9000, descriptionBps: 8000, resumeBps: 7000 });
  return added.op === "add" && added.added;
}

async function accepted(key: string, event: Event): Promise<boolean> {
  switch (event.type) {
    case "discover": return discover(key, event.onlyOwner, event.maybeDuplicate, event.known, event.noForm);
    case "answer": await send({ op: "answered", id: key }); return true;
    case "requeue": await send({ op: "requeue", id: key }); return true;
    case "signedIn": await send({ op: "signed-in", id: key }); return true;
    case "finishByHand": await send({ op: "finish", id: key }); return true;
    case "ownerSaysItWentThrough": await send({ op: "settle", id: key, went: true }); return true;
    case "ownerSaysItDidNot": await send({ op: "settle", id: key, went: false }); return true;
    case "turnLiveOn": await send({ op: "switch", live: "SUBMIT LIVE" }); return true;
    case "turnLiveOff": await send({ op: "switch", live: false }); return true;
    case "pauseQueue": await send({ op: "switch", pause: true }); return true;
    case "resumeQueue": await send({ op: "switch", pause: false }); return true;
    case "setLimit": await send({ op: "switch", limit: event.limit }); return true;
    case "reportExternal": {
      const result = await send({ op: "report", id: key });
      return result.op === "report" && result.recorded;
    }
    case "employerConfirms": {
      const result = await send({ op: "confirm", id: key, kind: "confirmation" });
      return result.op === "confirm" && result.moved;
    }
    case "importHistory": {
      const result = await send({ op: "history", csv: "employer,role,url,applied date\nArchive Ltd,Archivist,https://archive.example/jobs/1,2026-01-02" });
      return result.op === "history" && result.historySet;
    }
    case "declareNoHistory": await send({ op: "history", none: "I HAVE NO EARLIER APPLICATIONS" }); return true;
    case "reopenPosting": await send({ op: "reopen", id: key }); return true;
    case "newDay": {
      const before = store.switches().countedToday;
      workspace.run(product, "advance", { milliseconds: 86400000 });
      await send({ op: "status" });
      return before > 0 && store.switches().countedToday === 0;
    }
    case "workspaceStops": {
      const before = operational();
      workspace.run(product, "lockdown", { reason: "Freeze the workspace", ...reviewer });
      return before && !operational();
    }
    case "workspaceResumes": {
      const before = operational();
      workspace.run(product, "unlock", { reason: "Thaw the workspace", ...reviewer });
      return !before && operational();
    }
    case "claim": case "reserveForOwner": case "listMissingFact": case "recordsCoverTheForm": case "formAsksMore": case "rest":
    case "holdDuplicate": case "clickSubmit": case "siteConfirms": case "siteChallenges": case "siteStaysSilent": case "processStops":
    case "findEmployerForm": case "closePosting": case "holdForSignIn": case "suspectDuplicate":
      openingEvent(workspace, product, key, event);
      return true;
  }
}

export const options: Options = {
  keys: ["one"],
  steps: 40,
  stateKey: (s) => [s.stage, s.live, s.paused, s.history, s.claimed, s.countedToday > 0, s.countedToday < s.limit, s.ownerOnly,
    s.formless, s.backed, s.possibleDuplicate, s.cleared, s.humanCheck, s.signIn, s.clickedToday, s.operational].join("|"),
};
export const driver: Driver = {
  reset() {
    if (!operational()) workspace.run(product, "unlock", { reason: "Start again", ...reviewer });
    workspace.store.transaction(() => {
      const at = workspace.now();
      for (const row of store.rows.list()) store.rows.erase(row.id, at);
      store.setSwitches({ ...defaultSwitches, day: ownerDay(at, "UTC") }, at, "reset");
    });
  },
  async dispatch(key, event) {
    try {
      return await accepted(key, event) ? "accepted" : "refused";
    } catch (error) {
      if (error instanceof OpeningRefusal) return "refused";
      throw error;
    }
  },
  observe(key) { return machineState(store.rows.find(key), store.switches(), operational()); },
};
