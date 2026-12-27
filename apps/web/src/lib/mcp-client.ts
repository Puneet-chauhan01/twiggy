import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface ToolTraceEntry {
  id: string;
  tool: string;
  inputSummary: string;
  outputSummary: string;
  success: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpSession {
  listTools: () => Promise<McpToolDefinition[]>;
  callTool: (
    toolName: string,
    args: Record<string, unknown>
  ) => Promise<{ isError: boolean; data: unknown }>;
  close: () => Promise<void>;
}

/**
 * Opens a single authenticated Streamable HTTP MCP session bound strictly to
 * one user's bearer token. Reuse this session within a single agent turn and
 * always close it in a `finally` block. Never share across users.
 */
export async function createMcpSession(token: string): Promise<McpSession> {
  const mcpUrl = new URL(`${API_URL}/mcp`);
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  const client = new Client({
    name: "twiggy-genie-web",
    version: "0.1.0",
  });

  await client.connect(transport);

  return {
    listTools: async () => {
      const res = await client.listTools();
      return res.tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        inputSchema: (t.inputSchema ?? { type: "object", properties: {} }) as Record<
          string,
          unknown
        >,
      }));
    },
    callTool: async (toolName, args) => {
      const result = await client.callTool({
        name: toolName,
        arguments: args,
      });

      const contentArray = Array.isArray(result.content) ? result.content : [];
      const textBlock = contentArray.find(
        (c): c is { type: "text"; text: string } =>
          typeof c === "object" && c !== null && "type" in c && c.type === "text"
      );

      const parsed = textBlock ? JSON.parse(textBlock.text) : result;
      return {
        isError: Boolean(result.isError),
        data: parsed,
      };
    },
    close: async () => {
      await client.close().catch(() => {});
    },
  };
}

export async function listTwiggyMcpTools(token: string): Promise<McpToolDefinition[]> {
  const session = await createMcpSession(token);
  try {
    return await session.listTools();
  } finally {
    await session.close();
  }
}

export async function callTwiggyMcpTool(
  token: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<{ isError: boolean; data: unknown }> {
  const session = await createMcpSession(token);
  try {
    return await session.callTool(toolName, args);
  } finally {
    await session.close();
  }
}
