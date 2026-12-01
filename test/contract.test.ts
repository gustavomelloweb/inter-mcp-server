/**
 * Contrato que TODA tool do servidor cumpre, inspecionado pelo que o cliente vê (listTools).
 * Genérico: continua valendo depois da Wave 1, com as tools reais. Não remova.
 */
import { afterEach, describe, expect, it } from "vitest";
import { SERVICE_NAME } from "../src/constants.js";
import { type Harness, connect, json } from "./helpers.js";

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

interface ListedTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { properties?: Record<string, unknown> };
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

async function toolsAt(level: string): Promise<ListedTool[]> {
  harness = await connect(() => json(404, {}), { WRITE_LEVEL: level });
  const { tools } = await harness.client.listTools();
  return tools;
}

describe("contrato das tools", () => {
  it("toda tool: prefixo do serviço, título, descrição útil e annotations", async () => {
    for (const tool of await toolsAt("high")) {
      expect(tool.name, tool.name).toMatch(new RegExp(`^${SERVICE_NAME}_[a-z0-9_]+$`));
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.description?.length ?? 0, tool.name).toBeGreaterThan(30);
      expect(tool.annotations, tool.name).toBeDefined();
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe("boolean");
    }
  });

  it("WRITE_LEVEL=none expõe só tools de leitura", async () => {
    for (const tool of await toolsAt("none")) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
  });

  it("toda tool destrutiva (R2/R3) passa pelo fluxo de confirmação (aceita confirmation_token)", async () => {
    for (const tool of await toolsAt("high")) {
      if (tool.annotations?.destructiveHint) {
        expect(Object.keys(tool.inputSchema.properties ?? {}), tool.name).toContain("confirmation_token");
      }
    }
  });

  it("nenhuma tool de leitura é marcada como destrutiva", async () => {
    for (const tool of await toolsAt("high")) {
      if (tool.annotations?.readOnlyHint) expect(tool.annotations.destructiveHint, tool.name).not.toBe(true);
    }
  });
});
