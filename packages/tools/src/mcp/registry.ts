import type { McpClient } from "./client";

/** The connectors an agent may use, keyed by connector name. */
export class McpConnectorRegistry {
  private readonly connectors = new Map<string, McpClient>();

  constructor(connectors: readonly McpClient[] = []) {
    for (const connector of connectors) this.add(connector);
  }

  add(connector: McpClient): void {
    if (this.connectors.has(connector.name)) {
      throw new Error(`connector is already registered: ${connector.name}`);
    }
    this.connectors.set(connector.name, connector);
  }

  get(name: string): McpClient | undefined {
    return this.connectors.get(name);
  }

  list(): McpClient[] {
    return [...this.connectors.values()];
  }

  get size(): number {
    return this.connectors.size;
  }

  async closeAll(): Promise<void> {
    await Promise.all(this.list().map((connector) => connector.close()));
  }
}
