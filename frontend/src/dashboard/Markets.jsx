import { useState, useContext, useEffect, useRef, useCallback } from "react";
import GeneralContext from "../context/GeneralContext";
import api from "../utils/api";
import useLivePrices from "../hooks/useLivePrices";
import useMarketCatalogue from "../hooks/useMarketCatalogue";
import { LoadingState, ErrorState, FeedStatusBadge } from "../components/StateFeedback";

function SessionRangeBar({ price, dayLow, dayHigh }) {
  const low = Number(dayLow ?? price);
  const high = Number(dayHigh ?? price);
  const span = high - low;
  const pct = span > 0 ? Math.min(100, Math.max(0, ((price - low) / span) * 100)) : 50;
  const color = pct < 33 ? "#ef4444" : pct < 66 ? "#f59e0b" : "#22c55e";

  return (
    <div style={{ minWidth: 115 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 10,
          color: "var(--text-muted)",
          marginBottom: 3,
        }}
      >
        <span>₹{low.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
        <span>₹{high.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
      </div>
      <div style={{ height: 5, background: "#e5e7eb", borderRadius: 99, position: "relative" }}>
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            height: "100%",
            width: `${pct}%`,
            background: color,
            borderRadius: 99,
            transition: "width 0.3s",
          }}
        />
      </div>
    </div>
  );
}

