import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { ConversationState } from "@twiggy/shared";
import {
  runGenieTurn,
  type CartContext,
  type ChatHistoryItem,
  type ProfileContext,
} from "@/lib/genie-agent";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const COOKIE_NAME = "twiggy_token";

export async function POST(request: Request) {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    message?: string;
    conversationId?: string;
  };
  if (!body.message || !body.message.trim()) {
    return NextResponse.json({ error: "Message is required" }, { status: 400 });
  }

  const userMessage = body.message.trim();
  const authHeaders = { Authorization: `Bearer ${token}` };

  // 1. Load authoritative profile, cart, and requested conversation in parallel
  const convUrl = body.conversationId
    ? `${API_URL}/api/conversations/current?conversationId=${encodeURIComponent(body.conversationId)}`
    : `${API_URL}/api/conversations/current`;

  const [histRes, profileRes, cartRes] = await Promise.all([
    fetch(convUrl, { headers: authHeaders, cache: "no-store" }).catch(() => null),
    fetch(`${API_URL}/api/profile`, { headers: authHeaders, cache: "no-store" }).catch(() => null),
    fetch(`${API_URL}/api/cart`, { headers: authHeaders, cache: "no-store" }).catch(() => null),
  ]);

  let conversationId: string | undefined = body.conversationId;
  let history: ChatHistoryItem[] = [];
  let state: ConversationState | null = null;

  if (histRes && histRes.ok) {
    const histData = (await histRes.json()) as {
      conversation?: { id?: string; state?: ConversationState } | null;
      messages?: { role: "user" | "assistant"; content: string }[];
    };
    conversationId = histData.conversation?.id ?? conversationId;
    history = (histData.messages ?? []).map((m) => ({ role: m.role, content: m.content }));
    state = histData.conversation?.state ?? null;
  }

  let profileContext: ProfileContext | null = null;
  if (profileRes && profileRes.ok) {
    const pData = (await profileRes.json()) as {
      profile?: { diet?: string; defaultCity?: string | null; defaultBudgetRupees?: number };
      allergens?: string[];
    };
    profileContext = {
      diet: pData.profile?.diet ?? "veg",
      allergens: pData.allergens ?? [],
      defaultCity: pData.profile?.defaultCity ?? null,
      defaultBudgetRupees: pData.profile?.defaultBudgetRupees ?? 500,
    };
  }

  let cartContext: CartContext | null = null;
  if (cartRes && cartRes.ok) {
    const cData = (await cartRes.json()) as {
      cart?: {
        id: string;
        version: number;
        restaurant?: { id: string; name: string } | null;
        items: { dishName: string; quantity: number; lineTotalRupees: number }[];
        totalRupees: number;
      } | null;
    };
    if (cData.cart) {
      cartContext = {
        id: cData.cart.id,
        version: cData.cart.version,
        restaurantId: cData.cart.restaurant?.id ?? null,
        restaurantName: cData.cart.restaurant?.name ?? null,
        items: cData.cart.items,
        totalRupees: cData.cart.totalRupees,
      };
    }
  }

  // 2. Persist user message FIRST and lock onto the exact conversationId
  const saveUserRes = await fetch(`${API_URL}/api/conversations/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      ...(conversationId ? { conversationId } : {}),
      role: "user",
      content: userMessage,
    }),
  });
  if (!saveUserRes.ok) {
    return NextResponse.json(
      { error: "Failed to persist message. Please try again." },
      { status: 502 }
    );
  }
  const savedUserData = (await saveUserRes.json()) as { conversationId: string };
  conversationId = savedUserData.conversationId;

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      try {
        send({ type: "status", message: "Thinking with Twiggy Genie…", conversationId });

        const result = await runGenieTurn({
          token,
          conversationId,
          message: userMessage,
          history,
          state,
          profileContext,
          cartContext,
          onToolCall: (tc) => {
            send({ type: "tool", toolCall: tc });
          },
        });

        // 3. Persist updated structured state sequentially before completing turn
        const stateRes = await fetch(`${API_URL}/api/conversations/state`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            conversationId,
            state: result.updatedState,
          }),
        });
        if (!stateRes.ok) {
          send({ type: "error", message: "Failed to persist conversation state." });
          return;
        }

        // 4. Persist assistant message + real MCP tool trace sequentially
        const assistantRes = await fetch(`${API_URL}/api/conversations/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            conversationId,
            role: "assistant",
            content: result.reply,
            toolCalls: result.toolCalls,
          }),
        });
        if (!assistantRes.ok) {
          send({ type: "error", message: "Failed to persist assistant response." });
          return;
        }

        const words = result.reply.split(/(\s+)/);
        for (const chunk of words) {
          send({ type: "delta", text: chunk });
        }

        send({
          type: "done",
          conversationId,
          preview: result.preview ?? null,
          order: result.order ?? null,
          cartUpdated: result.cartUpdated,
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Genie encountered an error communicating with the LLM.";
        send({
          type: "error",
          message,
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
