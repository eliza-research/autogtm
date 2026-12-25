// spec/engine/index.md, "Story: Configure composable project modules"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createInMemoryDatabase, queryAll, queryOne } from "../src/db/database.ts";
import {
  ingestRealProjects,
  normalizeCanonicalOrgDomain,
  parseCsvRecords,
  sanitizeMojibake,
} from "../src/db/ingest-repos.ts";

function writeFixtureFile(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function buildCompactFixtureRepos(baseDir: string): {
  alphaComputeDir: string;
  graceDir: string;
  alphaPhoneDir: string;
  alphaMarketResearchDir: string;
  slopMarcomDir: string;
} {
  const alphaComputeDir = join(baseDir, "alphacompute-sales");
  const graceDir = join(baseDir, "senior-care-market-research");
  const alphaPhoneDir = join(baseDir, "alpha-autogtm");
  const alphaMarketResearchDir = join(baseDir, "alpha-market-research");
  const slopMarcomDir = join(baseDir, "slop-marcom");

  writeFixtureFile(
    alphaComputeDir,
    "autogtm/projects/alpha-compute.json",
    JSON.stringify({ id: "alpha-compute", name: "Alpha Compute", goal: "Dedicated GPU clusters" }),
  );
  writeFixtureFile(
    alphaComputeDir,
    "data/companies/1x.json",
    JSON.stringify({
      id: "1x",
      name: "1X Technologies",
      website: "https://www.1x.tech/",
      country: "Norway",
      segment: "Autonomy, aerospace and simulation",
      pipelines: {
        gpu_sales: { stage: "qualified", owner: "Debbie", scores: { overall: 8.8 }, next_action: "Share ALPHA-04 spec" },
        capital: { stage: "research", owner: "Yury", scores: { overall: 6.5 }, next_action: "Confirm capex plan" },
      },
    }),
  );
  writeFixtureFile(
    alphaComputeDir,
    "data/companies/1x-duplicate.json",
    JSON.stringify({
      id: "1x-dup",
      name: "1X Robotics",
      website: "https://1x.tech/about",
      country: "Norway",
      segment: "Autonomy, aerospace and simulation",
      pipelines: {
        confidential_compute: { stage: "research", owner: "Security", scores: { overall: 7.2 } },
      },
    }),
  );
  writeFixtureFile(
    alphaComputeDir,
    "data/contacts/1x--nicolas-r-r.json",
    JSON.stringify({
      id: "1x--nicolas-r-r",
      company_id: "1x",
      name: "Nicolas R??????R",
      title: "Senior Director, Corporate Infrastructure",
      email: "Nicolas.R@1X.tech",
      email_status: "vendor_verified",
      catch_all: true,
      holds: [{ code: "validate_catch_all" }],
      restriction: null,
      outreach: [
        { campaign: "gpu-intro-2026-09", wave: 6, channel: "email", status: "scheduled", evidence: "B300 cluster fit" },
      ],
    }),
  );
  writeFixtureFile(
    alphaComputeDir,
    "data/contacts/1x--nicolas-dup.json",
    JSON.stringify({
      id: "1x--nicolas-dup",
      company_id: "1x",
      name: "Nicolas R.",
      title: "Senior Director",
      email: "nicolas.r@1x.tech",
      email_status: "vendor_verified",
      holds: [],
      restriction: null,
      outreach: [],
    }),
  );
  writeFixtureFile(
    alphaComputeDir,
    "data/events/2027-ocp-global-summit.json",
    JSON.stringify({
      id: "2027-ocp-global-summit",
      name: "2027 OCP Global Summit",
      start_date: "2027-10-04",
      date_status: "confirmed",
      city: "San Francisco",
      state: "CA",
      attendance: 15000,
      lines: ["gpu_sales", "capital"],
      website: "https://www.opencompute.org/events/ocp-summit/2027-ocp-global-summit/",
    }),
  );

  writeFixtureFile(
    graceDir,
    "autogtm/projects/grace.json",
    JSON.stringify({ id: "grace", name: "Grace", goal: "Senior care tablet launch" }),
  );
  writeFixtureFile(
    graceDir,
    "gtm/scoreboard.csv",
    "week_ending,channel,spend_usd,confirmed_leads,paid_vips,vip_refunds,kickstarter_followers\n2026-12-20,organic,0,42,6,0,180\n",
  );
  writeFixtureFile(
    graceDir,
    "autogtm/holds.csv",
    "name,domain,reason,source\nToyota Ventures,toyota.vc,Backs ElliQ,funders-and-programs.csv\n",
  );
  writeFixtureFile(
    graceDir,
    "autogtm/build/targets/grace.csv",
    [
      "angle,source_file,section,row_kind,name,type,link,reach,date,location,why,engage,cost,priority,unverified,extra",
      "design-partners,data/outreach-list.csv,Home care,tier-a,Mosaic Senior Care,Provider,https://mosaicsenior.org,Regional,,Portland ME,Strong fit,Jane Doe | VP Care | https://linkedin.com/in/janedoe,,P1,not re-checked,{}",
    ].join("\n"),
  );
  writeFixtureFile(
    graceDir,
    "autogtm/build/targets/grace-programs.csv",
    [
      "angle,source_file,section,row_kind,name,type,link,reach,date,location,why,engage,cost,priority,unverified,extra",
      "programs,funders.csv,Grants,Grant,AgeTech Collaborative,Accelerator,https://agetechcollaborative.org,National,2027-01-15,US,Direct AgeTech pilot fit,Apply online,,P0,,{}",
    ].join("\n"),
  );
  writeFixtureFile(
    graceDir,
    "autogtm/build/targets/grace-seed.csv",
    [
      "angle,source_file,section,row_kind,name,type,link,reach,date,location,why,engage,cost,priority,unverified,extra",
      "investors,funders.csv,VCs,Seed VC,Toyota Ventures,VC,https://toyota.vc,Global,,US,Conflict backs ElliQ,Alex Smith | Partner | alex@toyota.vc,,P2,,{}",
    ].join("\n"),
  );
  writeFixtureFile(
    graceDir,
    "autogtm/build/prospects-to-check.csv",
    [
      "key,rank,Full Name,Title,Company Name,Website,Work Email,LinkedIn URL,Source URL,Segment,Role,Time Zone,Other Sources",
      "k1,1,Patrick Baker,SVP GM,Mosaic Senior Care,https://mosaicsenior.org,patrick@mosaicsenior.org,https://linkedin.com/in/patrickbaker,https://mosaicsenior.org/team,design-partners,partner,America/New_York,",
    ].join("\n"),
  );
  writeFixtureFile(
    graceDir,
    "gtm/deadlines-2027.csv",
    [
      "date,time,target,also_listed_as,kind,status,source,checked_on,note",
      "2027-01-05,5:00 PM,NIH/NIA SBIR Parent PA-27-100,,grant application,confirmed,https://www.nia.nih.gov/research/sbir,2026-12-22,Requires SAM and eRA Commons.",
    ].join("\n"),
  );
  writeFixtureFile(
    graceDir,
    "gtm/corrections-2026-12-22.csv",
    "area,stale_claim,where,correct_as_of_2026_12_22,evidence,second_check,done\nlegal,wellness check-in,site,On hold pending NY/CA companion law review,https://legislation.nysenate.gov,yes,yes\n",
  );

  writeFixtureFile(
    alphaPhoneDir,
    "autogtm/projects/alpha-phone.json",
    JSON.stringify({ id: "alpha-phone", name: "Alpha Phone", goal: "MIT Android launcher" }),
  );
  writeFixtureFile(
    alphaPhoneDir,
    "brief/claims.md",
    [
      "# Claims register",
      "## Say",
      "| # | Claim | Status | Source |",
      "|---|---|---|---|",
      "| S1 | Alpha is an open-source, MIT-licensed agentic Android OS. | Verified | LICENSE |",
      "## Don't say",
      "| Don't say | Why | Say instead |",
      "|---|---|---|",
      "| \"Offline agent\", \"works fully offline\" | Local actions fail (#3134) | S7, S10 |",
    ].join("\n"),
  );
  writeFixtureFile(
    alphaPhoneDir,
    "autogtm/segments.json",
    JSON.stringify([
      { slug: "android-device-testers", angle: "open-source", name: "Android device testers", fit: "Test first", rationale: "Sideload builds" },
      { slug: "construction-site-leads", angle: "enterprise", name: "Construction site leads", fit: "Drop for now", rationale: "No rugged hardware or MDM yet" },
    ]),
  );
  writeFixtureFile(
    alphaPhoneDir,
    "targets/master-list.csv",
    [
      "angle,source_file,section,row_kind,name,type,link,reach,date,location,why,engage,cost,priority,unverified,extra,segment_id,company_id",
      "consumer,targets/creators.md,YouTube,creator,Creator One,YouTube,https://youtube.com/@creatorone,100k,,,Android reviews,,,P1,,,,",
      "consumer,targets/creators.md,YouTube,creator,Creator Two,YouTube,https://youtube.com/@creatortwo,250k,,,Linux phones,,,P1,,,,",
    ].join("\n"),
  );
  writeFixtureFile(
    alphaPhoneDir,
    "submissions/cfp-ai-engineer-europe-2027.md",
    "# AI Engineer Europe 2027 CfP\nDeadline: 2027-02-15\nhttps://ai.engineer/europe\n",
  );
  writeFixtureFile(
    alphaPhoneDir,
    "content/launch/show-hn.md",
    "# Show HN: Alpha\nAlpha is an open-source, MIT-licensed agentic Android OS launcher for stock Android.\n",
  );

  writeFixtureFile(
    slopMarcomDir,
    "autogtm/projects/slop-cash.json",
    JSON.stringify({ id: "slop-cash", name: "Slop.cash", goal: "Security & OSS marcom" }),
  );
  writeFixtureFile(
    slopMarcomDir,
    "code/slop-desk/config/rules.json",
    JSON.stringify({
      banned: [["\\bbount(y|ies)\\b", "banned: bounty"]],
      security_lines: ["Security findings are reported in private on slop.cash/security."],
      paid_lines: ["A funded project's monthly pool goes to contributors whose work was merged."],
      never_name: ["lalalune"],
    }),
  );
  writeFixtureFile(
    slopMarcomDir,
    "code/slop-desk/config/answers.md",
    "## release-lag\nquestion: Why is my merge not showing?\nexpires: 2027-01-12\nsource: https://slop.cash/how-it-works\nSite data collects daily.\n",
  );
  writeFixtureFile(
    slopMarcomDir,
    "security-bounty-shortlist.csv",
    [
      "org,github,website,segment,score,money,paid,why,category,bounty_status,bounty_cap_usd,bounty_terms,market_cap_usd,source_rank_score",
      "Kamino,Kamino-Finance/klend,https://kamino.com/,D,94,168623053,2,Public paid program,Lending and onchain credit,Public paid,50000,https://audits.sherlock.xyz/bug-bounties/433,168623053,9.4",
    ].join("\n"),
  );
  writeFixtureFile(
    slopMarcomDir,
    "security-bounty-prospects.csv",
    [
      "org,website,score,category,why",
      "Kamino,https://kamino.com/,95,Lending and onchain credit,Duplicate of shortlist",
      "ProtoAlpha,https://protoalpha.io/,91,Bridges,High rank prospect",
      "ProtoBeta,https://protobeta.io/,85,Bridges,Second prospect",
      "ProtoGamma,https://protogamma.io/,70,Bridges,Lower rank prospect",
    ].join("\n"),
  );
  writeFixtureFile(
    slopMarcomDir,
    "review/findings.json",
    JSON.stringify({
      generated_at: "2026-12-09T16:48:31Z",
      findings: [
        { id: "rf-beam-1", repo: "BuildOnBeam/beam-nodes-staking-contracts", severity: "high", title: "Delegation unlock bug", summary: "Staking unlock drains native stake" },
      ],
    }),
  );
  writeFixtureFile(
    slopMarcomDir,
    "review/filed.json",
    JSON.stringify({
      filed: [{ id: "rf-beam-1", ghsa: "GHSA-hxpg-q8wq-fc2p", repo: "BuildOnBeam/beam-nodes-staking-contracts" }],
    }),
  );

  return { alphaComputeDir, graceDir, alphaPhoneDir, alphaMarketResearchDir, slopMarcomDir };
}

describe("ingestRealProjects", () => {
  it("sanitizes mojibake, parses multiline RFC-4180 CSV, and guards shared platform hosts", () => {
    const counter = { count: 0 };
    expect(sanitizeMojibake("Nicolas R??????R", counter)).toBe("Nicolas R.");
    expect(counter.count).toBe(1);
    expect(sanitizeMojibake("Clean\uFFFD Name")).toBe("Clean Name");

    expect(normalizeCanonicalOrgDomain("https://www.1x.tech/about")).toBe("1x.tech");
    expect(normalizeCanonicalOrgDomain("https://youtube.com/@creatorone")).toBeNull();
    expect(normalizeCanonicalOrgDomain("https://x.com/elizaOS")).toBeNull();
    expect(normalizeCanonicalOrgDomain("https://denisebrown.substack.com")).toBe("denisebrown.substack.com");

    const parsed = parseCsvRecords("a,b\r\n\"hello\nworld\",\"say \"\"hi\"\"\"\r\n");
    expect(parsed).toEqual([{ a: "hello\nworld", b: "say \"hi\"" }]);
  });

  it("consolidates 4 canonical projects with dedup, mojibake cleanup, suppression fencing, and 100% idempotency", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "autogtm-ingest-test-"));
    const db = createInMemoryDatabase();
    try {
      const dirs = buildCompactFixtureRepos(tempDir);
      const opts = {
        ...dirs,
        v1DbPath: join(tempDir, "nonexistent-v1.sqlite"),
        nowMs: 1_766_620_000_000,
        slopMaxProspects: 2,
      };

      const first = ingestRealProjects(db, opts);
      expect(first.projects.map((p) => p.slug)).toEqual(["alpha-compute", "grace", "alpha-phone", "slop-cash"]);
      expect(first.mojibakeSanitized).toBeGreaterThanOrEqual(1);

      const acWs = queryOne<{ id: string }>(db, "SELECT id FROM workspaces WHERE slug = 'alpha-compute'");
      expect(acWs).toBeDefined();
      const acOrgs = queryAll<{ id: string; canonical_domain: string | null }>(
        db,
        "SELECT id, canonical_domain FROM orgs WHERE workspace_id = ?",
        acWs?.id ?? "",
      );
      expect(acOrgs).toHaveLength(1);
      expect(acOrgs[0]?.canonical_domain).toBe("1x.tech");

      const acEntries = queryAll<{ pipeline_slug: string }>(
        db,
        "SELECT pipeline_slug FROM pipeline_entries WHERE workspace_id = ? AND org_id = ? ORDER BY pipeline_slug",
        acWs?.id ?? "",
        acOrgs[0]?.id ?? "",
      );
      expect(acEntries.map((e) => e.pipeline_slug)).toEqual(["capital", "confidential-compute", "gpu-sales"]);

      const acContacts = queryAll<{ name: string; email: string | null; readiness: string }>(
        db,
        "SELECT name, email, readiness FROM contacts WHERE workspace_id = ?",
        acWs?.id ?? "",
      );
      expect(acContacts).toHaveLength(1);
      expect(acContacts[0]?.name).not.toContain("?");
      expect(acContacts[0]?.email).toBe("nicolas.r@1x.tech");
      expect(acContacts[0]?.readiness).toBe("ready");

      const graceWs = queryOne<{ id: string }>(db, "SELECT id FROM workspaces WHERE slug = 'grace'");
      const graceTracks = queryAll<{ pipeline_slug: string }>(
        db,
        "SELECT DISTINCT pipeline_slug FROM pipeline_entries WHERE workspace_id = ? ORDER BY pipeline_slug",
        graceWs?.id ?? "",
      );
      expect(graceTracks.map((t) => t.pipeline_slug)).toEqual(["direct-sales", "programs-grants", "seed-fundraise"]);

      const fencedToyota = queryOne<{ readiness: string; restriction: string }>(
        db,
        "SELECT readiness, restriction FROM contacts WHERE workspace_id = ? AND email = 'alex@toyota.vc'",
        graceWs?.id ?? "",
      );
      expect(fencedToyota?.readiness).toBe("fenced");
      expect(fencedToyota?.restriction).toBe("competitor_conflict");

      const heldPatrick = queryOne<{ readiness: string; holds_json: string }>(
        db,
        "SELECT readiness, holds_json FROM contacts WHERE workspace_id = ? AND email = 'patrick@mosaicsenior.org'",
        graceWs?.id ?? "",
      );
      expect(heldPatrick?.readiness).toBe("held");
      expect(heldPatrick?.holds_json).toContain("stale_source");

      const apWs = queryOne<{ id: string }>(db, "SELECT id FROM workspaces WHERE slug = 'alpha-phone'");
      const apCreators = queryAll<{ name: string }>(
        db,
        "SELECT name FROM orgs WHERE workspace_id = ? AND name LIKE 'Creator %' ORDER BY name",
        apWs?.id ?? "",
      );
      expect(apCreators.map((c) => c.name)).toEqual(["Creator One", "Creator Two"]);

      const ignoredSeg = queryOne<{ status: string; ignored_reason: string | null }>(
        db,
        "SELECT status, ignored_reason FROM segments WHERE workspace_id = ? AND slug = 'construction-site-leads'",
        apWs?.id ?? "",
      );
      expect(ignoredSeg?.status).toBe("ignored");
      expect(ignoredSeg?.ignored_reason).toContain("rugged");

      const slopWs = queryOne<{ id: string }>(db, "SELECT id FROM workspaces WHERE slug = 'slop-cash'");
      const slopSignal = queryOne<{ summary: string; tier: string }>(
        db,
        "SELECT summary, tier FROM signals WHERE workspace_id = ? AND kind = 'security_finding'",
        slopWs?.id ?? "",
      );
      expect(slopSignal?.tier).toBe("hot");
      expect(slopSignal?.summary).toContain("GHSA-hxpg-q8wq-fc2p");

      const second = ingestRealProjects(db, opts);
      expect(second.projects).toEqual(first.projects);
      expect(second.totalOrgs).toBe(first.totalOrgs);
      expect(second.totalContacts).toBe(first.totalContacts);
      expect(second.totalPipelineEntries).toBe(first.totalPipelineEntries);
      expect(second.totalSignals).toBe(first.totalSignals);
      expect(second.totalDrafts).toBe(first.totalDrafts);
      expect(second.totalContentItems).toBe(first.totalContentItems);
      expect(second.totalSuppressions).toBe(first.totalSuppressions);

      const dupDomains = queryAll<{ c: number }>(
        db,
        `SELECT COUNT(*) AS c FROM orgs
         WHERE canonical_domain IS NOT NULL AND deleted_at IS NULL
         GROUP BY workspace_id, canonical_domain HAVING COUNT(*) > 1`,
      );
      expect(dupDomains).toHaveLength(0);

      const dupEmails = queryAll<{ c: number }>(
        db,
        `SELECT COUNT(*) AS c FROM contacts
         WHERE email IS NOT NULL AND deleted_at IS NULL
         GROUP BY workspace_id, lower(email) HAVING COUNT(*) > 1`,
      );
      expect(dupEmails).toHaveLength(0);

      const integrity = queryOne<{ integrity_check: string }>(db, "PRAGMA integrity_check");
      expect(integrity?.integrity_check).toBe("ok");
      const fkErrors = queryAll<Record<string, unknown>>(db, "PRAGMA foreign_key_check");
      expect(fkErrors).toHaveLength(0);
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
