import path from "node:path";
import * as Cloudflare from "@alchemy.run/cloudflare/Providers";
import * as Workers from "@alchemy.run/cloudflare/Workers";
import * as Alchemy from "alchemy";
import type { State } from "alchemy/State/State";
import * as Effect from "effect/Effect";
import {
  assertStageGuard,
  resolveAlchemyStateLayer,
  resolveStage,
  verifyDeploymentEndpoints,
} from "vibestack/alchemy";
import { SYNC_SERVICE_CHECK } from "./packages/engine/src/sync/health.ts";

const syncWorkerEntry = path.resolve(import.meta.dirname, "apps/sync-worker/src/index.ts");

const VerifySyncWorker = Alchemy.Action(
  "VerifySyncWorker",
  (input: { readonly url: string | undefined }) =>
    Effect.tryPromise(async () => {
      if (!input.url) throw new Error("Deployed sync worker did not return a URL");
      return verifyDeploymentEndpoints(input.url, [SYNC_SERVICE_CHECK]);
    }),
);

const state = await resolveAlchemyStateLayer<State>({
  from: import.meta.url,
  defaultPrefix: "alchemy/",
});

export default Alchemy.Stack(
  "AutoGtmStack",
  {
    providers: Cloudflare.providers(),
    state,
  },
  Effect.gen(function* () {
    const ctx = yield* Alchemy.AlchemyContext;
    const stageName = yield* Alchemy.Stage;
    const stageTarget = resolveStage({ stage: stageName, cwd: import.meta.dirname });
    const configuredSyncDomain = process.env.SYNC_DOMAIN?.trim() || undefined;
    const syncDomain = stageTarget.kind === "production" ? configuredSyncDomain : undefined;
    const activeDomains = syncDomain ? [syncDomain] : [];
    const productionDomains = Array.from(
      new Set([...(configuredSyncDomain ? [configuredSyncDomain] : []), "autogtm.xyz"]),
    );
    assertStageGuard(stageTarget, {
      domains: activeDomains,
      productionDomains,
    });

    const syncWorker = yield* Workers.Worker("SyncWorker", {
      main: syncWorkerEntry,
      workersDev: true,
      ...(syncDomain ? { domain: syncDomain } : {}),
      env: {
        PROJECT_SYNC: Workers.DurableObject("ProjectSyncDO", {
          className: "ProjectSyncDO",
          storage: "sqlite",
        }),
      },
    }).pipe(Alchemy.AdoptPolicy.adopt(true), Alchemy.RemovalPolicy.retain(stageTarget.kind === "production"));

    if (ctx.dev) {
      return {
        url: syncWorker.url,
        syncUrl: syncWorker.url,
        stage: stageTarget.stage,
      };
    }

    const syncReceipt = yield* VerifySyncWorker({ url: syncWorker.url });
    return {
      url: syncWorker.url,
      syncUrl: syncWorker.url,
      stage: stageTarget.stage,
      syncReceipt,
    };
  }),
);
