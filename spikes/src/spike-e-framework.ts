import { createBuildProvider } from "@forge/build";

import { run, Spike } from "./lib";
import { resolveBuildProvider } from "./provider";

/** Photo 0 spike E: Expo versus Flutter, by build time, output size, and what breaks first. */
const BUILD_TIMEOUT_MS = 40 * 60 * 1000;

async function main(): Promise<void> {
  const provider = resolveBuildProvider();

  const spike = new Spike(`spike E — Expo vs Flutter (${provider})`);
  const build = createBuildProvider(provider);
  const sandbox = await build.createSandbox({ timeoutMs: BUILD_TIMEOUT_MS });
  console.log(`sandbox ${sandbox.id} via ${provider}`);

  await spike.step("Expo hello-world debug APK", async () => {
    const script = [
      "cd /tmp && npx --yes create-expo-app@latest expo-hello --template blank-typescript --no-install",
      "cd /tmp/expo-hello && npm install --no-audit --no-fund",
      "cd /tmp/expo-hello && npx expo prebuild --platform android --no-install",
      "cd /tmp/expo-hello/android && ./gradlew assembleDebug --no-daemon",
      "stat -c '%s %n' /tmp/expo-hello/android/app/build/outputs/apk/debug/app-debug.apk",
    ].join(" && ");
    const result = await build.exec(sandbox.id, script, { timeoutMs: BUILD_TIMEOUT_MS });
    if (result.exitCode !== 0) {
      throw new Error(`exit ${result.exitCode}: ${(result.stdout + result.stderr).slice(-300)}`);
    }
    console.log(`  ${result.stdout.trim().split("\n").pop()}`);
  });

  await spike.step("Flutter hello-world debug APK", async () => {
    const script = [
      "command -v flutter || (git clone --depth 1 https://github.com/flutter/flutter.git -b stable /tmp/flutter && export PATH=$PATH:/tmp/flutter/bin)",
      "export PATH=$PATH:/tmp/flutter/bin",
      "flutter --version",
      "cd /tmp && flutter create --platforms=android flutter_hello",
      "cd /tmp/flutter_hello && flutter build apk --debug",
      "stat -c '%s %n' /tmp/flutter_hello/build/app/outputs/flutter-apk/app-debug.apk",
    ].join(" && ");
    const result = await build.exec(sandbox.id, script, { timeoutMs: BUILD_TIMEOUT_MS });
    if (result.exitCode !== 0) {
      throw new Error(`exit ${result.exitCode}: ${(result.stdout + result.stderr).slice(-300)}`);
    }
    console.log(`  ${result.stdout.trim().split("\n").pop()}`);
  });

  await spike.step("destroy sandbox", () => build.destroy(sandbox.id));

  spike.finish();
  console.log(
    "\nStill missing from this spike: how often an LLM-written version of each framework builds first\n" +
      "time (five variations each). That needs the builder model, so it is deferred; record it in\n" +
      "OPEN_QUESTIONS.md rather than guessing.",
  );
}

run(main);

