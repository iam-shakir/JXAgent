import { z } from "zod";

import { builtinProvenance, messageOf, meteredSpendOf, toolError, toolOk } from "../results";
import { defineTool, type ToolDefinition } from "../types";

export interface ImageResponse {
  /** Where the image landed: a URL, a store id, or a stub reference. */
  assetRef: string;
  /** What this call cost. */
  spendUsd: number;
}

/** The pluggable image backend. Swapping it is how a real vendor gets wired in. */
export interface ImageProvider {
  readonly name: string;
  generate(prompt: string, options: { signal?: AbortSignal }): Promise<ImageResponse>;
}

/**
 * The default provider: deterministic, offline, no key. It reports a stand-in price so the
 * runtime's spend accounting and the approval gate on `spend` tools can be exercised in tests and
 * local runs without a vendor account.
 */
export class StubImageProvider implements ImageProvider {
  readonly name = "stub";
  constructor(private readonly pricePerImageUsd = 0.04) {}

  async generate(prompt: string): Promise<ImageResponse> {
    const slug = prompt
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
    return {
      assetRef: `stub://image/${slug === "" ? "image" : slug}`,
      spendUsd: this.pricePerImageUsd,
    };
  }
}

const ImageGenerateInput = z.object({
  prompt: z.string().min(3).max(1000).describe("What the image should show, in plain words."),
  size: z
    .enum(["square", "portrait", "landscape"])
    .optional()
    .describe("Aspect ratio. Defaults to square."),
});

export const imageGenerateTool: ToolDefinition = defineTool({
  name: "image_generate",
  description:
    "Generate one image from a text prompt and return a reference to it. This costs money per " +
    "call, so the user has to approve it first. Use it only when the user asked for an image.",
  permission: "spend",
  inputSchema: ImageGenerateInput,
  async invoke(args, ctx) {
    const provider = ctx.imageProvider ?? new StubImageProvider();
    const provenance = builtinProvenance("image_generate", `image:${provider.name}`);
    try {
      const response = await provider.generate(args.prompt, { signal: ctx.signal });
      const size = args.size ?? "square";
      return toolOk(
        `Generated a ${size} image for ${JSON.stringify(args.prompt)}: ${response.assetRef}`,
        provenance,
        response.spendUsd,
      );
    } catch (error) {
      return toolError(`image_generate failed: ${messageOf(error)}`, provenance, meteredSpendOf(error));
    }
  },
});
