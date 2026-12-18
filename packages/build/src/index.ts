import { DaytonaBuildProvider } from "./daytona";
import { E2bBuildProvider, E2B_ANDROID_TEMPLATE } from "./e2b";
import { RunCloudBuildProvider } from "./runcloud";
import type { BuildProvider, BuildProviderName } from "./types";

export { E2bBuildProvider, E2B_ANDROID_TEMPLATE } from "./e2b";
export { DaytonaBuildProvider } from "./daytona";
export { RunCloudBuildProvider, ANDROID_ENV, ANDROID_TOOLCHAIN_SETUP } from "./runcloud";
export * from "./types";

/**
 * Picks a provider from the key that is actually present, so a spike runs with whichever sandbox
 * account the project has. An explicit name always wins.
 */
export function createBuildProvider(name?: BuildProviderName): BuildProvider {
  const chosen = name ?? (process.env.E2B_API_KEY ? "e2b" : "daytona");
  if (chosen === "e2b") return new E2bBuildProvider();
  if (chosen === "runcloud") return new RunCloudBuildProvider();
  return new DaytonaBuildProvider();
}

