import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { ToolRegistry } from "./registry";
import { imageGenerateTool, StubImageProvider, type ImageProvider } from "./tools/image-generate";
import { StubSearchProvider, webSearchTool } from "./tools/web-search";
import type { ToolContext } from "./types";

let workspace: string;
const registry = new ToolRegistry([imageGenerateTool]);
const ctx = (): ToolContext => ({ agentWorkspaceDir: workspace });

before(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), "forge-tools-spend-"));
});

after(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("image_generate (spend)", () => {
  it("is a spend tool, so a write grant cannot reach it", () => {
    const tool = registry.get("image_generate");
    assert.equal(tool?.permission, "spend");
    assert.equal(registry.resolve({ tool: "image_generate", level: "write" }), undefined);
    assert.equal(registry.resolve({ tool: "image_generate", level: "spend" })?.name, "image_generate");
  });

  it("reports what the call spent", async () => {
    const result = await registry.run("image_generate", { prompt: "a red bicycle" }, ctx());
    assert.equal(result.isError, undefined);
    assert.equal(result.spendUsd, 0.04);
    assert.ok((result.spendUsd ?? 0) > 0);
    assert.match(result.content, /Generated a square image for "a red bicycle": stub:\/\/image\/a-red-bicycle/);
    assert.deepEqual(result.provenance, { tool: "image_generate", kind: "builtin", origin: "image:stub" });
  });

  it("reports the price of an injected provider", async () => {
    const provider: ImageProvider = {
      name: "vendor",
      async generate() {
        return { assetRef: "https://cdn.example.invalid/1.png", spendUsd: 0.19 };
      },
    };
    const result = await registry.run("image_generate", { prompt: "a cat", size: "landscape" }, { ...ctx(), imageProvider: provider });
    assert.equal(result.spendUsd, 0.19);
    assert.match(result.content, /Generated a landscape image/);
    assert.match(result.content, /https:\/\/cdn\.example\.invalid\/1\.png/);
  });

  it("reports no spend when the provider fails", async () => {
    const failing: ImageProvider = {
      name: "failing",
      async generate() {
        throw new Error("quota exhausted");
      },
    };
    const result = await registry.run("image_generate", { prompt: "a cat" }, { ...ctx(), imageProvider: failing });
    assert.equal(result.isError, true);
    assert.equal(result.spendUsd, undefined);
    assert.match(result.content, /image_generate failed: quota exhausted/);
  });

  it("uses a stand-in price by default so the budget path can be exercised offline", async () => {
    const custom = new StubImageProvider(0.25);
    const result = await custom.generate("x");
    assert.equal(result.spendUsd, 0.25);
  });
});

describe("web_search spend reporting", () => {
  const searchRegistry = new ToolRegistry([webSearchTool]);

  it("passes a paid provider's cost through as spendUsd", async () => {
    const result = await searchRegistry.run(
      "web_search",
      { query: "paid query" },
      { ...ctx(), searchProvider: new StubSearchProvider({ spendUsd: 0.012 }) },
    );
    assert.equal(result.isError, undefined);
    assert.equal(result.spendUsd, 0.012);
  });

  it("reports no spend for the free stub", async () => {
    const result = await searchRegistry.run("web_search", { query: "free query" }, ctx());
    assert.equal(result.spendUsd, undefined);
  });
});
