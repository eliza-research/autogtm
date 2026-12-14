// spec/engine/index.md, "Story: Produce and track marketing videos"
import { nativeProject, readVideo } from "./effectcraft-format.ts";
import { exportMovie } from "./effectcraft-render.ts";
import { type brief, compose, edit } from "./effectcraft-scene.ts";
import { parse, requireThat } from "./ledger.ts";

export type VideoBrief = typeof brief.Type;
export type VideoEdit = { project: VideoProject; changes: typeof edit.Type["changes"] };
export type VideoProject = ReturnType<typeof nativeProject>;
export type VideoRender = Awaited<ReturnType<typeof exportMovie>>;

export function makeVideo(value: unknown): VideoProject {
  return nativeProject(compose(value));
}

export function editVideo(value: unknown): VideoProject {
  const { project, changes } = parse(edit, value);
  requireThat(Object.keys(changes).length > 0, "Specify video changes");
  const { input } = readVideo(project);
  return makeVideo({
    ...input, ...changes,
    colors: { ...input.colors, ...changes.colors },
    keyframes: { ...input.keyframes, ...changes.keyframes },
  });
}

export async function renderVideo(value: unknown, output: string, root = "."): Promise<VideoRender> {
  return exportMovie(readVideo(value), output, root);
}
