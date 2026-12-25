// spec/app/index.md, "Story: See what every project needs today"
import type { Api, NewAccount, NewProject } from "./api.ts";
import { firstCheck } from "../../gen/app.ts";
import { readRoute, type Route, toInbox } from "./route.ts";
import { threadWords } from "./inbox-items.ts";
import type { ProspectSocialInput, ProspectSocialItem } from "./types.ts";
import type {
  AccountRow, Comment, Connection, CopiedInbox, Desk, DomainRow, DraftDecision, Hold, PipelineChange, PipelineList, PipelineView, Preview, SyncStatus,
  ThreadChange, ThreadStatus,
} from "./view.ts";

export interface Setup { readonly accounts?: readonly AccountRow[]; readonly domains?: readonly DomainRow[]; readonly sync?: SyncStatus }
export interface Undo { readonly project: string; readonly id: string; readonly status: ThreadStatus; readonly stopped: boolean }
export interface ConsoleState {
  readonly route: Route;
  readonly list?: PipelineList;
  readonly views: Readonly<Partial<Record<string, PipelineView>>>;
  readonly desks: Readonly<Partial<Record<string, Desk>>>;
  readonly copied: Readonly<Partial<Record<string, CopiedInbox>>>;
  readonly social: Readonly<Partial<Record<string, readonly ProspectSocialItem[]>>>;
  readonly setups: Readonly<Partial<Record<string, Setup>>>;
  readonly connections?: readonly Connection[];
  readonly preview?: Preview & { readonly project: string; readonly contactIds: readonly string[] };
  readonly loading: boolean;
  readonly busy: string;
  readonly problem: string;
  readonly notice: string;
  readonly undo?: Undo;
  readonly checking: string;
  readonly updatedAt: number;
}

export interface Page { readonly hash: () => string; readonly now: () => number; readonly go: (hash: string) => void }

const samePlace = (a: Route, b: Route) => a.screen === b.screen && (a.screen === "today" || b.screen === "today" || a.project === b.project) &&
  (a.screen !== "project" || b.screen !== "project" || a.section === b.section);
const words = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Refresh, then try again.";
const afterSave = "Saved. Refresh to see the update.";

