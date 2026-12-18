import { readFile } from "node:fs/promises";

import { RunCloudDeviceProvider } from "@forge/devices";

import { envOptional, requireKey, run, Spike } from "./lib";

/** Photo 0 spike B: control an Android emulator from code — screenshot, tap, type, logs, a11y tree. */
async function main(): Promise<void> {
  requireKey("RUN_CLOUD_API_KEY");
  const devices = new RunCloudDeviceProvider();
  const spike = new Spike("spike B — Android device control");
  const apkPath = envOptional("SPIKE_APK");

  let assetId: string | undefined;
  if (apkPath) {
    assetId = await spike.step("upload APK as an asset", async () => {
      const bytes = await readFile(apkPath);
      const asset = await devices.uploadAsset(
        new Blob([bytes], { type: "application/vnd.android.package-archive" }),
        { name: "spike-apk", filename: apkPath.split("/").pop() },
      );
      return asset.id;
    });
  } else {
    console.log("SPIKE_APK is not set, so nothing is installed; the session drives the stock launcher.");
  }

  const session = await spike.step("create Android session", () =>
    devices.startDevice({
      platform: "android",
      ...(assetId ? { installAssets: [assetId] } : {}),
      inactivityTimeout: "2m",
      hardTimeout: "15m",
    }),
  );
  if (!session) {
    spike.finish();
    throw new Error("no session to drive");
  }
  // The viewer URL is a bearer secret, so print only whether we got one.
  console.log(`session ${session.id}; viewer URL present: ${Boolean(session.viewerUrl)} (not printed)`);

  await spike.step("screenshot", async () => {
    const png = await devices.screenshot(session.id);
    console.log(`  png bytes: ${png.byteLength}`);
  });
  await spike.step("tap center", () => devices.tap(session.id, { x: 0.5, y: 0.5 }));
  await spike.step("tap the home button", () => devices.tap(session.id, { x: 0.333, y: 0.986 }));
  await spike.step("typeText", () => devices.typeText(session.id, "forge"));
  await spike.step("logs", async () => {
    const entries = await devices.logs(session.id, { tail: 50 });
    console.log(`  log entries: ${entries.length}`);
  });
  await spike.step("accessibilityTree", async () => {
    const tree = await devices.accessibilityTree(session.id);
    console.log(`  tree size: ${JSON.stringify(tree).length} chars`);
  });
  await spike.step("release session and read the bill", async () => {
    const metering = await devices.stop(session.id);
    console.log(
      metering
        ? `  billed ${metering.billedSeconds}s, ${metering.totalUsd ?? "no total"} ${metering.currency} (${metering.status})`
        : "  no metering reported",
    );
  });

  spike.finish();
  console.log(
    "\nWatch the timings: a screenshot over ~1s or a tap over ~2s makes the Phase 2 self-test loop impractical.\n" +
      "Confirm each tap landed on its intended target before trusting the coordinate model.",
  );
}

run(main);

