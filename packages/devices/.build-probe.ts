import { Client } from "@run-cloud/sdk";

const cloud = new Client();
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${m}`);
const ENV =
  "mkdir -p /usr/share/man/man1; export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64; " +
  "export ANDROID_HOME=/opt/android-sdk; export PATH=$JAVA_HOME/bin:/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:$PATH; ";

let id: string | undefined;
async function run(label: string, cmd: string): Promise<number> {
  const t = Date.now();
  const r = await cloud.sandboxes.exec(id!, ENV + cmd);
  log(`${label}: ${Date.now() - t} ms, exit ${r.exitCode}`);
  const out = String(r.stdout ?? "").trim();
  if (out) console.log(out.split("\n").slice(-6).map((l) => `      ${l}`).join("\n"));
  return r.exitCode;
}

try {
  // The default lifetime is 300 s, which paused a sandbox mid-build; 0 removes the timer.
  const sb = await cloud.sandboxes.create({
    name: "forge-android-build",
    cpu: 4,
    memory: 8192,
    disk: 30,
    timeoutSeconds: 86400,
    idlePauseSeconds: 7200,
  });
  id = sb.id;
  await cloud.sandboxes.setTimeout(id, 0);
  log(`sandbox ${id} (${sb.milliCpu} milli-cpu, ${sb.memMb} MiB, lifetime removed)`);

  await run("apt + JDK", "apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openjdk-17-jdk-headless unzip curl >/dev/null 2>&1; java -version 2>&1 | head -1");
  await run("android cmdline-tools", "curl -sSL -o /tmp/ct.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip && mkdir -p /opt/android-sdk/cmdline-tools /tmp/ct && unzip -q /tmp/ct.zip -d /tmp/ct && mv /tmp/ct/cmdline-tools /opt/android-sdk/cmdline-tools/latest && echo tools-ok");
  await run("sdkmanager packages", "yes | sdkmanager --licenses >/dev/null 2>&1; sdkmanager 'platform-tools' 'platforms;android-35' 'build-tools;35.0.0' >/dev/null 2>&1; echo sdk-ok");
  await run("expo scaffold", "cd /tmp && npx --yes create-expo-app@latest sample-expo --template blank-typescript --no-install >/dev/null 2>&1 && cd sample-expo && npm install --no-audit --no-fund >/dev/null 2>&1 && npx expo prebuild --platform android --no-install >/dev/null 2>&1 && echo prebuilt");

  const snapStarted = Date.now();
  try {
    const snap = await cloud.snapshots.create({ sandboxId: id, name: `forge-android-sdk-${Date.now()}` });
    log(`snapshot of the prepared sandbox: ${Date.now() - snapStarted} ms -> ${JSON.stringify(snap).slice(0, 200)}`);
  } catch (e) {
    log(`snapshot failed: ${Date.now() - snapStarted} ms: ${e instanceof Error ? e.message : String(e)}`);
  }

  const started = Date.now();
  await run("gradle detached", "cd /tmp/sample-expo/android && rm -f /tmp/build.exit && nohup ./gradlew assembleDebug --no-daemon > /tmp/build.log 2>&1 & sleep 2; echo detached");
  for (let i = 1; i <= 40; i += 1) {
    await new Promise((r) => setTimeout(r, 20_000));
    await cloud.sandboxes.setTimeout(id, 0).catch(() => undefined);
    const r = await cloud.sandboxes.exec(id, "cat /tmp/build.exit 2>/dev/null; echo '|'; tail -c 200 /tmp/build.log");
    const text = String(r.stdout ?? "");
    const exitLine = text.split("|")[0]?.trim();
    if (exitLine && /^\d+$/.test(exitLine)) {
      const secs = Math.round((Date.now() - started) / 1000);
      log(`GRADLE FINISHED in ${secs} s, exit ${exitLine}`);
      console.log(text.slice(-500));
      await run("apk", "ls -l /tmp/sample-expo/android/app/build/outputs/apk/debug/ 2>&1; stat -c '%s bytes' /tmp/sample-expo/android/app/build/outputs/apk/debug/app-debug.apk 2>&1");
      break;
    }
    if (i % 5 === 0) log(`poll ${i}: still building (${Math.round((Date.now() - started) / 1000)} s)`);
  }
} catch (e) {
  log(`FAILED: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  if (id) { try { await cloud.sandboxes.destroy(id); log("destroyed"); } catch (e) { log(`destroy failed: ${e}`); } }
}
