import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");

/** Minimal `.env` reader, so the spikes need no dependency beyond tsx. */
export function loadDotEnv(): void {
  const file = resolve(ROOT, ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const key = match[1];
    if (!key || process.env[key] !== undefined) continue;
    process.env[key] = (match[2] ?? "").replace(/^["']|["']$/g, "");
  }
}

/** Thrown when a spike cannot run at all; printed as "not possible, because ...". */
export class NotPossible extends Error {}

export function requireKey(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new NotPossible(`${name} is not set (copy .env.example to .env and fill it in)`);
  }
  return value;
}

export function envOptional(name: string): string | undefined {
  return process.env[name] || undefined;
}

interface Step {
  name: string;
  ms: number;
  ok: boolean;
  detail?: string;
}

/** Records the time each step took and keeps going when one fails, so a run is still useful. */
export class Spike {
  private readonly steps: Step[] = [];

  constructor(private readonly label: string) {}

  async step<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
    const started = Date.now();
    try {
      const value = await fn();
      this.steps.push({ name, ms: Date.now() - started, ok: true });
      return value;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.steps.push({ name, ms: Date.now() - started, ok: false, detail });
      console.error(`  FAIL ${name}: ${detail}`);
      return undefined;
    }
  }

  finish(): void {
    console.log(`\n${this.label} — timings`);
    for (const step of this.steps) {
      const mark = step.ok ? "ok  " : "fail";
      const ms = String(step.ms).padStart(8);
      console.log(`  ${mark} ${ms} ms  ${step.name}${step.detail ? ` -- ${step.detail}` : ""}`);
    }
    const failed = this.steps.filter((step) => !step.ok);
    console.log(`  ${this.steps.length - failed.length}/${this.steps.length} steps passed`);
  }
}

export function run(main: () => Promise<void>): void {
  loadDotEnv();
  main()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      if (error instanceof NotPossible) {
        console.log(`not possible, because ${error.message}`);
        process.exit(2);
      }
      console.error(error);
      process.exit(1);
    });
}

