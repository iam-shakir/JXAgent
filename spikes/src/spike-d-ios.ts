import { RunCloudDeviceProvider } from "@forge/devices";

import { envOptional, requireKey, run, Spike } from "./lib";

/** Photo 0 spike D: an iOS simulator session, a remote Xcode build, and a JavaScript-only rebundle. */
async function main(): Promise<void> {
  requireKey("RUN_CLOUD_API_KEY");
  const devices = new RunCloudDeviceProvider();
  const spike = new Spike("spike D — iOS");
  const project = envOptional("SPIKE_IOS_PROJECT");

  const session = await spike.step("start iOS simulator", () =>
    devices.startDevice({ platform: "ios", inactivityTimeout: "2m", hardTimeout: "20m" }),
  );
  if (!session) {
    spike.finish();
    throw new Error("no simulator session");
  }
  console.log(`session ${session.id}`);

  await spike.step("screenshot", async () => {
    const png = await devices.screenshot(session.id);
    console.log(`  png bytes: ${png.byteLength}`);
  });
  await spike.step("accessibilityTree", () => devices.accessibilityTree(session.id));
  await spike.step("logs", async () => {
    const entries = await devices.logs(session.id, { tail: 50 });
    console.log(`  log entries: ${entries.length}`);
  });

  if (project) {
    const build = await spike.step("remote Xcode build", () =>
      devices.buildIos({
        sourcePath: project,
        scheme: envOptional("SPIKE_IOS_SCHEME"),
        expoAppDir: envOptional("SPIKE_IOS_APP_DIR"),
        wait: true,
        timeoutSeconds: 1800,
        idempotencyKey: `spike-d-build-${Date.now()}`,
      }),
    );
    if (build) {
      console.log(
        `  build ${build.id} status ${build.status} artifact ${build.artifactAssetId ?? "none"}` +
          `${build.artifactFilename ? ` (${build.artifactFilename}, ${build.artifactBytes ?? "?"} bytes)` : ""}` +
          `${build.failureReason ? ` failure: ${build.failureReason}` : ""}`,
      );
      if (build.status !== "succeeded") {
        console.log("  the build did not succeed, so the rebundle step is skipped");
      }
    }
    if (build?.status === "succeeded") {
      await spike.step("rebundle (JavaScript-only change)", () =>
        devices.buildIos({
          sourcePath: project,
          rebundleFromBuildId: build.id,
          expoAppDir: envOptional("SPIKE_IOS_APP_DIR"),
          wait: true,
          idempotencyKey: `spike-d-rebundle-${Date.now()}`,
        }),
      );
    }
  } else {
    console.log(
      "not possible, because SPIKE_IOS_PROJECT is not set: the Xcode build and rebundle steps need a\n" +
        "project path. Generate one with spike A, or point this at any Expo project.",
    );
  }

  await spike.step("release simulator and read the bill", async () => {
    const metering = await devices.stop(session.id);
    console.log(
      metering
        ? `  billed ${metering.billedSeconds}s, ${metering.totalUsd ?? "no total"} ${metering.currency} (${metering.status})`
        : "  no metering reported",
    );
  });
  spike.finish();
  console.log(
    "\nRecord what is not supported (a native change that rebundle cannot carry, App Store signing steps)\n" +
      "in OPEN_QUESTIONS.md rather than leaving it implicit.",
  );
}

run(main);

