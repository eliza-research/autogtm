// spec/engine/index.md, "Story: Enrich a selected professional through Apollo"
import { Schema as S } from "effect";
import { apolloEmployer, freshObservation, matchAllowed } from "../gen/engine.ts";
import { apolloEnrich, apolloSearch, startApolloEmulator, type ApolloCandidate } from "./apollo.ts";
import { canonical, day, excluded, isSuppressed, linkAliases } from "./contacts.ts";
import { fingerprint, type Ledger, parse, requireThat } from "./ledger.ts";
import { amount, id, label, text, type Tables } from "./records.ts";

const candidate = S.Struct({
  id, name: S.String, company: S.String, title: S.String, domain: S.String,
  linkedin: S.optionalKey(S.String), email: S.optionalKey(S.String), verified: S.Boolean,
});
const selected = S.Struct({ id, fingerprint: id, reviewer: label, adultConfirmed: S.Literal(true) });
const domains = S.optionalKey(S.Array(S.String));
const scope = S.decodeUnknownSync(S.Struct({ q_organization_domains_list: domains }));
const selection = S.Struct({ at: amount, row: candidate, fingerprint: id, domains });
const credit = S.Struct({
  at: amount, id, fingerprint: S.optionalKey(id), status: S.Literals(["reserved", "matched", "charged", "released"]),
  reviewer: label, evidenceHash: S.optionalKey(id), withheld: S.optionalKey(S.Literal(true)),
});
const key = (value: string) => "apollo:" + fingerprint(value);
const withheld = (value: string) => "withheld-" + fingerprint(["apollo", value]);
const company = (name: string) => name.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");

function profiles(person: ApolloCandidate) {
  return { apollo: person.id, ...(person.linkedin ? { linkedin: person.linkedin } : {}), ...(person.email ? { email: person.email } : {}) };
}

function agrees(prior: typeof selection.Type, person: ApolloCandidate) {
  const identity = !prior.row.linkedin || !person.linkedin || canonical("linkedin", prior.row.linkedin) === canonical("linkedin", person.linkedin);
  const filtered = !prior.domains?.length || prior.domains.includes(person.domain);
  return apolloEmployer(company(prior.row.company), company(person.company), prior.row.domain, person.domain,
    identity && filtered && prior.row.id === person.id);
}

function find<T extends { row: ApolloCandidate }>(cache: { find: (id: string) => T | undefined }, personId: string) {
  const entry = cache.find(key(personId)) ?? cache.find(personId);
  return entry?.row.id === personId ? entry : undefined;
}

