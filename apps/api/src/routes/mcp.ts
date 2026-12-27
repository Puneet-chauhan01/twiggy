import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Database } from "@twiggy/database";
import { createTwiggyMcpServer } from "../mcp/server.js";
import { createRequireAuth } from "../plugins/auth.js";

/**
 * Remote Streamable HTTP MCP endpoint at /mcp.
 * Uses stateless per-request transport bound strictly to the authenticated user
 * from `Authorization: Bearer <token>`, eliminating any possibility of cross-user
 * session leakage.
 */
export async function mcpRoutes(app: FastifyInstance, options: { db: Database }) {
  const requireAuth = createRequireAuth(options.db);

  const handleMcpRequest = async (request: FastifyRequest, reply: FastifyReply) => {
    const authUser = request.authUser!;
    const server = createTwiggyMcpServer({
      db: options.db,
      userId: authUser.id,
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    reply.hijack();
    reply.raw.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch {
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { "Content-Type": "application/json" });
        reply.raw.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: "Internal MCP server error",
            },
            id: null,
          })
        );
      }
    }
  };

  app.post("/mcp", { preHandler: requireAuth }, handleMcpRequest);
  app.get("/mcp", { preHandler: requireAuth }, handleMcpRequest);
  app.delete("/mcp", { preHandler: requireAuth }, handleMcpRequest);
}
