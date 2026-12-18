// Vitest global setup: one container stack per run, removed at the end.
import { removeContainers, stackSettings, startContainers } from "./containers.ts";

export default async function setup(): Promise<() => Promise<void>> {
  const stack = stackSettings();
  try {
    await startContainers(stack);
  } catch (error) {
    await removeContainers(stack);
    throw error;
  }
  return () => removeContainers(stack);
}
