import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { inArray } from "drizzle-orm";
import { createDatabase, orders, users } from "@twiggy/database";
import { buildApp } from "../app-factory.js";
import { loadEnv, loadRootEnvIfNeeded } from "../config/env.js";

loadRootEnvIfNeeded();

const REQUESTS = [
  "Find biryani under ₹300.",
  "Something like butter chicken but vegetarian.",
  "Bhai kuch kam teekha paneer chahiye.",
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  const llmBaseUrl = (process.env.LLM_BASE_URL ?? "https://api.groq.com/openai/v1").replace(
    /\/+$/,
    ""
  );
  const model = process.env.LLM_MODEL ?? "openai/gpt-oss-120b";

  if (!databaseUrl || !apiKey) {
    throw new Error("DATABASE_URL and LLM_API_KEY must be set in root .env");
  }

  const connection = createDatabase(databaseUrl);
  const env = loadEnv({
    ...process.env,
    NODE_ENV: "test",
    PORT: "4000",
    HOST: "127.0.0.1",
    LOG_LEVEL: "silent",
  });
  const app = await buildApp(env, connection.db);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address();
  const port = typeof addr === "object" && addr ? addr.port : 4000;
  const baseUrl = `http://127.0.0.1:${port}`;
  const createdUserIds: string[] = [];

  try {
    const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "nonveg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      }),
    });
    const { token } = (await tokenRes.json()) as { token: string };
    const profRes = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    createdUserIds.push(((await profRes.json()) as { user: { id: string } }).user.id);

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "nl-mcp-check", version: "0.1.0" });
    await client.connect(transport);

    const toolsList = await client.listTools();
    const openAiTools = toolsList.tools.map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description ?? "",
        parameters: (t.inputSchema ?? { type: "object", properties: {} }) as Record<string, unknown>,
      },
    }));

    const systemPrompt = `You are Twiggy Genie connected to Twiggy's live MCP server.
Extract structured filters into tool arguments ONLY when explicitly requested by the user:
- For "biryani under 300", pass query="biryani", maxPriceRupees=300.
- Do NOT copy the user's default profile budget (500) into maxPriceRupees unless the user explicitly asks for a price cap.
- For "vegetarian", pass vegOnly=true.
- For "below 30 minutes", pass maxEtaMinutes=30.
- Preserve food & spice preferences in query (e.g. "butter chicken", "kam teekha paneer").
User profile: city=Bengaluru, diet=nonveg, allergens=[peanut], budget=500.`;

    for (const userText of REQUESTS) {
      const llmRes = await fetch(`${llmBaseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userText },
          ],
          tools: openAiTools,
          tool_choice: "auto",
          reasoning_effort: "medium",
        }),
      });

      const completion = (await llmRes.json()) as {
        choices?: {
          message?: {
            tool_calls?: { function: { name: string; arguments: string } }[];
          };
        }[];
      };
      const calls = completion.choices?.[0]?.message?.tool_calls ?? [];
      console.log(`\nREQUEST: "${userText}"`);
      for (const tc of calls) {
        const rawArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        console.log(`  TOOL: ${tc.function.name} ARGS: ${JSON.stringify(rawArgs)}`);
        const res = await client.callTool({ name: tc.function.name, arguments: rawArgs });
        const content = Array.isArray(res.content) ? res.content : [];
        const txt = content.find(
          (c): c is { type: "text"; text: string } =>
            typeof c === "object" && c !== null && "type" in c && c.type === "text"
        );
        const parsed = txt ? JSON.parse(txt.text) : res;
        if (tc.function.name === "search_restaurants") {
          const items = (parsed.items ?? []) as { id: string; name: string; minDishPriceRupees: number }[];
          console.log(
            `  RESULT: ${items.length} restaurant(s) | applied=${JSON.stringify(parsed.appliedConstraints)}`
          );
          for (const r of items.slice(0, 3)) {
            console.log(`    - ${r.id} ${r.name} (from ₹${r.minDishPriceRupees})`);
          }
        }
      }
    }

    await client.close().catch(() => {});
  } finally {
    if (createdUserIds.length > 0) {
      await connection.db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await connection.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await app.close();
    await connection.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
