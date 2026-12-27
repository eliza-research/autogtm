export async function wait(ms: number): Promise<void> {
  const { runPromise, sleep } = await import("effect/Effect");
  await runPromise(sleep(ms));
}
