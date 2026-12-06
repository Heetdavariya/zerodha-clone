import { useState, useEffect, useRef, useContext } from "react";
import api from "../utils/api";
import StockSearch from "../components/StockSearch";
import useLivePrices from "../hooks/useLivePrices";
import useMarketCatalogue from "../hooks/useMarketCatalogue";
import GeneralContext from "../context/GeneralContext";

function parseWholeQty(val) {
  if (typeof val === "number") return Number.isInteger(val) && val >= 1 ? val : null;
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function generateClientIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ord_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function isDefinitiveClientRejection(err) {
  const status = err?.response?.status;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export default function BuyActionWindow({ stockName, initialProduct = "CNC", onClose }) {
  const { prices } = useLivePrices();
  const { instruments } = useMarketCatalogue();
  const generalCtx = useContext(GeneralContext);

  const [form, setForm] = useState({
    name: stockName || "",
    qty: "1",
    price: "",
    orderType: "MARKET",
    product: initialProduct === "MIS" ? "MIS" : "CNC",
    exchange: "NSE",
  });
  const [loading, setLoading] = useState(false);
  const [fundsLoading, setFundsLoading] = useState(true);
  const [fundsError, setFundsError] = useState("");
  const [msg, setMsg] = useState(null);
  const [funds, setFunds] = useState(0);
  const [stockSelected, setStockSelected] = useState(Boolean(stockName));

  const isMountedRef = useRef(true);
  const closeTimerRef = useRef(null);
  const pendingSubmissionRef = useRef({ fingerprint: null, key: null });

  useEffect(() => {
    isMountedRef.current = true;
    const controller = new AbortController();
    setFundsLoading(true);
    setFundsError("");
    api
      .get("/dashboard/funds", { signal: controller.signal })
      .then(({ data }) => {
        if (isMountedRef.current) setFunds(data.funds ?? 0);
      })
      .catch((err) => {
        if (err.name !== "CanceledError" && err.code !== "ERR_CANCELED" && isMountedRef.current) {
          setFundsError(err.response?.data?.message || "Could not load available funds.");
        }
      })
      .finally(() => {
        if (isMountedRef.current) setFundsLoading(false);
      });

    return () => {
      isMountedRef.current = false;
      controller.abort();
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const catalogueQuote = instruments.find((i) => i.symbol === form.name);
  const liveQuote = form.name ? prices[form.name] || catalogueQuote : null;
  const livePrice = liveQuote?.price ?? 0;

  useEffect(() => {
    if (form.orderType === "MARKET" && livePrice > 0) {
      setForm((p) => ({ ...p, price: livePrice.toFixed(2) }));
    }
  }, [form.orderType, form.name, livePrice]);

  const parsedQty = parseWholeQty(form.qty);
  const effectivePrice =
    form.orderType === "MARKET" ? livePrice : parseFloat(form.price) || 0;
  const estimatedTotal = parsedQty && effectivePrice > 0 ? parsedQty * effectivePrice : 0;

  const handleStockSelect = (stock) => {
    if (stock) {
      const qPrice = prices[stock.symbol]?.price ?? stock.price ?? 0;
      setForm((p) => ({
        ...p,
        name: stock.symbol,
        price: qPrice > 0 ? Number(qPrice).toFixed(2) : "",
        exchange: stock.primaryExchange || "NSE",
      }));
      setStockSelected(true);
    } else {
      setForm((p) => ({ ...p, name: "", price: "" }));
      setStockSelected(false);
    }
    setMsg(null);
  };

  const handleClose = (didTrade = false) => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    onClose(didTrade);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!form.name || !stockSelected) {
      setMsg({ type: "error", text: "Please select a valid stock from the list." });
      return;
    }
    if (!parsedQty) {
      setMsg({ type: "error", text: "Quantity must be a whole integer (1 or more)." });
      return;
    }

    const payload = {
      name: form.name,
      qty: parsedQty,
      mode: "BUY",
      orderType: form.orderType,
      product: form.product,
      exchange: form.exchange,
    };

    if (form.orderType === "LIMIT") {
      const limitPrice = Number(form.price);
      if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
        setMsg({ type: "error", text: "Enter a valid positive limit price." });
        return;
      }
      payload.price = limitPrice;
    }

    const fingerprint = JSON.stringify(payload);
    if (pendingSubmissionRef.current.fingerprint !== fingerprint || !pendingSubmissionRef.current.key) {
      pendingSubmissionRef.current = {
        fingerprint,
        key: generateClientIdempotencyKey(),
      };
    }
    const idempotencyKey = pendingSubmissionRef.current.key;

    setLoading(true);
    setMsg(null);

    try {
      // Do not abort POST on modal close: server transaction cannot be cancelled via browser abort
      const { data } = await api.post("/dashboard/orders", payload, {
        headers: { "X-Idempotency-Key": idempotencyKey },
      });
      pendingSubmissionRef.current = { fingerprint: null, key: null };

      if (!isMountedRef.current) {
        generalCtx?.triggerRefresh?.();
        return;
      }
      setMsg({ type: "success", text: data.message });
      closeTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) onClose(true);
      }, 1500);
    } catch (err) {
      if (isDefinitiveClientRejection(err)) {
        pendingSubmissionRef.current = { fingerprint: null, key: null };
      } else {
        // Uncertain outcome (network/timeout/5xx): keep key for retry and reconcile account state
        generalCtx?.triggerRefresh?.();
      }
      if (isMountedRef.current) {
        setMsg({
          type: "error",
          text:
            err.response?.data?.message ||
            "Order request failed or timed out. If you retry, your idempotency key will prevent duplicate execution.",
        });
      }
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  };

  return (
    <div
      className="action-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="buy-dialog-title"
      onClick={(e) => e.target === e.currentTarget && handleClose(false)}
    >
      <div
        className="action-window buy buy-window"
        style={{
          borderRadius: "16px 16px 0 0",
          padding: 28,
          background: "#fff",
          boxShadow: "0 -4px 30px rgba(0,0,0,0.15)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
          }}
        >
          <h3 id="buy-dialog-title" style={{ color: "var(--zerodha-blue)", margin: 0 }}>
            Buy {form.name && <span style={{ fontWeight: 400, fontSize: 16 }}>— {form.name}</span>}
          </h3>
          <button
            type="button"
            aria-label="Close buy window"
            onClick={() => handleClose(false)}
            style={{
              background: "none",
              border: "none",
              fontSize: 20,
              cursor: "pointer",
              color: "var(--text-muted)",
            }}
          >
            ✕
          </button>
        </div>

        <div
          style={{
            background: "#f0f6ff",
            border: "1px solid #bfdbfe",
            borderRadius: "var(--radius-sm)",
            padding: "8px 12px",
            marginBottom: 14,
            fontSize: 12,
            color: "#1e40af",
          }}
        >
          Simulated paper trade ·{" "}
          {form.orderType === "MARKET"
            ? "MARKET orders fill immediately at the server simulated price."
            : "LIMIT orders execute immediately if marketable or stay OPEN until price reaches your limit."}
        </div>

        {fundsError && (
          <div className="alert alert-error" style={{ marginBottom: 12 }}>
            <i className="fa fa-exclamation-circle" /> {fundsError}
          </div>
        )}

        {msg && (
          <div className={`alert alert-${msg.type}`} style={{ marginBottom: 14 }}>
            <i className={`fa fa-${msg.type === "success" ? "check-circle" : "exclamation-circle"}`} />
            {msg.text}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="buy-stock-search">
              Search stock{" "}
              <span style={{ color: "var(--text-muted)", fontWeight: 400, fontSize: 12 }}>
                (canonical simulated instruments)
              </span>
            </label>
            <StockSearch
              value={form.name}
              onChange={handleStockSelect}
              placeholder="e.g. INFY, TCS, RELIANCE..."
              disabled={Boolean(stockName) || loading}
            />
          </div>

          <div className="action-form-row">
            <div className="form-group">
              <label htmlFor="buy-order-type">Order type</label>
              <select
                id="buy-order-type"
                className="form-control"
                value={form.orderType}
                disabled={loading}
                onChange={(e) => {
                  const nextType = e.target.value;
                  setForm((p) => ({
                    ...p,
                    orderType: nextType,
                    price: nextType === "MARKET" && livePrice > 0 ? livePrice.toFixed(2) : p.price,
                  }));
                }}
              >
                <option value="MARKET">MARKET</option>
                <option value="LIMIT">LIMIT</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="buy-product">Product</label>
              <select
                id="buy-product"
                className="form-control"
                value={form.product}
                disabled={loading}
                onChange={(e) => setForm((p) => ({ ...p, product: e.target.value }))}
              >
                <option value="CNC">CNC (Delivery)</option>
                <option value="MIS">MIS (Intraday)</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="buy-exchange">Exchange</label>
              <select
                id="buy-exchange"
                className="form-control"
                value={form.exchange}
                disabled={loading}
                onChange={(e) => setForm((p) => ({ ...p, exchange: e.target.value }))}
              >
                <option value="NSE">NSE</option>
                <option value="BSE">BSE</option>
              </select>
            </div>
          </div>

          <div className="action-form-row">
            <div className="form-group">
              <label htmlFor="buy-qty">Quantity (whole shares)</label>
              <input
                id="buy-qty"
                type="number"
                className="form-control"
                min="1"
                step="1"
                value={form.qty}
                disabled={loading}
                onChange={(e) => setForm((p) => ({ ...p, qty: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label htmlFor="buy-price">
                {form.orderType === "MARKET" ? "Simulated Market Price (₹)" : "Limit Price (₹)"}
              </label>
              <input
                id="buy-price"
                type="number"
                className="form-control"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={form.orderType === "MARKET" ? (livePrice > 0 ? livePrice.toFixed(2) : "") : form.price}
                readOnly={form.orderType === "MARKET"}
                disabled={loading}
                style={form.orderType === "MARKET" ? { background: "#f8fafc", color: "#475569" } : undefined}
                onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
              />
            </div>
          </div>

          <div className="action-summary">
            <div className="row">
              <span>Available virtual funds</span>
              <span style={{ color: "var(--zerodha-green)", fontWeight: 600 }}>
                {fundsLoading ? "Loading…" : `₹${funds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}
              </span>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <span>{form.orderType === "LIMIT" ? "Margin reserved / max total" : "Estimated order value"}</span>
              <strong>₹{estimatedTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>
            </div>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%", justifyContent: "center", padding: 13 }}
            disabled={loading || !stockSelected || !parsedQty}
          >
            {loading ? "Placing order..." : `Buy ${form.name || "stock"}`}
          </button>
        </form>
      </div>
    </div>
  );
}
