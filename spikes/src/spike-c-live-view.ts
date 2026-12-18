import { Buffer } from "node:buffer";

import { RunCloudDeviceProvider } from "@forge/devices";

import { requireKey, run, Spike } from "./lib";

const POLL_MS = 150;
const POLL_LIMIT = 40;

/**
 * Photo 0 spike C: the live view and its latency.
 *
 * The number measured here is an SDK round trip — how long a tap takes to change the screen. It is a
 * proxy: click-to-paint in a browser needs the managed Preview and a recorded walkthrough, which this
 * script cannot do on its own.
 */
async function main(): Promise<void> {
  requireKey("RUN_CLOUD_API_KEY");
  const devices = new RunCloudDeviceProvider();
  const spike = new Spike("spike C — live view");

  const session = await spike.step("create Android session", () =>
    devices.startDevice({ platform: "android", inactivityTimeout: "2m", hardTimeout: "10m" }),
  );
  if (!session) {
    spike.finish();
    throw new Error("no session to watch");
  }
  console.log(`session ${session.id}`);
  console.log("viewer URL is NOT printed (bearer secret); the app returns it from POST /api/session.");
  console.log("Start the page with: pnpm dev:web   then open http://localhost:3000");

  const before = await spike.step("baseline screenshot", () => devices.screenshot(session.id));

  if (before) {
    await spike.step("tap and wait for a visible change", async () => {
      const started = Date.now();
      await devices.tap(session.id, { x: 0.333, y: 0.986 }); // home
      for (let attempt = 0; attempt < POLL_LIMIT; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        const after = await devices.screenshot(session.id);
        if (Buffer.compare(Buffer.from(before), Buffer.from(after)) !== 0) {
          console.log(`  screen changed after ~${Date.now() - started} ms`);
          return;
        }
      }
      throw new Error(`no visible change within ${(POLL_MS * POLL_LIMIT) / 1000}s`);
    });
  }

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
    "\nThis is an SDK round trip, not click-to-paint. For the number the gate asks for, open the page with\n" +
      "the managed Preview, tap in the browser, and record the delay from the click to the visible response.",
  );
}

run(main);

