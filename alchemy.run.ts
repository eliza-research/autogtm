import fs from "node:fs";
import path from "node:path";
import * as Cloudflare from "@alchemy.run/cloudflare/Providers";
import * as R2 from "@alchemy.run/cloudflare/R2";
import * as Workers from "@alchemy.run/cloudflare/Workers";
import * as Alchemy from "alchemy";
import type { State } from "alchemy/State/State";
import * as Effect from "effect/Effect";
import {
  assertStageGuard,
  hashAssetDirectory,
  resolveAlchemyStateLayer,
  resolveStage,
  verifyDeploymentEndpoints,
} from "vibestack/alchemy";

const appDir = path.resolve(import.meta.dirname, "apps/app");
const distDir = path.join(appDir, "dist");
const syncWorkerEntry = path.resolve(import.meta.dirname, "apps/sync-worker/src/index.ts");

const VerifyApp = Alchemy.Action(
  "VerifyApp",
  (input: { readonly url: string | undefined; readonly assetHash: string }) =>
    Effect.tryPromise(async () => {
      if (!input.url) throw new Error("Deployed app worker did not return a URL");
      return verifyDeploymentEndpoints(
        input.url,
        [{ path: "/", expectedStatus: 200, bodyIncludes: ['id="root"'] }],
        { assetHash: input.assetHash },
      );
    }),
);

const VerifySyncWorker = Alchemy.Action(
  "VerifySyncWorker",
  (input: { readonly url: string | undefined }) =>
    Effect.tryPromise(async () => {
      if (!input.url) throw new Error("Deployed sync worker did not return a URL");
      return verifyDeploymentEndpoints(input.url, [
        {
          path: "/health",
          expectedStatus: 200,
          expectJson: (parsed) =>
            typeof parsed === "object" &&
            parsed !== null &&
            "ok" in parsed &&
            parsed.ok === true &&
            "service" in parsed &&
            parsed.service === "autogtm-sync" &&
            "version" in parsed &&
            parsed.version === 2,
        },
      ]);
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
    const appDomain = stageTarget.kind === "production" ? process.env.APP_DOMAIN : undefined;
    const syncDomain = stageTarget.kind === "production" ? process.env.SYNC_DOMAIN : undefined;
    const activeDomains = [
      ...(appDomain ? [appDomain] : []),
      ...(syncDomain ? [syncDomain] : []),
    ];
    const productionDomains = [
      ...(process.env.APP_DOMAIN ? [process.env.APP_DOMAIN] : []),
      ...(process.env.SYNC_DOMAIN ? [process.env.SYNC_DOMAIN] : ["autogtm.xyz"]),
    ];
    assertStageGuard(stageTarget, {
      domains: activeDomains,
      productionDomains,
    });

    const blobs = yield* R2.Bucket("AutoGtmBlobs").pipe(
      Alchemy.AdoptPolicy.adopt(true),
      Alchemy.RemovalPolicy.retain(),
    );

    const syncWorker = yield* Workers.Worker("SyncWorker", {
      main: syncWorkerEntry,
      workersDev: true,
      ...(syncDomain ? { domain: syncDomain } : {}),
      env: {
        PROJECT_SYNC: Workers.DurableObject("ProjectSyncDO", {
          className: "ProjectSyncDO",
          storage: "sqlite",
        }),
        AUTOGTM_BLOBS: blobs,
      },
    }).pipe(Alchemy.AdoptPolicy.adopt(true));

    const usePrebuilt =
      !ctx.dev &&
      process.env.VIBESTACK_PREBUILT === "1" &&
      fs.existsSync(path.join(distDir, "index.html"));

    if (usePrebuilt) {
      const assets = hashAssetDirectory(distDir);
      const app = yield* Workers.Worker("App", {
        assets: {
          directory: assets.directory,
          hash: assets.hash,
          notFoundHandling: "single-page-application",
        },
        workersDev: true,
        ...(appDomain ? { domain: appDomain } : {}),
      }).pipe(Alchemy.AdoptPolicy.adopt(true));
      const receipt = yield* VerifyApp({ url: app.url, assetHash: assets.hash });
      const syncReceipt = yield* VerifySyncWorker({ url: syncWorker.url });
      return {
        url: app.url,
        syncUrl: syncWorker.url,
        stage: stageTarget.stage,
        assetHash: assets.hash,
        receipt,
        syncReceipt,
      };
    }

    const Website = yield* Effect.promise(() => import("@alchemy.run/cloudflare/Website"));
    const app = yield* Website.Vite("App", {
      rootDir: appDir,
      assets: { notFoundHandling: "single-page-application" },
      workersDev: true,
      ...(appDomain ? { domain: appDomain } : {}),
    }).pipe(Alchemy.AdoptPolicy.adopt(true));
    if (ctx.dev) {
      return { url: app.url, syncUrl: syncWorker.url, stage: stageTarget.stage };
    }
    const assetHash = fs.existsSync(path.join(distDir, "index.html"))
      ? hashAssetDirectory(distDir).hash
      : stageTarget.stage;
    const receipt = yield* VerifyApp({ url: app.url, assetHash });
    const syncReceipt = yield* VerifySyncWorker({ url: syncWorker.url });
    return {
      url: app.url,
      syncUrl: syncWorker.url,
      stage: stageTarget.stage,
      assetHash,
      receipt,
      syncReceipt,
    };
  }),
);
