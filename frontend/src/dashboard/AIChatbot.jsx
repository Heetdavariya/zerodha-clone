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
      if (!msg || loading || !aiStatus.configured || !consentAccepted) return;

      setInput("");
      setError("");

      const requestEpoch = epochRef.current;
      const userMsg = { role: "user", content: msg, time: Date.now() };
      const historyPayload = messages
        .slice(1)
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMsg].slice(-MAX_STORED_MESSAGES));
      setLoading(true);

      if (abortControllerRef.current) abortControllerRef.current.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const { data } = await api.post(
          "/ai/chat",
          {
            message: msg,
            history: historyPayload,
            consentAccepted: true,
          },
          { signal: controller.signal, timeout: 20000 }
        );

        if (epochRef.current !== requestEpoch) return;
        setMessages((prev) =>
          [...prev, { role: "assistant", content: data.reply, time: Date.now() }].slice(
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
    [input, loading, aiStatus.configured, consentAccepted, messages]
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
                {aiStatus.configured ? "Educational simulator assistant" : "Not configured"}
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
              ) : !aiStatus.configured ? (
                <div style={{ padding: 24, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.6 }}>
                  <strong>AI assistant unavailable</strong>
                  <p style={{ marginTop: 8 }}>
                    No Gemini API key is configured on the server. All paper-trading, portfolio, and market features continue to work normally without AI.
                  </p>
                </div>
              ) : !consentAccepted ? (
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