export function enrichment(store: Ledger, tables: Tables, productId: string, simulated: boolean, now: () => number) {
  const searches = store.collection(productId, "search", selection);
  const matches = store.collection(productId, "match", S.Struct({ at: amount, row: candidate }));
  const credits = store.collection(productId, "credit", credit);
  const getProduct = () => {
    const product = tables.products.get(productId);
    requireThat(!product.paused && !tables.control.find("lockdown")?.locked, "Paused product");
    return product;
  };

  function available(row: ApolloCandidate, filter: readonly string[] = []) {
    const routes = profiles(row);
    const data = { ...row, profiles: routes };
    if (!company(row.company) || isSuppressed(tables, routes) || excluded(tables, productId, data) ||
      /\b(high school|minor|under.?18|teenager)\b/i.test(row.title + " " + row.company)) return false;
    const rules = tables.products.get(productId).brief.exclusions ?? [];
    const aliases = rules.length && tables.aliases.find(fingerprint(canonical("apollo", row.id)))?.keys;
    if (aliases && rules.some(rule => ["email", "linkedin"].some(channel =>
      aliases.includes(fingerprint(canonical(channel, rule)))))) return false;
    if (row.domain) return !filter.length || filter.includes(row.domain);
    if (filter.length) return filter.every(domain => !excluded(tables, productId, { ...data, domain }));
    return !rules.some(value => /^@?(?:[a-z0-9-]+\.)+[a-z]+$/iu.test(value.trim()));
  }

  function remove(cache: typeof searches | typeof matches, subject: string, at: number) {
    for (const name of [key(subject), subject]) if (cache.find(name)?.row.id === subject) cache.erase(name, at);
  }

  function purge(at: number) {
    const retained = new Set<string>();
    for (const { row, at: seen } of matches.list()) {
      const prior = find(searches, row.id);
      const changed = prior && !agrees(prior, row);
      const restricted = !available(row) || (prior && !available(prior.row, prior.domains));
      if (restricted && prior && !changed) remove(searches, row.id, at);
      if (restricted || changed || !freshObservation(seen, at, 30 * day)) remove(matches, row.id, at);
      else retained.add(row.id);
    }
    for (const entry of searches.list()) {
      if (freshObservation(entry.at, at, day) && available(entry.row, entry.domains)) retained.add(entry.row.id);
      else remove(searches, entry.row.id, at);
    }
    function retire(row: typeof credit.Type, token: string) {
      if (!row.withheld && !retained.has(row.id)) {
        credits.put(token, { ...row, id: withheld(row.id), fingerprint: token, withheld: true }, at, "Apollo identifier retired");
      } else if (!row.fingerprint) {
        credits.put(token, { ...row, fingerprint: token }, at, "Apollo credit reference recovered");
      }
    }
    const records = credits.list();
    for (const row of records) if (row.fingerprint) retire(row, row.fingerprint);
    if (records.some(row => !row.fingerprint)) {
      for (const event of store.activity(productId)) {
        if (event.collection !== "credit" || typeof event.key !== "string") continue;
        const row = credits.find(event.key);
        if (row && !row.fingerprint) retire(row, event.key);
      }
    }
  }

  async function request<T>(run: (service?: { origin: string }) => Promise<T>): Promise<T> {
    if (!simulated) return run();
    if (process.env.APOLLO_BASE_URL) return run({origin:process.env.APOLLO_BASE_URL});
    const local = await startApolloEmulator();
    try { return await run(local); } finally { await local.close(); }
  }

  return {
    async search(query: unknown) {
      getProduct();
      const filter = [...new Set((scope(query).q_organization_domains_list ?? []).map(value => value.toLowerCase()))].sort();
      const results = await request(service => apolloSearch(query, service));
      return store.transaction(() => {
        getProduct();
        const at = now();
        const accepted = [];
        for (const row of results) {
          const digest = fingerprint({ productId, row, at, domains: filter });
          const entry = { at, row, fingerprint: digest, domains: filter };
          const cached = find(matches, row.id);
          const changed = cached && !agrees(entry, cached.row);
          const allowed = available(row, filter) && (!cached || changed || available(cached.row));
          if (cached && (!allowed || changed)) remove(matches, row.id, at);
          if (!allowed || searches.find(row.id)) remove(searches, row.id, at);
          if (!allowed) continue;
          searches.put(key(row.id), entry, at, "Apollo search");
          accepted.push({ at, row, fingerprint: digest });
        }
        purge(at);
        return accepted;
      });
    },
    async enrich(input: unknown) {
      const choice = parse(selected, input);
      const at = now();
      const reservation = store.transaction(() => {
        const { limits, paused } = getProduct();
        const prior = find(searches, choice.id);
        requireThat(prior && freshObservation(prior.at, at, day) && prior.fingerprint === choice.fingerprint,
          "Select a fresh exact search result");
        const allowed = available(prior.row, prior.domains);
        requireThat(allowed, "Suppressed or restricted profile");
        const cached = find(matches, choice.id);
        if (cached && freshObservation(cached.at, at, 30 * day)) {
          requireThat(available(cached.row) && agrees(prior, cached.row), "Suppressed or mismatched cache entry");
          return { cached: cached.row };
        }
        const history = credits.list().filter(row => row.status !== "released");
        requireThat(!credits.find(choice.fingerprint), "Selection already used. Refresh the search to match again");
        requireThat(!history.some(item => item.status === "reserved" && item.id === (item.withheld ? withheld(choice.id) : choice.id)),
          "Unresolved enrichment charge");
        const date = new Date(at).toISOString();
        const count = (length: number) => history.filter(item => item.status === "reserved" ||
          new Date(item.at).toISOString().startsWith(date.slice(0,length))).length;
        requireThat(matchAllowed(true, !!choice.reviewer, count(10), limits.apolloDaily ?? 0, count(7), limits.apolloMonthly ?? 0,
          limits.armed, paused, !allowed, !choice.adultConfirmed), "Apollo credit limit or billing refused");
        credits.put(choice.fingerprint, { at, id: choice.id, fingerprint: choice.fingerprint, status: "reserved", reviewer: choice.reviewer },
          at, "one credit reserved");
        return { prior };
      });
      if (reservation.cached) return { cached: true, person: reservation.cached };
      const row = await request(service => apolloEnrich(choice.id, service));
      const accepted = store.transaction(() => {
        getProduct();
        const reserved = credits.get(choice.fingerprint);
        requireThat(reserved.status === "reserved", "Reservation already reconciled");
        const finished = now();
        const prior = find(searches, choice.id);
        requireThat(prior?.fingerprint === choice.fingerprint && freshObservation(prior.at, finished, day) &&
          available(prior.row, prior.domains), "The reviewed selection expired or changed");
        const same = agrees(reservation.prior, row);
        if (!same || !available(row)) {
          if (same && row.verified && isSuppressed(tables, profiles(row))) linkAliases(tables, profiles(row), finished);
          remove(searches, choice.id, finished);
          remove(matches, choice.id, finished);
          purge(finished);
          return false;
        }
        linkAliases(tables, profiles(row), finished);
        credits.put(choice.fingerprint, { ...reserved, status: "matched" }, finished, "one match counted");
        remove(matches, choice.id, finished);
        matches.put(key(choice.id), { row, at:finished }, finished, "verified match response");
        return true;
      });
      requireThat(accepted, "Suppressed or mismatched match");
      return { cached: false, person: row };
    },
    reconcile(input: unknown) {
      const choice = parse(S.Struct({ fingerprint:id, charged:S.Boolean, evidence:text, reviewer:label }), input);
      return store.transaction(() => {
        const at = now();
        purge(at);
        const old = credits.get(choice.fingerprint);
        requireThat(old.status === "reserved" && at >= old.at + 600000, "Wait for the outstanding request before reconciling");
        return credits.put(choice.fingerprint, { ...old, reviewer:choice.reviewer, status:choice.charged ? "charged" : "released",
          evidenceHash:fingerprint(choice.evidence) }, at, "credit reconciliation");
      });
    },
    purge,
    usage() {
      const at = now();
      return credits.list().map(row => {
        const prior = !row.withheld && find(searches, row.id);
        const cached = !row.withheld && find(matches, row.id);
        const visible = (prior && freshObservation(prior.at, at, day) && available(prior.row, prior.domains)) ||
          (cached && freshObservation(cached.at, at, 30 * day) && available(cached.row));
        return { at: row.at, id: row.withheld || visible ? row.id : withheld(row.id), status: row.status,
          ...(row.status === "reserved" ? { fingerprint: row.fingerprint, reconcileAfter: row.at + 600000 } : {}) };
      });
    },
    contact(id: string) {
      getProduct();
      const entry = find(matches, id);
      const prior = find(searches, id);
      requireThat(entry && freshObservation(entry.at, now(), 30 * day), "Expired match");
      requireThat(entry.row.verified && entry.row.email && available(entry.row) &&
        (!prior || (available(prior.row, prior.domains) && agrees(prior, entry.row))), "No verified business route");
      return { name: entry.row.name, company: entry.row.company, title: entry.row.title, profiles: profiles(entry.row),
        sources: ["https://app.apollo.io/#/people/" + id], basis: "research", verifiedOn: new Date(entry.at).toISOString().slice(0,10) };
    },
  };
}
