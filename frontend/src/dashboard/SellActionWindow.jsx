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

export default function SellActionWindow({ stockName, initialProduct = "CNC", onClose }) {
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
  const [portfolioLoading, setPortfolioLoading] = useState(true);
  const [portfolioError, setPortfolioError] = useState("");
  const [msg, setMsg] = useState(null);
  const [holdings, setHoldings] = useState([]);
  const [positions, setPositions] = useState([]);
  const [stockSelected, setStockSelected] = useState(Boolean(stockName));

  const isMountedRef = useRef(true);
  const closeTimerRef = useRef(null);
  const pendingSubmissionRef = useRef({ fingerprint: null, key: null });

  useEffect(() => {
    isMountedRef.current = true;
    const controller = new AbortController();
    setPortfolioLoading(true);
    setPortfolioError("");
    Promise.all([
      api.get("/dashboard/holdings", { signal: controller.signal }),
      api.get("/dashboard/positions", { signal: controller.signal }),
    ])
      .then(([hRes, pRes]) => {
        if (isMountedRef.current) {
          setHoldings(hRes.data || []);
          setPositions(pRes.data || []);
        }
      })
      .catch((err) => {
        if (err.name !== "CanceledError" && err.code !== "ERR_CANCELED" && isMountedRef.current) {
          setPortfolioError(err.response?.data?.message || "Could not load portfolio quantities.");
        }
      })
      .finally(() => {
        if (isMountedRef.current) setPortfolioLoading(false);
      });

    return () => {
      isMountedRef.current = false;
      controller.abort();
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const activeHolding =
    form.product === "MIS"
      ? positions.find((p) => p.name === form.name) || null
      : holdings.find((h) => h.name === form.name) || null;

  const availableQty = activeHolding
    ? activeHolding.availableQty ?? Math.max(0, activeHolding.qty - (activeHolding.reservedQty || 0))
    : 0;

  const catalogueQuote = instruments.find((i) => i.symbol === form.name);
  const livePrice =
    (form.name && (prices[form.name]?.price ?? activeHolding?.price ?? catalogueQuote?.price)) || 0;

  useEffect(() => {
    if (form.orderType === "MARKET" && livePrice > 0) {
      setForm((p) => ({ ...p, price: Number(livePrice).toFixed(2) }));
    }
  }, [form.orderType, form.name, livePrice]);

  const parsedQty = parseWholeQty(form.qty);
  const effectivePrice =
    form.orderType === "MARKET" ? livePrice : parseFloat(form.price) || 0;
  const estimatedProceeds = parsedQty && effectivePrice > 0 ? parsedQty * effectivePrice : 0;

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
    if (availableQty < parsedQty) {
      setMsg({
        type: "error",
        text: `Insufficient ${form.product === "MIS" ? "MIS position" : "CNC holding"} quantity (available: ${availableQty}).`,
      });
      return;
    }

    const payload = {
      name: form.name,
      qty: parsedQty,
      mode: "SELL",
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
      aria-labelledby="sell-dialog-title"
      onClick={(e) => e.target === e.currentTarget && handleClose(false)}
    >
      <div
        className="action-window sell sell-window"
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
          <h3 id="sell-dialog-title" style={{ color: "var(--zerodha-red)", margin: 0 }}>
            Sell {form.name && <span style={{ fontWeight: 400, fontSize: 16 }}>— {form.name}</span>}
          </h3>
          <button
            type="button"
            aria-label="Close sell window"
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

        {portfolioError && (
          <div className="alert alert-error" style={{ marginBottom: 12 }}>
            <i className="fa fa-exclamation-circle" /> {portfolioError}
          </div>
        )}

        {!portfolioLoading && stockSelected && form.name && (
          activeHolding && availableQty > 0 ? (
            <div
              style={{
                background: "#fff5f5",
                border: "1px solid #fed7d7",
                borderRadius: "var(--radius-sm)",
                padding: "10px 14px",
                marginBottom: 16,
                fontSize: 13,
              }}
            >
              <span style={{ color: "var(--text-secondary)" }}>
                Available {form.product === "MIS" ? "MIS position" : "CNC holding"}:{" "}
              </span>
              <strong>{availableQty} shares</strong>
              {activeHolding.reservedQty > 0 && ` (${activeHolding.reservedQty} reserved in OPEN orders)`} · avg ₹
              {Number(activeHolding.avg).toFixed(2)}
            </div>
          ) : (
            <div
              style={{
                background: "#fffbeb",
                border: "1px solid #fde68a",
                borderRadius: "var(--radius-sm)",
                padding: "10px 14px",
                marginBottom: 16,
                fontSize: 13,
                color: "#92400e",
              }}
            >
              <i className="fa fa-exclamation-triangle" style={{ marginRight: 6 }} />
              No available {form.product === "MIS" ? "MIS position" : "CNC holding"} shares of {form.name}.
            </div>
          )
        )}

        {msg && (
          <div className={`alert alert-${msg.type}`} style={{ marginBottom: 14 }}>
            <i className={`fa fa-${msg.type === "success" ? "check-circle" : "exclamation-circle"}`} />
            {msg.text}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="sell-stock-search">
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
              <label htmlFor="sell-order-type">Order type</label>
              <select
                id="sell-order-type"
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
                  setMsg(null);
                }}
              >
                <option value="MARKET">MARKET</option>
                <option value="LIMIT">LIMIT</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="sell-product">Product</label>
              <select
                id="sell-product"
                className="form-control"
                value={form.product}
                disabled={loading}
                onChange={(e) => {
                  setForm((p) => ({ ...p, product: e.target.value }));
                  setMsg(null);
                }}
              >
                <option value="CNC">CNC (Holdings)</option>
                <option value="MIS">MIS (Positions)</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="sell-exchange">Exchange</label>
              <select
                id="sell-exchange"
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
              <label htmlFor="sell-qty">
                Quantity{" "}
                {activeHolding && (
                  <span style={{ color: "var(--text-muted)", fontSize: 11 }}>
                    max {availableQty}
                  </span>
                )}
              </label>
              <input
                id="sell-qty"
                type="number"
                className="form-control"
                min="1"
                step="1"
                max={availableQty > 0 ? availableQty : undefined}
                value={form.qty}
                disabled={loading}
                onChange={(e) => setForm((p) => ({ ...p, qty: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label htmlFor="sell-price">
                {form.orderType === "MARKET" ? "Simulated Market Price (₹)" : "Limit Price (₹)"}
              </label>
              <input
                id="sell-price"
                type="number"
                className="form-control"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={form.orderType === "MARKET" ? (livePrice > 0 ? Number(livePrice).toFixed(2) : "") : form.price}
                readOnly={form.orderType === "MARKET"}
                disabled={loading}
                style={form.orderType === "MARKET" ? { background: "#f8fafc", color: "#475569" } : undefined}
                onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
              />
            </div>
          </div>

          <div className="action-summary">
            <div className="row">
              <span>Estimated proceeds</span>
              <strong>₹{estimatedProceeds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>
            </div>
            {activeHolding && effectivePrice > 0 && parsedQty && (
              <div className="row" style={{ marginTop: 8 }}>
                <span>Estimated P&amp;L</span>
                {(() => {
                  const estPnl = (effectivePrice - Number(activeHolding.avg)) * parsedQty;
                  return (
                    <strong style={{ color: estPnl >= 0 ? "var(--zerodha-green)" : "var(--zerodha-red)" }}>
                      {estPnl >= 0 ? "+" : "-"}₹{Math.abs(estPnl).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </strong>
                  );
                })()}
              </div>
            )}
          </div>

          <button
            type="submit"
            style={{ width: "100%", justifyContent: "center", padding: 13 }}
            className="btn btn-danger"
            disabled={loading || !stockSelected || !parsedQty || availableQty < parsedQty}
          >
            {loading ? "Placing order..." : `Sell ${form.name || "stock"}`}
          </button>
        </form>
      </div>
    </div>
  );
}
