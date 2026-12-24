// spec/app/index.md, "Story: Browse the workspace"
declare module "virtual:workspace" {
  export interface Page { title: string; name: string; styles: string; id: string; body: string }
  export interface Workspace { overview: Page; products: Record<string, Page> }
  const workspace: Workspace;
  export default workspace;
}

declare module "virtual:console-mode" {
  export const consoleEnabled: boolean;
  /* eslint-disable @typescript-eslint/consistent-type-imports -- Relative imports in an ambient module require import types. */
  export function loadDemo(): Promise<{
    App: typeof import("./App.tsx").App;
    restore: typeof import("./page.ts").restore;
  }>;
  /* eslint-enable @typescript-eslint/consistent-type-imports */
}
