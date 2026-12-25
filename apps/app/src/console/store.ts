// spec/app/index.md, "Story: See what every project needs today"
import type { Api, NewProject } from "./api.ts";
import { type ReplyItem, toItem } from "./messages.ts";
import { readRoute, type Route, sections, toInbox, toSetup } from "./route.ts";
import { shortDay, word } from "./screen.ts";
import type { ProspectSocialInput, ProspectSocialItem } from "./types.ts";
import type {
  AccountRow, Comment, Connection, Desk, DomainRow, DraftDecision, Hold, NewAccount, PipelineChange, PipelineList, PipelineView, Preview, SyncStatus,
} from "./view.ts";

export interface Setup { readonly accounts?: readonly AccountRow[]; readonly domains?: readonly DomainRow[]; readonly sync?: SyncStatus }
export interface ConsoleState {
  readonly route: Route;
  readonly list?: PipelineList;
  readonly views: Readonly<Partial<Record<string, PipelineView>>>;
  readonly desks: Readonly<Partial<Record<string, Desk>>>;
  readonly social: Readonly<Partial<Record<string, readonly ProspectSocialItem[]>>>;
  readonly setups: Readonly<Partial<Record<string, Setup>>>;
  readonly connections?: readonly Connection[];
  readonly preview?: Preview & { readonly project: string; readonly contactIds: readonly string[] };
  readonly loading: boolean;
  readonly busy: string;
  readonly problem: string;
  readonly problemLink: string;
  readonly notice: string;
  readonly leaving?: () => void;
  readonly moved: boolean;
  readonly unread: boolean;
  readonly updatedAt: number;
}

export interface Page {
  readonly hash: () => string; readonly now: () => number; readonly go: (hash: string) => void; readonly stay: (hash: string) => void;
  readonly typed: () => boolean; readonly forget: () => void;
}
export interface About { readonly title: string; readonly href: string }
export type ReplyChoice = { readonly action: "answered" } | { readonly action: "stop" } | { readonly action: "later"; readonly due: string };

const samePlace = (a: Route, b: Route) => a.screen === b.screen && (a.screen === "today" || b.screen === "today" || a.project === b.project) &&
  (a.screen !== "project" || b.screen !== "project" || a.section === b.section) &&
  (a.screen !== "inbox" || b.screen !== "inbox" || (a.tab === "sent") === (b.tab === "sent"));
const words = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Refresh, then try again.";
export const saving = ({ busy }: ConsoleState, id: string) => busy.endsWith(":" + id);

const until = (listeners: Set<() => void>, ready: () => boolean) => new Promise<void>(done => {
  const look = () => {
    if (!ready()) return;
    listeners.delete(look);
    done();
  };
  listeners.add(look);
  look();
});

