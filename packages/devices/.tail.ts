import { Client } from "@run-cloud/sdk";
const cloud = new Client();
const id = process.argv[2]!;
const r = await cloud.sandboxes.exec(id, "wc -l /tmp/build.log; tail -c 1200 /tmp/build.log; echo; cat /tmp/build.exit 2>/dev/null || echo '(no exit yet)'");
console.log(String(r.stdout ?? "").slice(-1400));
