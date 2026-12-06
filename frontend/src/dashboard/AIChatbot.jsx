import { useState, useRef, useEffect, useCallback } from "react";
import api from "../utils/api";

function renderInline(text) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function renderMarkdown(text) {
  const lines = text.split("\n");
  const elements = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trim().startsWith("- ") || line.trim().startsWith("• ")) {
      const bullets = [];
      while (
        i < lines.length &&
        (lines[i].trim().startsWith("- ") || lines[i].trim().startsWith("• "))
      ) {
        bullets.push(lines[i].trim().replace(/^[-•]\s+/, ""));
        i++;
      }
      elements.push(
        <ul key={i} style={{ margin: "6px 0", paddingLeft: 18 }}>
          {bullets.map((b, j) => (
            <li key={j} style={{ marginBottom: 3, fontSize: 13.5 }}>
              {renderInline(b)}
            </li>
          ))}
        </ul>
      );
      continue;
    }
    elements.push(
      <p key={i} style={{ margin: "4px 0", fontSize: 13.5, lineHeight: 1.6 }}>
        {renderInline(line)}
      </p>
    );
    i++;
  }
  return elements;
}

const QUICK_PROMPTS = [
  "Analyse my simulated portfolio",
  "Which of my holdings are in a loss?",
  "Explain my biggest position",
  "What is a limit order vs market order?",
];

const INITIAL_MESSAGE = {
  role: "assistant",
  content:
    "Hello! I'm **PaperKite AI**, an educational assistant. I can review your simulated portfolio and explain market concepts. AI responses can be inaccurate and are not financial advice.",
  time: Date.now(),
};

const MAX_STORED_MESSAGES = 24;