export function createStore(api: Api, page: Page) {
  let state: ConsoleState = {
    route: readRoute(page.hash()), views: {}, desks: {}, copied: {}, social: {}, setups: {}, loading: true, busy: "", problem: "", notice: "",
    checking: "", updatedAt: 0,
  };
  const listeners = new Set<() => void>();
  const set = (next: Partial<ConsoleState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const keep = (view: PipelineView) => { set({ views: { ...state.views, [view.productId]: view } }); };
  const setup = (id: string, next: Setup) => { set({ setups: { ...state.setups, [id]: { ...state.setups[id], ...next } } }); };
  const known = (id: string) => state.list?.projects.some(row => row.id === id);

  const loadDesk = async (id: string) => { const desk = await api.desk(id); set({ desks: { ...state.desks, [id]: desk } }); };
  const loadCopied = async (id: string) => { const copied = await api.inbox(id); set({ copied: { ...state.copied, [id]: copied } }); };
  const loadSocial = async (id: string) => { const items = await api.social(id); set({ social: { ...state.social, [id]: items } }); };
  async function loadRoute(route: Route) {
    if (route.screen === "project" && known(route.project)) {
      keep(await api.view(route.project));
      if (route.section === "posts" || route.section === "segments" || route.section === "warm-up") await loadDesk(route.project);
      if (route.section === "warm-up") await loadSocial(route.project);
    } else if (route.screen === "inbox") {
      const ids = route.project ? [route.project] : state.list?.projects.filter(row => !row.error).map(row => row.id) ?? [];
      const problems: string[] = [];
      const note = (error: unknown) => { problems.push(words(error)); };
      for (const id of ids) await Promise.all([api.view(id).then(keep).catch(note), loadCopied(id).catch(note), loadDesk(id).catch(() => undefined)]);
      if (problems[0]) throw new Error(problems[0]);
    } else if (route.screen === "setup") {
      const id = route.project || state.list?.projects[0]?.id;
      if (id && known(id)) {
        const [accounts, domains, sync] = await Promise.all([api.accounts(id), api.domains(id), api.sync(id)]);
        setup(id, { ...accounts, ...domains, sync });
      }
      if (!state.connections) set({ connections: await api.connections() });
    }
  }
  // spec/app/index.md, "A domain check covers only the project's own domains"
  async function firstChecks({ screen }: Route, project: string) {
    if (screen !== "setup" || state.checking) return;
    const live = state.list?.projects.find(row => row.id === project)?.simulated === false;
    for (const { domain, checkable, report } of state.setups[project]?.domains ?? []) {
      if (!firstCheck(checkable, live, report !== null)) continue;
      set({ checking: domain });
      await api.checkDomain(project, domain).then(next => { setup(project, next); }, () => undefined);
    }
    set({ checking: "" });
  }
  let turn = 0;
  async function load(withList: boolean) {
    turn += 1;
    const mine = turn;
    set({ loading: true, problem: "" });
    try {
      if (withList || !state.list) set({ list: await api.list() });
      if (mine === turn) await loadRoute(state.route);
      if (mine !== turn) return;
      set({ loading: false, updatedAt: page.now() });
      const { route } = state;
      if (route.screen === "setup") void firstChecks(route, route.project || (state.list?.projects[0]?.id ?? ""));
    } catch (error) {
      if (mine === turn) set({ loading: false, problem: words(error) });
    }
  }
  async function work(key: string, run: () => Promise<string | undefined>) {
    if (state.busy) return false;
    set({ busy: key, problem: "", notice: "", undo: undefined });
    let done: string | undefined;
    try {
      done = await run();
    } catch (error) {
      set({ busy: "", problem: words(error) });
      return false;
    }
    set({ busy: "", notice: done ?? "" });
    return true;
  }
  const refreshList = async () => { try { set({ list: await api.list() }); } catch (error) { set({ problem: words(error) }); } };
  const settle = (view: PipelineView | undefined, message: string) => {
    if (view) keep(view);
    void refreshList();
    return view ? message : afterSave;
  };

  // spec/app/index.md, "Copied threads wait beside replies"
  const changeThread = (id: string, change: ThreadChange, message: string) => work("thread", async () => {
    const { id: thread, status, before, stopped, next } = await api.changeThread(id, change);
    const moved = (change.op === "status" || change.op === "stop") && before !== null && before !== status;
    if (moved) set({ undo: { project: id, id: thread, status: before, stopped } });
    try {
      await loadCopied(id);
      keep(await api.view(id));
    } catch {
      return afterSave;
    }
    void refreshList();
    if (change.op === "move") page.go(toInbox(id, "reply", thread));
    return change.op === "stop" ? stopped ? threadWords.stopped : next : message;
  });

  return {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    go: page.go,
    navigate() {
      const route = readRoute(page.hash());
      const stays = samePlace(route, state.route) && state.updatedAt > 0;
      set(stays ? { route } : { route, notice: "", problem: "", preview: undefined, undo: undefined });
      return stays ? Promise.resolve() : load(false);
    },
    refresh: () => load(true),
    dismiss: () => { set({ notice: "", problem: "", undo: undefined }); },
    clearPreview: () => { set({ preview: undefined }); },
    change: (id: string, change: PipelineChange, message = "Saved.") => work("change", async () => {
      const revision = state.views[id]?.revision ?? "";
      return settle(await api.change(id, revision, change), message);
    }),
    changeThread,
    async undo() {
      const { undo } = state;
      if (!undo) return;
      const done = await changeThread(undo.project, { op: "status", id: undo.id, status: undo.status }, undo.stopped ? threadWords.stays : threadWords.back);
      if (done) {
        set({ undo: undefined });
        page.go(toInbox(undo.project, "reply", undo.id));
      }
    },
    preview: (id: string, contactIds: readonly string[]) => work("preview", async () => {
      set({ preview: { ...await api.preview(id, contactIds), project: id, contactIds } });
      return undefined;
    }),
    createDrafts: () => work("drafts", async () => {
      const { preview } = state;
      if (!preview) return undefined;
      const view = await api.draft(preview.project, preview.contactIds, preview.preview);
      set({ preview: undefined });
      return settle(view, "Drafts are in the inbox, ready to approve.");
    }),
    decide: (id: string, decision: DraftDecision, message: string) =>
      work(decision.action + ":" + decision.actionId, async () => settle(await api.decide(id, decision), message)),
    async hold(op: Hold, reason: string, id?: string) {
      set({ problem: "", notice: "" });
      try {
        set({ list: await api.hold(op, reason, id) });
        return true;
      } catch (error) {
        set({ problem: words(error) });
        return false;
      }
    },
    name: (name: string) => work("name", async () => {
      const { operator } = await api.name(name);
      if (state.list) set({ list: { ...state.list, operator } });
      return "Reviewing as " + operator + ".";
    }),
    create: (offer: NewProject) => work("create", async () => {
      await api.create(offer);
      await refreshList();
      return offer.name + " is added.";
    }),
    saveAccount: (id: string, account: NewAccount) => work("account", async () => {
      setup(id, await api.saveAccount(id, account));
      return "Account saved.";
    }),
    checkDomain: (id: string, domain: string) => work("domain:" + domain, async () => {
      setup(id, await api.checkDomain(id, domain));
      return undefined;
    }),
    share: (id: string) => work("share", async () => {
      setup(id, { sync: await api.share(id) });
      return "The handoff is ready to share.";
    }),
    receive: (id: string, snapshot: unknown) => work("receive", async () => {
      setup(id, { sync: await api.receive(id, snapshot) });
      return "The handoff is saved.";
    }),
    changeSocial: (id: string, input: ProspectSocialInput) => work("social", async () => {
      const item = await api.changeSocial(id, input);
      await loadSocial(id).catch(() => undefined);
      return "Saved as " + item.status + ".";
    }),
    answerComment: (id: string, item: Comment, action: "approve" | "dismiss" | "stop") => work("comment:" + item.id, async () => {
      await api.answerComment(id, item, state.list?.operator ?? "", action);
      await loadDesk(id).catch(() => undefined);
      return action === "approve" ? "Reply approved." : action === "stop" ? "This person will not be contacted again." : "Closed without a reply.";
    }),
  };
}

export function openStore(api: Api, signal?: AbortSignal) {
  const store = createStore(api, { hash: () => location.hash, now: () => Date.now(), go: hash => { location.hash = hash; } });
  window.addEventListener("hashchange", () => { void store.navigate(); }, { signal });
  void store.refresh();
  return store;
}
export type Store = ReturnType<typeof createStore>;