export default function Markets() {
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("symbol");
  const [sortDir, setSortDir] = useState("asc");
  const [watchlist, setWatchlist] = useState([]);
  const [adding, setAdding] = useState(null);
  const [actionError, setActionError] = useState("");
  const [flashMap, setFlashMap] = useState({});
  const prevPrices = useRef({});
  const flashTimerRef = useRef(null);

  const { openBuyWindow, openSellWindow, triggerRefresh, refreshCount } = useContext(GeneralContext);
  const { prices, connectionStatus } = useLivePrices();
  const { instruments, loading, error, reload } = useMarketCatalogue();

  const loadWatchlist = useCallback(() => {
    api
      .get("/dashboard/watchlist")
      .then(({ data }) => setWatchlist((data || []).map((w) => w.name)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadWatchlist();
  }, [loadWatchlist, refreshCount]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!prices || Object.keys(prices).length === 0) return;
    const newFlashes = {};
    for (const [symbol, data] of Object.entries(prices)) {
      const old = prevPrices.current[symbol];
      if (old !== undefined && old !== data.price) {
        newFlashes[symbol] = data.price > old ? "up" : "down";
      }
      prevPrices.current[symbol] = data.price;
    }
    if (Object.keys(newFlashes).length > 0) {
      setFlashMap((f) => ({ ...f, ...newFlashes }));
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => {
        setFlashMap((f) => {
          const copy = { ...f };
          for (const s of Object.keys(newFlashes)) delete copy[s];
          return copy;
        });
      }, 500);
    }
  }, [prices]);

  const addToWatchlist = async (stock) => {
    setAdding(stock.symbol);
    setActionError("");
    try {
      await api.post("/dashboard/watchlist", {
        symbol: stock.symbol,
        exchange: stock.primaryExchange || "NSE",
      });
      setWatchlist((prev) => (prev.includes(stock.symbol) ? prev : [...prev, stock.symbol]));
      triggerRefresh();
    } catch (err) {
      setActionError(err.response?.data?.message || "Failed to add to watchlist.");
    } finally {
      setAdding(null);
    }
  };

  const getLiveQuote = (stock) => {
    const live = prices[stock.symbol];
    if (live) {
      return {
        price: live.price,
        pct: live.changePercent,
        isDown: live.isDown,
        dayLow: live.dayLow ?? stock.dayLow ?? live.price,
        dayHigh: live.dayHigh ?? stock.dayHigh ?? live.price,
      };
    }
    return {
      price: stock.price,
      pct: stock.changePercent || "0.00%",
      isDown: Boolean(stock.isDown),
      dayLow: stock.dayLow ?? stock.price,
      dayHigh: stock.dayHigh ?? stock.price,
    };
  };

  const q = search.trim().toUpperCase();
  const filtered = instruments.filter(
    (s) =>
      !q ||
      s.symbol.includes(q) ||
      s.name.toUpperCase().includes(q) ||
      (s.sector && s.sector.toUpperCase().includes(q))
  );

  // Sort using the exact same live displayed price
  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === "symbol") {
      return sortDir === "asc" ? a.symbol.localeCompare(b.symbol) : b.symbol.localeCompare(a.symbol);
    }
    const priceA = getLiveQuote(a).price;
    const priceB = getLiveQuote(b).price;
    return sortDir === "asc" ? priceA - priceB : priceB - priceA;
  });

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(col);
      setSortDir("asc");
    }
  };

  const SortIcon = ({ col }) => {
    if (sortBy !== col) return <i className="fa fa-sort" style={{ opacity: 0.3, marginLeft: 4 }} />;
    return (
      <i
        className={`fa fa-sort-${sortDir === "asc" ? "up" : "down"}`}
        style={{ marginLeft: 4, color: "var(--zerodha-blue)" }}
      />
    );
  };

  if (loading && instruments.length === 0) return <LoadingState message="Loading simulated instruments..." />;
  if (error && instruments.length === 0) return <ErrorState message={error} onRetry={reload} />;

  const gainersCount = instruments.filter((s) => !getLiveQuote(s).isDown).length;
  const losersCount = instruments.length - gainersCount;

  return (
    <div>
      <div
        className="markets-header"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
          gap: 12,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: "clamp(16px, 4vw, 22px)", fontWeight: 700, margin: 0 }}>
              Market Watch
            </h2>
            <FeedStatusBadge status={connectionStatus} />
          </div>
          <p style={{ color: "var(--text-muted)", fontSize: 12, marginTop: 3 }}>
            {instruments.length} canonical simulated NSE/BSE equities · Prices are synthetic for paper trading
          </p>
        </div>
        <div style={{ position: "relative", width: "100%", maxWidth: 260 }}>
          <i
            className="fa fa-search"
            style={{
              position: "absolute",
              left: 10,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-muted)",
              fontSize: 13,
            }}
          />
          <input
            aria-label="Search market instruments"
            className="form-control"
            style={{ paddingLeft: 32 }}
            placeholder="Search symbol, company, sector..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {actionError && (
        <div className="alert alert-error" style={{ marginBottom: 14 }}>
          <i className="fa fa-exclamation-circle" /> {actionError}
        </div>
      )}

      <div className="markets-stats" style={{ display: "flex", gap: 10, marginBottom: 16 }}>
        {[
          { label: "Total instruments", value: instruments.length, color: "var(--zerodha-blue)" },
          { label: "Session gainers", value: gainersCount, color: "var(--zerodha-green)" },
          { label: "Session losers", value: losersCount, color: "var(--zerodha-red)" },
          { label: "Watchlist", value: watchlist.length, color: "#9b59b6" },
        ].map((s) => (
          <div
            key={s.label}
            style={{
              background: "#fff",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-sm)",
              padding: "10px 14px",
              flex: 1,
              textAlign: "center",
              minWidth: 0,
            }}
          >
            <div style={{ fontSize: "clamp(16px, 3vw, 22px)", fontWeight: 700, color: s.color }}>
              {s.value}
            </div>
            <div
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                marginTop: 2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {s.label}
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="table-wrap">
          <table style={{ tableLayout: "fixed", minWidth: 650 }}>
            <thead>
              <tr>
                <th style={{ cursor: "pointer", width: 115 }} onClick={() => toggleSort("symbol")}>
                  Symbol <SortIcon col="symbol" />
                </th>
                <th style={{ width: "auto", minWidth: 140 }}>Company</th>
                <th style={{ width: 70 }}>Exch</th>
                <th style={{ cursor: "pointer", width: 120 }} onClick={() => toggleSort("price")}>
                  Sim. Price <SortIcon col="price" />
                </th>
                <th style={{ width: 85 }}>Session %</th>
                <th style={{ width: 165 }} className="hide-sm">
                  Session Range (Sim.)
                </th>
                <th style={{ width: 175 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr>
                  <td colSpan="7" style={{ textAlign: "center", padding: 40, color: "var(--text-muted)" }}>
                    No instruments found for "{search}"
                  </td>
                </tr>
              ) : (
                sorted.map((stock) => {
                  const { price, pct, isDown, dayLow, dayHigh } = getLiveQuote(stock);
                  const flash = flashMap[stock.symbol];
                  const alreadyAdded = watchlist.includes(stock.symbol);
                  return (
                    <tr
                      key={stock.symbol}
                      style={{
                        transition: "background 0.3s",
                        background:
                          flash === "up"
                            ? "rgba(34,197,94,0.10)"
                            : flash === "down"
                            ? "rgba(239,68,68,0.10)"
                            : "",
                      }}
                    >
                      <td>
                        <span style={{ fontWeight: 700, fontSize: 13, color: "var(--zerodha-blue)" }}>
                          {stock.symbol}
                        </span>
                      </td>
                      <td
                        style={{
                          fontSize: 12,
                          color: "var(--text-secondary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={stock.name}
                      >
                        {stock.name}
                      </td>
                      <td>
                        <span
                          style={{
                            fontSize: 10,
                            background: "#e8f0fe",
                            color: "#1a56db",
                            padding: "2px 6px",
                            borderRadius: 20,
                            fontWeight: 600,
                          }}
                        >
                          {stock.primaryExchange || "NSE"}
                        </span>
                      </td>
                      <td
                        style={{
                          fontWeight: 700,
                          fontSize: 13,
                          transition: "color 0.3s",
                          color:
                            flash === "up"
                              ? "var(--zerodha-green)"
                              : flash === "down"
                              ? "var(--zerodha-red)"
                              : "inherit",
                        }}
                      >
                        ₹{Number(price).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                        {flash && (
                          <span style={{ marginLeft: 3, fontSize: 10 }}>
                            {flash === "up" ? "▲" : "▼"}
                          </span>
                        )}
                      </td>
                      <td>
                        <span
                          style={{
                            color: isDown ? "var(--zerodha-red)" : "var(--zerodha-green)",
                            fontWeight: 600,
                            fontSize: 12,
                          }}
                        >
                          {pct}
                        </span>
                      </td>
                      <td className="hide-sm">
                        <SessionRangeBar price={price} dayLow={dayLow} dayHigh={dayHigh} />
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "nowrap" }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => openBuyWindow(stock.symbol, "CNC")}
                            style={{ padding: "4px 10px", fontSize: 12 }}
                          >
                            B
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => openSellWindow(stock.symbol, "CNC")}
                            style={{ padding: "4px 10px", fontSize: 12 }}
                          >
                            S
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => !alreadyAdded && addToWatchlist(stock)}
                            disabled={alreadyAdded || adding === stock.symbol}
                            style={{
                              padding: "4px 8px",
                              fontSize: 11,
                              background: alreadyAdded ? "#f0fdf4" : "#fff",
                              color: alreadyAdded ? "var(--zerodha-green)" : "var(--text-muted)",
                              border: `1px solid ${alreadyAdded ? "var(--zerodha-green)" : "var(--border)"}`,
                              borderRadius: "var(--radius-sm)",
                              cursor: alreadyAdded ? "default" : "pointer",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {adding === stock.symbol ? (
                              <i className="fa fa-spinner fa-spin" />
                            ) : alreadyAdded ? (
                              <i className="fa fa-check" aria-label="In watchlist" />
                            ) : (
                              <>
                                <i className="fa fa-plus" /> Watch
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
