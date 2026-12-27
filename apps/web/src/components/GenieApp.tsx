"use client";

import { useEffect, useRef, useState } from "react";

interface ToolTraceEntry {
  id: string;
  tool: string;
  inputSummary: string;
  outputSummary: string;
  success: boolean;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTraceEntry[];
}

interface CartData {
  id: string;
  restaurant: { id: string; name: string; city: string } | null;
  items: {
    id: string;
    dishId: string;
    dishName: string;
    quantity: number;
    unitPriceRupees: number;
    lineTotalRupees: number;
  }[];
  subtotalRupees: number;
  deliveryFeeRupees: number;
  totalRupees: number;
}

interface PreviewData {
  confirmationId: string;
  summary: string;
  totalRupees: number;
  deliveryFeeRupees: number;
  requiresBudgetAck: boolean;
  requiresHighValueApproval: boolean;
  approvalRequired: boolean;
}

const STARTER_PROMPTS = [
  "Find vegetarian food in Bengaluru under ₹400",
  "Show menu R001",
  "What's in my cart?",
  "Preview order",
];

export default function GenieApp() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [profileInfo, setProfileInfo] = useState<{
    diet: string;
    city: string;
    allergens: string[];
    budgetRupees: number;
  } | null>(null);
  const [diet, setDiet] = useState("veg");
  const [city, setCity] = useState("Bengaluru");
  const [allergens, setAllergens] = useState("peanuts");
  const [budget, setBudget] = useState(500);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [cart, setCart] = useState<CartData | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const refreshSession = async () => {
    const res = await fetch("/api/session");
    const data = await res.json();
    if (data.authenticated) {
      setAuthenticated(true);
      setProfileInfo({
        diet: data.profile?.diet ?? "veg",
        city: data.profile?.defaultCity ?? "Bengaluru",
        allergens: data.allergens ?? [],
        budgetRupees: data.profile?.defaultBudgetRupees ?? 500,
      });
      await refreshCart();
      const convRes = await fetch("/api/conversations");
      if (convRes.ok) {
        const convData = await convRes.json();
        if (convData.conversation?.id) {
          setActiveConversationId(convData.conversation.id);
        }
        if (Array.isArray(convData.messages) && convData.messages.length > 0) {
          setMessages(
            convData.messages.map(
              (m: { id: string; role: "user" | "assistant"; content: string; toolCalls?: ToolTraceEntry[] }) => ({
                id: m.id,
                role: m.role,
                content: m.content,
                toolCalls: m.toolCalls,
              })
            )
          );
        }
      }
    } else {
      setAuthenticated(false);
    }
  };

  const refreshCart = async () => {
    const res = await fetch("/api/cart");
    if (res.ok) {
      const data = await res.json();
      setCart(data.cart ?? null);
    }
  };

  useEffect(() => {
    void refreshSession();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const startSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet,
        city,
        allergens: allergens
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        budget: Number(budget),
      }),
    });
    if (!res.ok) {
      setError("Failed to start session. Make sure the Fastify API is running on port 4000.");
      return;
    }
    setMessages([
      {
        id: "welcome",
        role: "assistant",
        content: `Hi! I'm **Twiggy Genie**, connected to the live MCP server. I'll strictly enforce your **${diet}** diet${
          allergens.trim() ? `, avoid **${allergens.trim()}**` : ""
        }, and flag anything over **₹${budget}**.\n\nTry a starter prompt below!`,
      },
    ]);
    await refreshSession();
  };

  const sendMessage = async (textToSend?: string) => {
    const message = (textToSend ?? input).trim();
    if (!message || sending) return;
    setError(null);
    setInput("");
    setSending(true);

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: message,
    };
    const assistantId = `a-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: "assistant", content: "", toolCalls: [] },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          conversationId: activeConversationId ?? undefined,
        }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Something went wrong.");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as {
            type: string;
            conversationId?: string;
            text?: string;
            toolCall?: ToolTraceEntry;
            preview?: PreviewData | null;
            order?: { id: string; status: string; totalRupees: number } | null;
            cartUpdated?: boolean;
            message?: string;
          };

          if (event.conversationId) {
            setActiveConversationId(event.conversationId);
          }

          if (event.type === "tool" && event.toolCall) {
            const tc = event.toolCall;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, toolCalls: [...(m.toolCalls ?? []), tc] } : m
              )
            );
          } else if (event.type === "delta" && event.text !== undefined) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + event.text } : m
              )
            );
          } else if (event.type === "done") {
            if (event.preview) setPreview(event.preview);
            if (event.order) setPreview(null);
            if (event.cartUpdated) await refreshCart();
          } else if (event.type === "error") {
            setError(event.message ?? "Genie encountered an error.");
          }
        }
      }
    } catch {
      setError("Network error communicating with Genie.");
    } finally {
      setSending(false);
    }
  };

  const handleApproveAndPlace = async () => {
    if (!preview) return;
    setError(null);
    setSending(true);
    try {
      if (preview.approvalRequired) {
        const approveRes = await fetch("/api/checkout/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmationId: preview.confirmationId,
            acknowledgeOverBudget: preview.requiresBudgetAck,
            acknowledgeHighValue: preview.requiresHighValueApproval,
          }),
        });
        if (!approveRes.ok) {
          const err = await approveRes.json();
          setError(err.error?.message ?? "Approval failed.");
          return;
        }
      }
      await sendMessage("confirm order");
    } finally {
      setSending(false);
    }
  };

  const handleNewChat = async () => {
    setError(null);
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "New conversation" }),
    });
    if (res.ok) {
      const data = await res.json();
      setActiveConversationId(data.conversation?.id ?? null);
      setMessages([]);
      setPreview(null);
      await refreshCart();
    } else {
      setError("Failed to start a new conversation.");
    }
  };

  const handleSignOut = async () => {
    await fetch("/api/session", { method: "DELETE" });
    setAuthenticated(false);
    setProfileInfo(null);
    setActiveConversationId(null);
    setMessages([]);
    setCart(null);
    setPreview(null);
  };

  if (authenticated === null) {
    return (
      <div className="loading-screen">
        <p>Loading Twiggy Genie…</p>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="setup-wrapper">
        <div className="setup-card">
          <h1>Twiggy Genie</h1>
          <p className="subtitle">
            AI food-ordering assistant powered by Twiggy&apos;s remote MCP server.
          </p>
          <form onSubmit={startSession} className="setup-form">
            <label>
              Diet Preference
              <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Vegetarian</option>
              </select>
            </label>
            <label>
              City
              <select value={city} onChange={(e) => setCity(e.target.value)}>
                <option value="Bengaluru">Bengaluru</option>
                <option value="Mumbai">Mumbai</option>
                <option value="Delhi">Delhi</option>
                <option value="Hyderabad">Hyderabad</option>
                <option value="Chennai">Chennai</option>
                <option value="Pune">Pune</option>
              </select>
            </label>
            <label>
              Allergens (comma-separated)
              <input
                type="text"
                value={allergens}
                onChange={(e) => setAllergens(e.target.value)}
                placeholder="e.g. peanuts, dairy"
              />
            </label>
            <label>
              Default Budget (₹)
              <input
                type="number"
                min={50}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
              />
            </label>
            {error && <div className="error-banner">{error}</div>}
            <button type="submit" className="btn-primary">
              Start Ordering with Genie
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1>Twiggy Genie</h1>
          {profileInfo && (
            <span className="badge-row">
              <span className="badge">{profileInfo.diet}</span>
              <span className="badge">{profileInfo.city}</span>
              <span className="badge">Budget ₹{profileInfo.budgetRupees}</span>
              {profileInfo.allergens.length > 0 && (
                <span className="badge badge-warn">
                  No: {profileInfo.allergens.join(", ")}
                </span>
              )}
            </span>
          )}
        </div>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button onClick={handleNewChat} className="btn-ghost">
            New Chat
          </button>
          <button onClick={handleSignOut} className="btn-ghost">
            Reset Session
          </button>
        </div>
      </header>

      <div className="workspace">
        <section className="chat-panel">
          <div className="messages">
            {messages.map((msg) => (
              <div key={msg.id} className={`msg msg-${msg.role}`}>
                <div className="msg-role">{msg.role === "user" ? "You" : "Genie"}</div>
                <div className="msg-body">{msg.content}</div>
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <div className="tool-trace">
                    {msg.toolCalls.map((tc) => (
                      <details key={tc.id} className={`tool-item ${tc.success ? "ok" : "err"}`}>
                        <summary>
                          <span className="tool-dot">{tc.success ? "✓" : "✕"}</span>
                          <strong>{tc.tool}</strong> — {tc.outputSummary}
                        </summary>
                        <div className="tool-detail">
                          <div>
                            <span>Input:</span> {tc.inputSummary}
                          </div>
                          <div>
                            <span>Result:</span> {tc.outputSummary}
                          </div>
                        </div>
                      </details>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {sending && <div className="msg msg-assistant thinking">Genie is calling MCP…</div>}
            <div ref={bottomRef} />
          </div>

          <div className="starter-row">
            {STARTER_PROMPTS.map((p) => (
              <button key={p} onClick={() => void sendMessage(p)} className="chip" disabled={sending}>
                {p}
              </button>
            ))}
          </div>

          {error && <div className="error-banner">{error}</div>}

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder="Ask Genie to find food, show menu R001, add 1 D0001, or preview order…"
            />
            <button type="submit" className="btn-primary" disabled={sending || !input.trim()}>
              Send
            </button>
          </form>
        </section>

        <aside className="cart-panel">
          <h2>Live Cart</h2>
          {!cart || cart.items.length === 0 ? (
            <p className="empty-cart">Your cart is empty.</p>
          ) : (
            <div className="cart-content">
              <div className="cart-restaurant">{cart.restaurant?.name ?? "Restaurant"}</div>
              <ul className="cart-items">
                {cart.items.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>
                        {item.quantity} × {item.dishName}
                      </strong>
                      <div className="muted">₹{item.unitPriceRupees} each</div>
                    </div>
                    <span>₹{item.lineTotalRupees}</span>
                  </li>
                ))}
              </ul>
              <div className="cart-totals">
                <div>
                  <span>Subtotal</span>
                  <span>₹{cart.subtotalRupees}</span>
                </div>
                <div>
                  <span>Delivery</span>
                  <span>₹{cart.deliveryFeeRupees}</span>
                </div>
                <div className="total-row">
                  <span>Total</span>
                  <span>₹{cart.totalRupees}</span>
                </div>
              </div>
              {!preview ? (
                <button
                  className="btn-primary full"
                  onClick={() => void sendMessage("preview order")}
                  disabled={sending}
                >
                  Preview Order
                </button>
              ) : (
                <div className="approval-box">
                  <p>
                    {preview.approvalRequired
                      ? "Approval required (over budget or > ₹2,000)."
                      : "Ready to place order."}
                  </p>
                  <button
                    className="btn-confirm full"
                    onClick={() => void handleApproveAndPlace()}
                    disabled={sending}
                  >
                    {preview.approvalRequired ? "Approve & Place Order" : "Confirm & Place Order"}
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
