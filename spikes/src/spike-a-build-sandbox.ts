import { ANDROID_ENV, ANDROID_TOOLCHAIN_SETUP, createBuildProvider } from "@forge/build";

import { envOptional, run, Spike } from "./lib";
import { resolveBuildProvider } from "./provider";

/** Photo 0 spike A: drive a build sandbox from code and build an Expo Android APK in it. */
const BUILD_TIMEOUT_MS = 30 * 60 * 1000;
const EXPO_APP = "sample-expo";

async function main(): Promise<void> {
  const provider = resolveBuildProvider();

  const spike = new Spike(`spike A — build sandbox (${provider})`);
  const build = createBuildProvider(provider);

  // A Gradle daemon died at 4 cores / 8192 MiB during native linking, so the defaults here are
  // deliberately roomier than a device-preview machine.
  const sandbox = await build.createSandbox({
    timeoutMs: BUILD_TIMEOUT_MS,
    cpu: Number(envOptional("SPIKE_SANDBOX_CPU") ?? 8),
    memoryMb: Number(envOptional("SPIKE_SANDBOX_MEMORY_MB") ?? 16384),
    diskGb: Number(envOptional("SPIKE_SANDBOX_DISK_GB") ?? 40),
  });
  console.log(`sandbox ${sandbox.id} via ${provider}`);

  await spike.step("environment probe", async () => {
    const result = await build.exec(
      sandbox.id,
      "node --version; java -version 2>&1 | head -1; echo ANDROID_HOME=$ANDROID_HOME",
    );
    console.log(
      result.stdout
        .trim()
        .split("\n")
        .map((line) => `  ${line}`)
        .join("\n") || `  exit ${result.exitCode}`,
    );
  });

  await spike.step("write and read a file", async () => {
    // Deliberately not /tmp: a run.cloud snapshot did not carry /tmp across a restore.
    await build.writeFile(sandbox.id, "/root/forge-probe.txt", "forge\n");
    const back = await build.readFile(sandbox.id, "/root/forge-probe.txt");
    if (back.trim() !== "forge") throw new Error(`read back ${JSON.stringify(back)}`);
  });

  const snapshot = await spike.step("snapshot", () => build.snapshot(sandbox.id));
  if (snapshot) {
    const restored = await spike.step("restore snapshot into a new sandbox", () =>
      build.restore(snapshot.id),
    );
    if (restored) {
      await spike.step("restored sandbox kept the file", async () => {
        const back = await build.readFile(restored.id, "/root/forge-probe.txt");
        if (back.trim() !== "forge") throw new Error("snapshot did not restore the file");
      });
      await spike.step("destroy restored sandbox", () => build.destroy(restored.id));
    }
  }

  await spike.step("android toolchain install", async () => {
    const result = await build.execLong(sandbox.id, ANDROID_TOOLCHAIN_SETUP, { timeoutMs: 15 * 60 * 1000 });
    if (result.exitCode !== 0) {
      throw new Error(`exit ${result.exitCode}: ${(result.stdout + result.stderr).slice(-400)}`);
    }
  });

  await spike.step("expo scaffold and prebuild", async () => {
    const script =
      `rm -rf /tmp/${EXPO_APP} && cd /tmp && ` +
      `npx --yes create-expo-app@latest ${EXPO_APP} --template blank-typescript --no-install && ` +
      `cd /tmp/${EXPO_APP} && npm install --no-audit --no-fund && ` +
      `npx expo prebuild --platform android --no-install`;
    const result = await build.execLong(sandbox.id, ANDROID_ENV + script, { timeoutMs: 20 * 60 * 1000 });
    if (result.exitCode !== 0) {
      throw new Error(`exit ${result.exitCode}: ${(result.stdout + result.stderr).slice(-400)}`);
    }
  });

  await spike.step("build a sample Expo Android APK", async () => {
    const gradle = `cd /tmp/${EXPO_APP}/android && ./gradlew assembleDebug --no-daemon --max-workers=2`;
    const result = await build.execLong(sandbox.id, ANDROID_ENV + gradle, { timeoutMs: BUILD_TIMEOUT_MS });
    if (result.exitCode !== 0) {
      throw new Error(`exit ${result.exitCode}: ${(result.stdout + result.stderr).slice(-600)}`);
    }
    console.log(result.stdout.trim().split("\n").slice(-4).map((line) => `  ${line}`).join("\n"));
  });

  await spike.step("report the APK", async () => {
    const apk = `/tmp/${EXPO_APP}/android/app/build/outputs/apk/debug/app-debug.apk`;
    const result = await build.exec(sandbox.id, `ls -l ${apk}; stat -c '%s' ${apk}`);
    console.log(result.stdout.trim().split("\n").map((line) => `  ${line}`).join("\n"));
    if (!/app-debug\.apk/.test(result.stdout)) throw new Error("no APK at the expected path");
  });

  await spike.step("destroy sandbox", () => build.destroy(sandbox.id));

  spike.finish();
  console.log(
    "\nCost: not measured by the script. Read the provider's price page for sandbox minutes and multiply\n" +
      "by the create-to-destroy duration above; record the figure in DECISIONS.md (OQ-8).",
  );
}

run(main);

