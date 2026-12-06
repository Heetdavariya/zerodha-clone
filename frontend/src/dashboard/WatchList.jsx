import { useEffect, useState, useContext, useRef, useCallback } from "react";
import api from "../utils/api";
import GeneralContext from "../context/GeneralContext";
import useLivePrices from "../hooks/useLivePrices";

export default function WatchList() {
  const [list, setList] = useState([]);
  const [error, setError] = useState("");
  const [flashMap, setFlashMap] = useState({});
  const prevPrices = useRef({});
  const timersRef = useRef({});
  const { openBuyWindow, openSellWindow, refreshCount, triggerRefresh } = useContext(GeneralContext);
  const { prices } = useLivePrices();

  const load = useCallback(async () => {
    setError("");
    try {
      const { data } = await api.get("/dashboard/watchlist");
      setList(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load watchlist.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshCount]);

  useEffect(() => {
    return () => {
      Object.values(timersRef.current).forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    if (!prices || Object.keys(prices).length === 0) return;
    setList((prev) =>
      prev.map((item) => {
        const live = prices[item.name];
        if (!live) return item;

        const oldPrice = prevPrices.current[item.name];
        if (oldPrice !== undefined && oldPrice !== live.price) {
          const dir = live.price > oldPrice ? "up" : "down";
          setFlashMap((f) => ({ ...f, [item.name]: dir }));
          if (timersRef.current[item.name]) clearTimeout(timersRef.current[item.name]);
          timersRef.current[item.name] = setTimeout(() => {
            setFlashMap((f) => ({ ...f, [item.name]: null }));
          }, 600);
        }
        prevPrices.current[item.name] = live.price;

        return {
          ...item,
          price: live.price,
          change: live.change,
          changePercent: live.changePercent,
          isDown: live.isDown,
        };
      })
    );
  }, [prices]);

  const remove = async (id) => {
    try {
      await api.delete(`/dashboard/watchlist/${id}`);
      triggerRefresh();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to remove item.");
    }
  };

  return (
    <aside className="watchlist-panel" aria-label="Watchlist">
      <div className="watchlist-header">
        <h3>Watchlist</h3>
      </div>
      <div style={{ flex: 1, overflowY: "auto" }}>
        {error && (
          <div style={{ padding: "10px 12px", fontSize: 12, color: "#b91c1c", background: "#fff5f5" }}>
            {error}{" "}
            <button
              type="button"
              onClick={load}
              style={{ background: "none", border: "none", color: "var(--zerodha-blue)", textDecoration: "underline" }}
            >
              Retry
            </button>
          </div>
        )}
        {list.length === 0 && !error ? (
          <div style={{ padding: "24px 16px", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
            <i className="fa fa-eye" style={{ fontSize: 24, display: "block", marginBottom: 8, opacity: 0.4 }} />
            <div>No stocks yet</div>
            <div style={{ marginTop: 8, fontSize: 12, lineHeight: 1.5 }}>
              Go to <strong>Markets</strong> page and click <strong>+ Watch</strong> on any stock
            </div>
          </div>
        ) : (
          list.map((item) => {
            const flash = flashMap[item.name];
            return (
              <div
                className="watchlist-item"
                key={item._id}
                style={{
                  transition: "background 0.3s",
                  background:
                    flash === "up"
                      ? "rgba(34,197,94,0.12)"
                      : flash === "down"
                      ? "rgba(239,68,68,0.12)"
                      : "",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div>
                    <div className="stock-name">{item.name}</div>
                    <div
                      className="stock-price"
                      style={{
                        color: item.isDown ? "var(--zerodha-red)" : "var(--zerodha-green)",
                        transition: "color 0.3s",
                      }}
                    >
                      ₹{Number(item.price || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      {flash && (
                        <span style={{ marginLeft: 4, fontSize: 10, opacity: 0.8 }}>
                          {flash === "up" ? "▲" : "▼"}
                        </span>
                      )}
                    </div>
                    <div className={`stock-change ${item.isDown ? "loss" : "gain"}`}>{item.changePercent}</div>
                  </div>
                  <div className="watchlist-actions">
                    <button
                      type="button"
                      className="wl-btn wl-buy"
                      onClick={() => openBuyWindow(item.name, "CNC")}
                      title={`Buy ${item.name}`}
                      aria-label={`Buy ${item.name}`}
                    >
                      B
                    </button>
                    <button
                      type="button"
                      className="wl-btn wl-sell"
                      onClick={() => openSellWindow(item.name, "CNC")}
                      title={`Sell ${item.name}`}
                      aria-label={`Sell ${item.name}`}
                    >
                      S
                    </button>
                    <button
                      type="button"
                      className="wl-btn"
                      style={{ background: "#f5f5f5", color: "#666" }}
                      onClick={() => remove(item._id)}
                      title={`Remove ${item.name}`}
                      aria-label={`Remove ${item.name} from watchlist`}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      <div
        style={{
          padding: "10px 14px",
          borderTop: "1px solid var(--border)",
          fontSize: 11,
          color: "var(--text-muted)",
          textAlign: "center",
        }}
      >
        Simulated prices · Add from <strong>Markets</strong>
      </div>
    </aside>
  );
}