function formatRupees(value) {
  return `₹${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function buildLocalPortfolioReply(question, summary) {
  const q = question.toLowerCase();
  const holdings = Array.isArray(summary?.holdings) ? summary.holdings : [];
  const positions = Array.isArray(summary?.positions) ? summary.positions : [];
  const recentOrders = Array.isArray(summary?.recentOrders) ? summary.recentOrders : [];

  const allEntries = [
    ...holdings.map((h) => ({ ...h, product: "CNC", kind: "Holding" })),
    ...positions.map((p) => ({ ...p, product: p.product || "MIS", kind: "Position" })),
  ].map((item) => {
    const qty = Number(item.qty || 0);
    const avg = Number(item.avg || 0);
    const price = Number(item.price ?? avg);
    const invested = qty * avg;
    const current = qty * price;
    const pnl = current - invested;
    const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
    return { ...item, qty, avg, price, invested, current, pnl, pnlPct };
  });

  if (q.includes("limit") && q.includes("market")) {
    return [
      "**MARKET vs LIMIT Orders in PaperKite:**",
      "- **MARKET order:** Executes immediately at the current server-simulated market price (LTP). Client-supplied prices are ignored.",
      "- **LIMIT order (BUY):** Executes immediately if your limit price is at or above the current simulated price; otherwise stays **OPEN** with funds reserved until a tick drops to or below your limit.",
      "- **LIMIT order (SELL):** Executes immediately if your limit price is at or below the current simulated price; otherwise stays **OPEN** with shares reserved until a tick rises to or above your limit.",
      "- **Product isolation:** `CNC` trades manage delivery **Holdings**, while `MIS` trades manage intraday **Positions** — selling never crosses products.",
    ].join("\n");
  }

  if (q.includes("loss") || q.includes("losing") || q.includes("red") || q.includes("down")) {
    const losers = allEntries.filter((e) => e.pnl < -0.005).sort((a, b) => a.pnl - b.pnl);
    if (losers.length === 0) {
      return allEntries.length === 0
        ? "You currently have **no open CNC holdings or MIS positions**, so none are in a loss. Visit **Markets** to place a simulated trade."
        : "Good news — **none of your current holdings or positions are in a loss** right now based on live simulated quotes.";
    }
    return [
      `**Holdings / Positions currently in a loss (${losers.length}):**`,
      ...losers.map(
        (e) =>
          `- **${e.name}** (${e.product}, ${e.qty} sh): Avg ${formatRupees(e.avg)} vs LTP ${formatRupees(e.price)} -> **${formatRupees(e.pnl)}** (${e.pnlPct.toFixed(2)}%)`
      ),
      "",
      "Note: These are unrealized simulated P&L figures updated from live ticks.",
    ].join("\n");
  }

  if (q.includes("biggest") || q.includes("largest") || q.includes("top")) {
    if (allEntries.length === 0) {
      return "You don't have any active **Holdings** or **Positions** yet. Once you buy shares from **Markets**, I can break down your largest exposure.";
    }
    const biggest = [...allEntries].sort((a, b) => b.current - a.current)[0];
    const equity = Number(summary?.totalEquity || 0);
    const weight = equity > 0 ? ((biggest.current / equity) * 100).toFixed(1) : "0.0";
    const sign = biggest.pnl >= 0 ? "+" : "";
    return [
      `**Biggest Holding / Position:** **${biggest.name}** (${biggest.product} · ${biggest.kind})`,
      `- **Quantity:** ${biggest.qty} shares`,
      `- **Average Cost:** ${formatRupees(biggest.avg)} (Invested ${formatRupees(biggest.invested)})`,
      `- **Simulated LTP:** ${formatRupees(biggest.price)} (Current Value ${formatRupees(biggest.current)})`,
      `- **Portfolio Share:** ${weight}% of Total Equity`,
      `- **Unrealized P&L:** ${sign}${formatRupees(biggest.pnl)} (${sign}${biggest.pnlPct.toFixed(2)}%)`,
    ].join("\n");
  }

  if (q.includes("order") || q.includes("recent")) {
    if (recentOrders.length === 0) {
      return "You haven't placed any simulated orders yet. Open **Markets** or your **Watchlist** to place a `MARKET` or `LIMIT` order.";
    }
    return [
      `**Recent Simulated Orders (${recentOrders.length}):**`,
      ...recentOrders.map(
        (o) =>
          `- **${o.mode} ${o.qty} ${o.name}** (${o.product}, ${o.orderType}) @ ${formatRupees(o.price)} — **${o.status}**`
      ),
    ].join("\n");
  }

  if (q.includes("fund") || q.includes("cash") || q.includes("balance") || q.includes("money")) {
    return [
      "**Simulated Funds Summary:**",
      `- **Available Virtual Cash:** ${formatRupees(summary?.funds)}`,
      `- **Reserved in Open Buy Orders:** ${formatRupees(summary?.reservedFunds)}`,
      `- **Total Simulated Equity (Cash + Holdings/Positions):** ${formatRupees(summary?.totalEquity)}`,
      "",
      "You can add virtual INR anytime on the **Funds** page.",
    ].join("\n");
  }

  const pnl = Number(summary?.totalPnl || 0);
  const pnlSign = pnl >= 0 ? "+" : "";
  const lines = [
    "**Simulated Portfolio Overview (Built-in Assistant):**",
    `- **Available Virtual Cash:** ${formatRupees(summary?.funds)}${Number(summary?.reservedFunds || 0) > 0 ? ` (Reserved: ${formatRupees(summary.reservedFunds)})` : ""}`,
    `- **Invested Value:** ${formatRupees(summary?.investedValue)}`,
    `- **Current Simulated Value:** ${formatRupees(summary?.currentValue)}`,
    `- **Total Simulated Equity:** ${formatRupees(summary?.totalEquity)}`,
    `- **Unrealized P&L:** ${pnlSign}${formatRupees(pnl)} (${pnlSign}${Number(summary?.totalPnlPercent || 0).toFixed(2)}%)`,
    `- **Active Positions:** ${holdings.length} CNC holding(s), ${positions.length} MIS position(s)`,
  ];

  if (allEntries.length > 0) {
    const top = [...allEntries].sort((a, b) => b.current - a.current).slice(0, 3);
    lines.push("", "**Top Holdings / Positions:**");
    top.forEach((e) => {
      const s = e.pnl >= 0 ? "+" : "";
      lines.push(`- **${e.name}** (${e.product}, ${e.qty} sh): ${formatRupees(e.current)} (${s}${e.pnlPct.toFixed(2)}%)`);
    });
  }

  lines.push(
    "",
    "_Tip: Ask about holdings in a loss, biggest position, funds, recent orders, or `LIMIT` vs `MARKET` orders. Configure `GEMINI_API_KEY` on the backend to enable full Gemini LLM responses._"
  );
  return lines.join("\n");
}

export default function AIChatbot() {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [aiStatus, setAiStatus] = useState({ checked: false, configured: false, disclosure: "" });
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [messages, setMessages] = useState([INITIAL_MESSAGE]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const abortControllerRef = useRef(null);
  const epochRef = useRef(0);

  useEffect(() => {
    let active = true;
    api
      .get("/ai/status")
      .then(({ data }) => {
        if (active) {
          setAiStatus({
            checked: true,
            configured: Boolean(data.configured),
            disclosure: data.disclosure || "",
          });
        }
      })
      .catch(() => {
        if (active) setAiStatus({ checked: true, configured: false, disclosure: "" });
      });

    return () => {
      active = false;
      if (abortControllerRef.current) abortControllerRef.current.abort();
    };
  }, []);

  useEffect(() => {
    if (isOpen && !isMinimized) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
      const timer = setTimeout(() => inputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
  }, [messages, loading, isOpen, isMinimized]);

  const sendMessage = useCallback(
    async (text) => {
      const msg = (text ?? input).trim();
      if (!msg || loading || !aiStatus.checked) return;
      if (aiStatus.configured && !consentAccepted) return;

      setInput("");
      setError("");

      const requestEpoch = epochRef.current;
      const userMsg = { role: "user", content: msg, time: Date.now() };
      const historyPayload = messages
        .slice(1)
        .slice(-8)
        .map((m) => {
          const textContent = String(m.content || "").trim();
          return {
            role: m.role,
            content:
              textContent.length > 1400 ? `${textContent.slice(0, 1397)}...` : textContent,
          };
        })
        .filter((m) => m.content.length > 0);

      setMessages((prev) => [...prev, userMsg].slice(-MAX_STORED_MESSAGES));
      setLoading(true);

      if (abortControllerRef.current) abortControllerRef.current.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        let replyText = "";
        if (aiStatus.configured) {
          const { data } = await api.post(
            "/ai/chat",
            {
              message: msg,
              history: historyPayload,
              consentAccepted: true,
            },
            { signal: controller.signal, timeout: 20000 }
          );
          replyText = data.reply;
        } else {
          const { data } = await api.get("/dashboard/summary", {
            signal: controller.signal,
            timeout: 15000,
          });
          replyText = buildLocalPortfolioReply(msg, data);
        }

        if (epochRef.current !== requestEpoch) return;
        setMessages((prev) =>
          [...prev, { role: "assistant", content: replyText, time: Date.now() }].slice(
            -MAX_STORED_MESSAGES
          )
        );
      } catch (err) {
        if (err.name === "CanceledError" || err.code === "ERR_CANCELED") return;
        if (epochRef.current !== requestEpoch) return;
        setError(err.response?.data?.message || "Couldn't reach PaperKite AI. Please try again.");
      } finally {
        if (epochRef.current === requestEpoch) {
          setLoading(false);
        }
      }
    },
    [input, loading, aiStatus.checked, aiStatus.configured, consentAccepted, messages]
  );

  const clearChat = () => {
    epochRef.current += 1;
    if (abortControllerRef.current) abortControllerRef.current.abort();
    setLoading(false);
    setError("");
    setMessages([{ ...INITIAL_MESSAGE, time: Date.now() }]);
  };

  const handleClose = () => {
    epochRef.current += 1;
    if (abortControllerRef.current) abortControllerRef.current.abort();
    setLoading(false);
    setIsOpen(false);
  };

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          onClick={() => {
            setIsOpen(true);
            setIsMinimized(false);
          }}
          className="ai-trigger-btn"
          aria-label="Open PaperKite AI Assistant"
          title="Open PaperKite AI"
          style={{
            position: "fixed",
            bottom: 24,
            right: 24,
            width: 54,
            height: 54,
            borderRadius: "50%",
            background: "linear-gradient(135deg, #387ed1 0%, #1e3a8a 100%)",
            border: "none",
            color: "#fff",
            fontSize: 22,
            cursor: "pointer",
            boxShadow: "0 4px 20px rgba(56,126,209,0.45)",
            zIndex: 9998,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          ✦
        </button>
      )}

      {isOpen && (
        <section
          aria-label="PaperKite AI Assistant"
          className="ai-chat-window"
          style={{
            position: "fixed",
            bottom: 24,
            right: 24,
            width: "min(400px, calc(100vw - 24px))",
            height: isMinimized ? "auto" : "min(560px, 85vh)",
            borderRadius: 16,
            background: "#fff",
            boxShadow: "0 20px 60px rgba(0,0,0,0.18)",
            zIndex: 9998,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            border: "1px solid var(--border)",
          }}
        >
          <div
            style={{
              background: "linear-gradient(135deg, #387ed1 0%, #1e3a8a 100%)",
              padding: "14px 16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              color: "#fff",
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>PaperKite AI</div>
              <div style={{ fontSize: 11, opacity: 0.8 }}>
                {aiStatus.configured
                  ? "Educational Gemini assistant"
                  : "Built-in simulator assistant"}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                onClick={clearChat}
                title="Clear chat"
                aria-label="Clear chat"
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 6,
                  background: "rgba(255,255,255,0.15)",
                  border: "none",
                  color: "#fff",
                }}
              >
                ↺
              </button>
              <button
                type="button"
                onClick={() => setIsMinimized((v) => !v)}
                title={isMinimized ? "Expand" : "Minimize"}
                aria-label={isMinimized ? "Expand chat" : "Minimize chat"}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 6,
                  background: "rgba(255,255,255,0.15)",
                  border: "none",
                  color: "#fff",
                }}
              >
                {isMinimized ? "▲" : "▼"}
              </button>
              <button
                type="button"
                onClick={handleClose}
                title="Close"
                aria-label="Close chat"
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 6,
                  background: "rgba(255,255,255,0.15)",
                  border: "none",
                  color: "#fff",
                }}
              >
                ✕
              </button>
            </div>
          </div>

          {!isMinimized && (
            <>
              {!aiStatus.checked ? (
                <div style={{ padding: 24, textAlign: "center", fontSize: 13, color: "var(--text-muted)" }}>
                  Checking AI availability...
                </div>
              ) : aiStatus.configured && !consentAccepted ? (
                <div style={{ padding: 20, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.6 }}>
                  <div style={{ fontWeight: 700, color: "var(--text-primary)", marginBottom: 8 }}>
                    Data Sharing Disclosure
                  </div>
                  <p style={{ marginBottom: 14 }}>
                    {aiStatus.disclosure ||
                      "Using PaperKite AI sends your simulated cash balance, holdings, positions, watchlist, and recent simulated orders to Google Gemini. Outputs are educational and not financial advice."}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setConsentAccepted(true)}
                  >
                    I understand, continue to AI chat
                  </button>
                </div>
              ) : (
                <>
                  <div style={{ flex: 1, overflowY: "auto", padding: 14 }}>
                    {messages.map((msg, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: "flex",
                          justifyContent: msg.role === "user" ? "flex-end" : "flex-start",
                          marginBottom: 10,
                        }}
                      >
                        <div
                          style={{
                            maxWidth: "85%",
                            padding: "9px 13px",
                            borderRadius: 12,
                            background: msg.role === "user" ? "var(--zerodha-blue)" : "#f4f7fb",
                            color: msg.role === "user" ? "#fff" : "#1a1a2e",
                            wordBreak: "break-word",
                          }}
                        >
                          {msg.role === "user" ? (
                            <p style={{ margin: 0, fontSize: 13.5 }}>{msg.content}</p>
                          ) : (
                            renderMarkdown(msg.content)
                          )}
                        </div>
                      </div>
                    ))}
                    {loading && (
                      <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "4px 0" }}>
                        Thinking...
                      </div>
                    )}
                    {error && (
                      <div className="alert alert-error" style={{ marginTop: 8, marginBottom: 8 }}>
                        <i className="fa fa-exclamation-circle" /> {error}
                      </div>
                    )}
                    <div ref={bottomRef} />
                  </div>

                  {messages.length <= 1 && (
                    <div style={{ padding: "0 12px 8px", display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {QUICK_PROMPTS.map((p) => (
                        <button
                          type="button"
                          key={p}
                          onClick={() => sendMessage(p)}
                          disabled={loading}
                          style={{
                            padding: "4px 10px",
                            borderRadius: 99,
                            border: "1px solid var(--zerodha-blue)",
                            background: "#fff",
                            color: "var(--zerodha-blue)",
                            fontSize: 11.5,
                          }}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  )}

                  <div
                    style={{
                      padding: 10,
                      borderTop: "1px solid var(--border)",
                      display: "flex",
                      gap: 8,
                    }}
                  >
                    <input
                      ref={inputRef}
                      type="text"
                      className="form-control"
                      value={input}
                      disabled={loading}
                      placeholder="Ask about your simulated portfolio..."
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          sendMessage();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={loading || !input.trim()}
                      onClick={() => sendMessage()}
                    >
                      Send
                    </button>
                  </div>
                  <div
                    style={{
                      padding: "4px 10px 8px",
                      textAlign: "center",
                      fontSize: 10.5,
                      color: "var(--text-muted)",
                    }}
                  >
                    Educational AI output only · Can be wrong · Not financial advice
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
