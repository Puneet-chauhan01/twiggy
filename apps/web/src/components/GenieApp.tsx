"use client";

import { Fragment, useEffect, useRef, useState } from "react";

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
  "Vegetarian food in Bengaluru under ₹400",
  "Show menu R001",
  "What is in my cart",
  "Preview order",
];

function formatInline(text: string) {
  const normalized = text.replace(/\\\*/g, "*");
  const parts = normalized.split(/(\*\*[^*]+\*\*|\*(?!\s)[^*\n]*\S\*|\*[^\s*\n]\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function IconShield() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function IconMapPin() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function IconWallet() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
      <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
      <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
    </svg>
  );
}

function IconAlert() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function IconCheck() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function IconX() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function IconBag() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
      <path d="M3 6h18" />
      <path d="M16 10a4 4 0 0 1-8 0" />
    </svg>
  );
}

function IconSend() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </svg>
  );
}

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
      setError("Could not start session. Ensure the API server is running on port 4000");
      return;
    }
    setMessages([
      {
        id: "welcome",
        role: "assistant",
        content: `Ready to order in **${city}**. Your **${diet}** preference${
          allergens.trim() ? `, **${allergens.trim()}** exclusion,` : ""
        } and **₹${budget}** budget limit are active.\n\nAsk for dishes, inspect a menu, or pick a prompt below.`,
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
        setError(data.error ?? "Request failed");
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
            setError(event.message ?? "Something went wrong");
          }
        }
      }
    } catch {
      setError("Network error communicating with Twiggy");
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
          setError(err.error?.message ?? "Approval failed");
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
      setError("Could not start a new conversation");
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

  const totalItemCount = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  if (authenticated === null) {
    return (
      <div className="loading-screen">
        <span className="brand-dot" />
        <p>Loading Twiggy Genie</p>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <main className="setup-wrapper">
        <div className="setup-grid">
          <section className="setup-intro">
            <div className="setup-brand">
              <span className="brand-dot" />
              <span>Twiggy Genie</span>
            </div>
            <h1>Order food within your dietary rules and budget</h1>
            <p className="setup-lead">
              Browse menus across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune through a single conversation with live cart totals and checkout confirmation.
            </p>
            <ul className="setup-rules">
              <li>
                <IconShield />
                <span>Diet and allergen exclusions enforced before items reach your cart</span>
              </li>
              <li>
                <IconWallet />
                <span>Explicit approval required when orders exceed budget or ₹2,000</span>
              </li>
              <li>
                <IconMapPin />
                <span>Real-time restaurant status, pricing, and delivery fees</span>
              </li>
            </ul>
          </section>

          <section className="setup-card">
            <h2 className="setup-card-title">Set preferences</h2>
            <p className="setup-card-sub">Used for filtering and checkout checks in this session</p>
            <form onSubmit={startSession} className="setup-form">
              <div className="field">
                <label htmlFor="diet">Diet preference</label>
                <select id="diet" value={diet} onChange={(e) => setDiet(e.target.value)}>
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-vegetarian</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="city">City</label>
                <select id="city" value={city} onChange={(e) => setCity(e.target.value)}>
                  <option value="Bengaluru">Bengaluru</option>
                  <option value="Mumbai">Mumbai</option>
                  <option value="Delhi">Delhi</option>
                  <option value="Hyderabad">Hyderabad</option>
                  <option value="Chennai">Chennai</option>
                  <option value="Pune">Pune</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="allergens">Allergens to avoid</label>
                <input
                  id="allergens"
                  type="text"
                  value={allergens}
                  onChange={(e) => setAllergens(e.target.value)}
                  placeholder="peanuts, dairy"
                />
              </div>
              <div className="field">
                <label htmlFor="budget">Budget limit (₹)</label>
                <input
                  id="budget"
                  type="number"
                  min={50}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                />
              </div>
              {error && <div className="error-banner">{error}</div>}
              <button type="submit" className="btn-primary full">
                Start ordering
              </button>
            </form>
          </section>
        </div>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-left">
          <div className="brand-mark">
            <span className="brand-dot" />
            <span>Twiggy Genie</span>
          </div>
          {profileInfo && (
            <>
              <span className="header-divider" aria-hidden="true" />
              <div className="profile-strip">
                <span className="meta-item">
                  <IconShield />
                  <span>{profileInfo.diet}</span>
                </span>
                <span className="meta-item">
                  <IconMapPin />
                  <span>{profileInfo.city}</span>
                </span>
                <span className="meta-item">
                  <IconWallet />
                  <span className="tabular">₹{profileInfo.budgetRupees}</span>
                </span>
                {profileInfo.allergens.length > 0 && (
                  <span className="meta-item meta-item-warn">
                    <IconAlert />
                    <span>No {profileInfo.allergens.join(", ")}</span>
                  </span>
                )}
              </div>
            </>
          )}
        </div>
        <div className="header-actions">
          <button onClick={handleNewChat} className="btn-ghost btn-sm">
            New chat
          </button>
          <button onClick={handleSignOut} className="btn-ghost btn-sm">
            Reset session
          </button>
        </div>
      </header>

      <main className="workspace">
        <section className="chat-panel" aria-label="Order conversation">
          <div className="messages">
            {messages.length === 0 && (
              <div className="empty-chat">
                <h2>What would you like to eat</h2>
                <p>
                  Search restaurants in {profileInfo?.city ?? city}, inspect menus, or preview your order.
                </p>
              </div>
            )}

            {messages.map((msg) => (
              <div key={msg.id} className={`msg msg-${msg.role}`}>
                <div className="msg-role">{msg.role === "user" ? "You" : "Twiggy"}</div>
                <div className="msg-bubble">{formatInline(msg.content)}</div>
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <div className="tool-trace">
                    {msg.toolCalls.map((tc) => (
                      <details key={tc.id} className={`tool-item ${tc.success ? "ok" : "err"}`}>
                        <summary>
                          <span className="tool-icon">
                            {tc.success ? <IconCheck /> : <IconX />}
                          </span>
                          <span className="tool-name">{tc.tool}</span>
                          <span className="tool-summary">{tc.outputSummary}</span>
                        </summary>
                        <div className="tool-detail">
                          <div>Input: {tc.inputSummary}</div>
                          <div>Result: {tc.outputSummary}</div>
                        </div>
                      </details>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="thinking-row">
                <span className="brand-dot" />
                <span>Checking menus and cart</span>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="starter-row">
            {STARTER_PROMPTS.map((p) => (
              <button
                key={p}
                onClick={() => void sendMessage(p)}
                className="chip"
                disabled={sending}
              >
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
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder="Search dishes, show menu R001, or add an item"
            />
            <button type="submit" className="btn-primary" disabled={sending || !input.trim()}>
              <IconSend />
              <span>Send</span>
            </button>
          </form>
        </section>

        <aside className="cart-panel" aria-label="Order summary">
          <div className="cart-header">
            <h2>Order summary</h2>
            <span className="cart-count">{totalItemCount} {totalItemCount === 1 ? "item" : "items"}</span>
          </div>

          {!cart || cart.items.length === 0 ? (
            <div className="empty-cart">
              <IconBag />
              <span>Your cart is empty</span>
            </div>
          ) : (
            <>
              <div className="cart-restaurant">
                <span className="cart-restaurant-name">{cart.restaurant?.name ?? "Restaurant"}</span>
                {cart.restaurant?.city && (
                  <span className="cart-restaurant-city">{cart.restaurant.city}</span>
                )}
              </div>

              <ul className="cart-items">
                {cart.items.map((item) => (
                  <li key={item.id}>
                    <div className="cart-item-info">
                      <span className="cart-item-name">
                        {item.quantity} × {item.dishName}
                      </span>
                      <span className="cart-item-meta tabular">
                        ₹{item.unitPriceRupees} each
                      </span>
                    </div>
                    <span className="cart-item-price">₹{item.lineTotalRupees}</span>
                  </li>
                ))}
              </ul>

              <div className="cart-totals">
                <div>
                  <span>Subtotal</span>
                  <span className="tabular">₹{cart.subtotalRupees}</span>
                </div>
                <div>
                  <span>Delivery fee</span>
                  <span className="tabular">₹{cart.deliveryFeeRupees}</span>
                </div>
                <div className="total-row">
                  <span>Total</span>
                  <span className="tabular">₹{cart.totalRupees}</span>
                </div>
              </div>

              {!preview ? (
                <button
                  className="btn-primary full"
                  onClick={() => void sendMessage("preview order")}
                  disabled={sending}
                >
                  Preview order
                </button>
              ) : (
                <div className={`approval-box ${preview.approvalRequired ? "" : "ready"}`}>
                  <div className="approval-copy">
                    {preview.approvalRequired ? <IconAlert /> : <IconCheck />}
                    <span>
                      {preview.approvalRequired
                        ? "Approval required for over-budget or ₹2,000+ order"
                        : "Order preview ready to confirm"}
                    </span>
                  </div>
                  <button
                    className="btn-confirm full"
                    onClick={() => void handleApproveAndPlace()}
                    disabled={sending}
                  >
                    {preview.approvalRequired ? "Approve and place order" : "Confirm and place order"}
                  </button>
                </div>
              )}
            </>
          )}
        </aside>
      </main>
    </div>
  );
}
