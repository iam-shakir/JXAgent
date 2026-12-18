import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { ToolRegistry } from "./registry";
import { MeteredProviderError } from "./results";
import { imageGenerateTool, StubImageProvider, type ImageProvider } from "./tools/image-generate";
import { StubSearchProvider, webSearchTool } from "./tools/web-search";
import { defineTool, type ToolContext } from "./types";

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

  it("still reports what a failed call cost when the provider was billed for it", async () => {
    const billed: ImageProvider = {
      name: "billed",
      async generate() {
        throw new MeteredProviderError("render failed after the vendor charged for it", 0.04);
      },
    };
    const result = await registry.run("image_generate", { prompt: "a cat" }, { ...ctx(), imageProvider: billed });
    assert.equal(result.isError, true);
    assert.equal(result.spendUsd, 0.04, "a metered failure must not lose the charge");
    assert.match(result.content, /image_generate failed: render failed after the vendor charged for it/);
  });

  it("keeps the charge when an unexpected throw escapes a spend tool", async () => {
    const untidy = defineTool({
      name: "untidy_spend",
      description: "Throws a metered failure straight out of invoke, to prove the registry keeps the charge.",
      permission: "spend",
      inputSchema: imageGenerateTool.inputSchema,
      async invoke(): Promise<never> {
        throw new MeteredProviderError("transport dropped after billing", 0.31);
      },
    });
    const result = await new ToolRegistry([untidy]).run("untidy_spend", { prompt: "a cat" }, ctx());
    assert.equal(result.isError, true);
    assert.equal(result.spendUsd, 0.31);
  });

  it("never invents a charge for an ordinary failure on a spend tool", async () => {
    const noisy = defineTool({
      name: "noisy_spend",
      description: "Throws a plain error, which must not turn into a charge.",
      permission: "spend",
      inputSchema: imageGenerateTool.inputSchema,
      async invoke(): Promise<never> {
        throw new Error("bad request, never reached the vendor");
      },
    });
    const result = await new ToolRegistry([noisy]).run("noisy_spend", { prompt: "a cat" }, ctx());
    assert.equal(result.isError, true);
    assert.equal(result.spendUsd, undefined);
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

  it("reports the charge when a paid search fails after being billed", async () => {
    const result = await searchRegistry.run(
      "web_search",
      { query: "paid query" },
      {
        ...ctx(),
        searchProvider: {
          name: "paid",
          async search() {
            throw new MeteredProviderError("upstream 502 after the query was billed", 0.012);
          },
        },
      },
    );
    assert.equal(result.isError, true);
    assert.equal(result.spendUsd, 0.012);
    assert.equal(result.provenance.origin, "search:paid");
  });
});
