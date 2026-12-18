import { RunCloudDeviceProvider } from "@forge/devices";

const globalForDevices = globalThis as unknown as { forgeDevices?: RunCloudDeviceProvider };

/**
 * One provider per server process, built on first use. run.cloud addresses sessions per platform, so
 * the instance that created a session has to be the one that drives or releases it — and the client
 * constructor needs RUN_CLOUD_API_KEY, which a build does not have.
 */
export function devices(): RunCloudDeviceProvider {
  return (globalForDevices.forgeDevices ??= new RunCloudDeviceProvider());
}

