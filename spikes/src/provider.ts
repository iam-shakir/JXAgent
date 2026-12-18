import type { BuildProviderName } from "@forge/build";

import { envOptional, requireKey } from "./lib";

/**
 * Which sandbox provider this run uses, and the key it needs. `SPIKE_BUILD_PROVIDER` overrides;
 * otherwise the provider follows whichever key the project actually has.
 */
export function resolveBuildProvider(): BuildProviderName {
  const requested = envOptional("SPIKE_BUILD_PROVIDER") as BuildProviderName | undefined;
  if (requested) {
    requireKey(
      requested === "e2b" ? "E2B_API_KEY" : requested === "runcloud" ? "RUN_CLOUD_API_KEY" : "DAYTONA_API_KEY",
    );
    return requested;
  }
  if (envOptional("E2B_API_KEY")) return "e2b";
  requireKey("DAYTONA_API_KEY");
  return "daytona";
}

