import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createDefaultTools, ToolRegistry } from "@forge/tools";

import { loadSamples } from "./loader";

/**
 * Every tool a sample grants must exist in the registry's real catalogue.
 *
 * The scenario harness mocks tools at the granted level, so a spec naming a tool the catalogue does
 * not have still passes every scenario while quietly losing that capability in production. This test
 * checks the grants against the real catalogue instead of the mocks. It caught `calendar_read`, which
 * no tool defines — the real name is `calendar_list_events`.
 */
describe("sample agent grants resolve against the real tool catalogue", () => {
  it("every granted tool exists, and at the permission the spec asks for", async () => {
    const catalogue = createDefaultTools();
    const registry = new ToolRegistry(catalogue);
    const names = new Set(catalogue.map((tool) => tool.name));

    const { agents } = await loadSamples();
    assert.ok(agents.length >= 5, `expected five sample agents, loaded ${agents.length}`);

    const problems: string[] = [];
    for (const agent of agents) {
      for (const grant of agent.spec.tools) {
        if (!names.has(grant.tool)) {
          problems.push(
            `${agent.spec.name} grants "${grant.tool}", which no tool defines ` +
              `(catalogue: ${[...names].sort().join(", ")})`,
          );
          continue;
        }
        if (!registry.resolve(grant)) {
          problems.push(
            `${agent.spec.name} grants "${grant.tool}" at "${grant.level}", below its own permission`,
          );
        }
      }
    }

    assert.deepEqual(problems, [], `unresolvable grants:\n${problems.join("\n")}`);
  });
});