export function createStore(api: Api, page: Page) {
  let shown = page.hash();
  let state: ConsoleState = {
    route: readRoute(shown), views: {}, desks: {}, social: {}, setups: {}, loading: true, busy: "", problem: "", problemLink: "", notice: "",
    moved: false, unread: false, updatedAt: 0,
  };
  const listeners = new Set<() => void>();
  const set = (next: Partial<ConsoleState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const reads = new Map<string, number>();
  const nextRead = (key: string) => {
    const turn = (reads.get(key) ?? 0) + 1;
    reads.set(key, turn);
    return () => reads.get(key) === turn;
  };
  const keep = (view: PipelineView) => {
    nextRead(view.productId);
    set({ views: { ...state.views, [view.productId]: view } });
  };
  const setup = (id: string, next: Setup) => { set({ setups: { ...state.setups, [id]: { ...state.setups[id], ...next } } }); };
  const known = (id: string) => state.list?.projects.some(row => row.id === id);
  const clean = () => state.problemLink ? {} : { problem: "" };

  async function readList() {
    const latest = nextRead("");
    const list = await api.list();
    if (latest()) set({ list });
  }
  async function readView(id: string) {
    const latest = nextRead(id);
    const view = await api.view(id);
    if (latest()) keep(view);
  }
  const loadDesk = async (id: string) => { const desk = await api.desk(id); set({ desks: { ...state.desks, [id]: desk } }); };
  const loadSocial = async (id: string) => { const items = await api.social(id); set({ social: { ...state.social, [id]: items } }); };
  const inboxProjects = (project: string) => project ? [project] : state.list?.projects.filter(row => !row.error).map(row => row.id) ?? [];
  async function loadInbox(project: string) {
    const reads: Promise<void>[] = [];
    for (const id of inboxProjects(project).filter(known)) {
      for (const read of [readView, loadDesk]) {
        const one = read(id);
        reads.push(one);
        await one.catch(() => undefined);
      }
    }
    await Promise.all(reads);
  }
  async function loadRoute(route: Route) {
    if (route.screen === "project" && known(route.project)) {
      await readView(route.project);
      if (route.section === "posts" || route.section === "segments" || route.section === "warm-up") await loadDesk(route.project);
      if (route.section === "warm-up") await loadSocial(route.project);
    } else if (route.screen === "inbox") {
      await loadInbox(route.project);
    } else if (route.screen === "setup" && route.project) {
      if (!known(route.project)) return;
      const [accounts, domains, sync] = await Promise.all([api.accounts(route.project), api.domains(route.project), api.sync(route.project)]);
      setup(route.project, { ...accounts, ...domains, sync });
    } else if (route.screen === "setup" && !state.connections) {
      set({ connections: await api.connections() });
    }
  }
  let turn = 0;
  async function load(withList: boolean) {
    turn += 1;
    const mine = turn;
    set({ loading: true, ...clean() });
    try {
      if (withList || !state.list) await readList();
      if (mine === turn) await loadRoute(state.route);
      if (mine === turn) set({ loading: false, unread: false, updatedAt: page.now() });
    } catch (error) {
      if (mine === turn) set({ loading: false, unread: true, problem: words(error), problemLink: "" });
    }
  }
  // spec/app/index.md, "Story: See what every project needs today"
  async function reread(id = "") {
    const { route } = state;
    try {
      await readList();
      if (id && known(id)) await readView(id);
      else if (route.screen === "inbox") await loadInbox(route.project);
      else if (route.screen === "project" && known(route.project)) await readView(route.project);
      set({ unread: false, updatedAt: page.now() });
    } catch {
      set({ unread: true });
    }
  }
  async function work(key: string, run: () => Promise<string | undefined>, about?: About, project = "") {
    if (state.busy) return false;
    set({ busy: key, notice: "", ...clean() });
    let done: string | undefined;
    try {
      done = await run();
    } catch (error) {
      set({ busy: "", problem: (about ? about.title + ": " : "") + words(error), problemLink: about?.href ?? "" });
      void reread(project);
      return false;
    }
    set({ busy: "", notice: done ?? "", ...(about && about.href === state.problemLink ? { problem: "", problemLink: "" } : {}) });
    return true;
  }
  // spec/engine/index.md, "Story: Attribute replies and honor opt-outs"
  async function stopWriting(run: () => Promise<boolean>) {
    while (state.busy) await until(listeners, () => !state.busy);
    return run();
  }
  const refreshList = () => readList().catch(() => { set({ unread: true }); });
  const settle = (id: string, view: PipelineView | undefined, message: string) => {
    if (view) keep(view);
    void (view ? refreshList() : reread(id));
    return message;
  };

  return {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    go: page.go,
    async navigate() {
      const hash = page.hash();
      if (hash === shown) return;
      if (page.typed()) {
        page.stay(shown);
        set({ leaving: () => { page.go(hash); } });
        return;
      }
      shown = hash;
      const route = readRoute(hash);
      const solved = hash === state.problemLink ? { problem: "", problemLink: "" } : clean();
      if (samePlace(route, state.route) && state.updatedAt > 0) {
        set({ route, moved: true, ...(hash === state.problemLink ? solved : {}) });
        return;
      }
      set({ route, moved: true, notice: "", preview: undefined, ...solved });
      if ("project" in route && route.project && !known(route.project)) {
        await load(true);
        return;
      }
      await load(false);
      await refreshList();
    },
    leave(run: () => void) {
      if (page.typed()) set({ leaving: run });
      else run();
    },
    keepEditing: () => { set({ leaving: undefined }); },
    discard() {
      const { leaving } = state;
      page.forget();
      set({ leaving: undefined });
      leaving?.();
    },
    refresh: () => load(true),
    reread: () => reread(),
    refuse(problem: string) {
      set({ notice: "", problem, problemLink: "" });
      return false;
    },
    dismiss: () => { set({ notice: "", problem: "", problemLink: "" }); },
    clearPreview: () => { set({ preview: undefined }); },
    change: (id: string, change: PipelineChange, message = "Saved.") => work("change", async () => {
      const revision = state.views[id]?.revision ?? "";
      return settle(id, await api.change(id, revision, change), message);
    }, undefined, id),
    preview: (id: string, contactIds: readonly string[]) => work("preview", async () => {
      set({ preview: { ...await api.preview(id, contactIds), project: id, contactIds } });
      return undefined;
    }, undefined, id),
    createDrafts: () => work("drafts", async () => {
      const { preview } = state;
      if (!preview) return undefined;
      const view = await api.draft(preview.project, preview.contactIds, preview.preview);
      set({ preview: undefined });
      return settle(preview.project, view, "Drafts are in the inbox, ready to approve.");
    }, undefined, state.preview?.project),
    decide: (id: string, decision: DraftDecision, message: string, about?: About) =>
      work(decision.action + ":" + decision.actionId, async () => settle(id, await api.decide(id, decision), message), about, id),
    answerReply(item: ReplyItem, choice: ReplyChoice) {
      const { project, title, message: { contactId, at } } = item;
      const done = choice.action === "answered" ? "Answered: " + title : choice.action === "stop" ? "Nobody will write to " + title + " again."
        : "Back on " + shortDay(Date.parse(choice.due + "T12:00")) + ": " + title;
      const save = () => work((choice.action === "stop" ? "stop-" : "reply:") + item.id, async () => {
        if (!contactId) return undefined;
        return settle(project, await api.answer(project, choice.action === "stop" ? { action: "stop", contactId } : { ...choice, contactId, seenAt: at }), done);
      }, { title, href: toItem(item) }, project);
      return choice.action === "stop" ? stopWriting(save) : save();
    },
    async hold(op: Hold, id?: string) {
      set({ notice: "", ...clean() });
      try {
        const { lockdown, paused } = await api.hold(op, id);
        nextRead("");
        const { list } = state;
        if (list) set({ moved: true, list: { ...list, lockdown, projects: list.projects.map(row => ({ ...row, paused: paused.includes(row.id) })) } });
        void reread();
        return true;
      } catch (error) {
        set({ problem: words(error), problemLink: "" });
        void reread();
        return false;
      }
    },
    name: (name: string) => work("name", async () => {
      const { operator } = await api.name(name);
      if (state.list) set({ list: { ...state.list, operator } });
      return "Reviewing as " + operator + ".";
    }),
    create: (offer: NewProject) => work("create", async () => {
      const { id } = await api.create(offer);
      await refreshList();
      page.go(toSetup(id));
      return undefined;
    }),
    saveAccount: (id: string, account: NewAccount) => work("account", async () => {
      setup(id, await api.saveAccount(id, account));
      void refreshList();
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
    answerComment(id: string, item: Comment, action: "approve" | "dismiss" | "stop") {
      const save = () => work((action === "stop" ? "stop-" : "comment:") + item.id, async () => {
        await api.answerComment(id, item, state.list?.operator ?? "", action);
        await loadDesk(id).catch(() => undefined);
        void refreshList();
        return action === "approve" ? "Reply approved." : action === "stop" ? "This person will not be contacted again." : "Closed without a reply.";
      }, { title: "Public comment", href: toInbox(id, "reply", item.id) }, id);
      return action === "stop" ? stopWriting(save) : save();
    },
  };
}

const changedForms = "form[data-changed]";

function pageTitle({ route, list }: ConsoleState) {
  const project = "project" in route ? list?.projects.find(row => row.id === route.project)?.name : undefined;
  const place = route.screen === "project" ? sections.find(([id]) => id === route.section)?.[1] ?? "Posts" : word(route.screen);
  return [place, project, "AutoGTM"].filter(Boolean).join(" · ");
}

export function openStore(api: Api, signal?: AbortSignal) {
  const store = createStore(api, {
    hash: () => location.hash, now: () => Date.now(), go: hash => { location.hash = hash; }, stay: hash => { history.replaceState(null, "", hash || "#/"); },
    typed: () => document.querySelector(changedForms) !== null,
    forget: () => { document.querySelectorAll(changedForms).forEach(form => { form.removeAttribute("data-changed"); }); },
  });
  window.addEventListener("hashchange", () => { void store.navigate(); }, { signal });
  window.addEventListener("beforeunload", event => { if (document.querySelector(changedForms)) event.preventDefault(); }, { signal });
  window.addEventListener("focus", () => { void store.reread(); }, { signal });
  store.subscribe(() => { document.title = pageTitle(store.get()); });
  void store.refresh();
  return store;
}
export type Store = ReturnType<typeof createStore>;
