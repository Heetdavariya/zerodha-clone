import { useEffect, useState, useContext, useCallback } from "react";
import api from "../utils/api";
import useLivePrices from "../hooks/useLivePrices";
import GeneralContext from "../context/GeneralContext";
import { LoadingState, ErrorState, FeedStatusBadge } from "../components/StateFeedback";
import { Link } from "react-router-dom";
import { Doughnut } from "react-chartjs-2";
import { Chart as ChartJS, ArcElement, Tooltip, Legend } from "chart.js";

ChartJS.register(ArcElement, Tooltip, Legend);

export default function Summary() {
  const { refreshCount } = useContext(GeneralContext);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { prices, connectionStatus } = useLivePrices();

  const loadSummary = useCallback(() => {
    setLoading(true);
    setError("");
    api
      .get("/dashboard/summary")
      .then(({ data: resData }) => setData(resData))
      .catch((err) => {
        setError(err.response?.data?.message || "Failed to load portfolio summary.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, refreshCount]);

  if (loading) return <LoadingState message="Loading portfolio summary..." />;
  if (error) return <ErrorState message={error} onRetry={loadSummary} />;
  if (!data) return null;

  const funds = Number(data.funds || 0);
  const reservedFunds = Number(data.reservedFunds || 0);

  // Recompute live holdings & positions market value from live simulated prices
  const holdings = data.holdings || [];
  const positions = data.positions || [];

  const holdingsCurrent = holdings.reduce((sum, h) => {
    const livePrice = prices[h.name]?.price ?? h.price;
    return sum + livePrice * h.qty;
  }, 0);

  const positionsCurrent = positions.reduce((sum, p) => {
    const livePrice = prices[p.name]?.price ?? p.price;
    return sum + livePrice * p.qty;
  }, 0);

  const invested = Number(data.investedValue || 0);
  const current = Number((holdingsCurrent + positionsCurrent).toFixed(2));
  const pnl = Number((current - invested).toFixed(2));
  const pnlPct = invested > 0 ? ((pnl / invested) * 100).toFixed(2) : "0.00";
  const pnlPositive = pnl >= 0;

  // Mathematically consistent asset allocation: Available Cash + Reserved Cash + Holdings Value + Positions Value = Total Equity
  const totalPortfolioValue = Number((funds + reservedFunds + holdingsCurrent + positionsCurrent).toFixed(2));
  const hasAssets = totalPortfolioValue > 0;

  const breakdownRows = [
    { label: "Available virtual cash", value: funds, color: "#387ed1" },
    ...(reservedFunds > 0 ? [{ label: "Reserved in OPEN orders", value: reservedFunds, color: "#8b5cf6" }] : []),
    { label: "CNC Holdings (current)", value: Number(holdingsCurrent.toFixed(2)), color: "#f59e0b" },
    { label: "MIS Positions (current)", value: Number(positionsCurrent.toFixed(2)), color: "#10b981" },
  ];

  const donutData = {
    labels: breakdownRows.map((r) => r.label),
    datasets: [
      {
        data: breakdownRows.map((r) => Math.max(0, r.value)),
        backgroundColor: breakdownRows.map((r) => r.color),
        borderColor: breakdownRows.map(() => "#fff"),
        borderWidth: 3,
        hoverOffset: 8,
      },
    ],
  };

  const donutOptions = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: "68%",
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => ` ₹${ctx.raw.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
        },
      },
    },
  };

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 20,
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <div>
          <h2 style={{ fontSize: "clamp(18px, 4vw, 22px)", fontWeight: 700, margin: 0 }}>
            Portfolio overview
          </h2>
          <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
            Virtual funds and simulated holdings/positions combined
          </p>
        </div>
        <FeedStatusBadge status={connectionStatus} />
      </div>

      <div className="stat-cards">
        <div className="stat-card">
          <div className="label">Available virtual cash</div>
          <div className="value" style={{ color: "var(--zerodha-blue)" }}>
            ₹{funds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
          <div className="change">
            <Link to="/dashboard/funds" style={{ color: "var(--zerodha-blue)", fontSize: 12 }}>
              Add virtual funds →
            </Link>
          </div>
        </div>
        <div className="stat-card">
          <div className="label">Invested value (CNC + MIS)</div>
          <div className="value">₹{invested.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</div>
        </div>
        <div className="stat-card">
          <div className="label">Current value (simulated)</div>
          <div className="value">₹{current.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</div>
        </div>
        <div className="stat-card">
          <div className="label">Unrealized P&amp;L</div>
          <div
            className="value"
            style={{ color: pnlPositive ? "var(--zerodha-green)" : "var(--zerodha-red)" }}
          >
            {pnlPositive ? "+" : "-"}₹{Math.abs(pnl).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
          <div className={`change ${pnlPositive ? "up" : "down"}`}>
            {pnlPositive ? "▲" : "▼"} {Math.abs(Number(pnlPct)).toFixed(2)}%
          </div>
        </div>
      </div>

      <div
        className="summary-chart-row"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: 16,
          marginBottom: 16,
        }}
      >
        <div className="card">
          <div className="card-header">
            <span className="card-title">Asset allocation</span>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Cash + market value</span>
          </div>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            {!hasAssets ? (
              <div style={{ padding: "30px 0", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
                <i className="fa fa-chart-pie" style={{ fontSize: 32, opacity: 0.3, display: "block", marginBottom: 10 }} />
                Add virtual funds and buy simulated stocks to see your asset allocation
              </div>
            ) : (
              <>
                <div style={{ position: "relative", width: 160, height: 160 }}>
                  <Doughnut data={donutData} options={donutOptions} />
                  <div
                    style={{
                      position: "absolute",
                      top: "50%",
                      left: "50%",
                      transform: "translate(-50%,-50%)",
                      textAlign: "center",
                      pointerEvents: "none",
                    }}
                  >
                    <div style={{ fontSize: 10, color: "var(--text-muted)" }}>Total Equity</div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      ₹{totalPortfolioValue.toLocaleString("en-IN", { notation: "compact", maximumFractionDigits: 1 })}
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: 14, width: "100%" }}>
                  {breakdownRows.map((item) => (
                    <div
                      key={item.label}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "5px 0",
                        fontSize: 13,
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: "50%",
                            background: item.color,
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ color: "var(--text-secondary)" }}>{item.label}</span>
                      </div>
                      <strong>₹{item.value.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>
                    </div>
                  ))}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "7px 0 0",
                      fontSize: 13,
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>Total Simulated Equity</span>
                    <strong>₹{totalPortfolioValue.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="card-title">Recent orders</span>
            <Link to="/dashboard/orders" style={{ fontSize: 13, color: "var(--zerodha-blue)" }}>
              View all →
            </Link>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {!data.recentOrders?.length ? (
              <p style={{ padding: 20, color: "var(--text-muted)", fontSize: 14 }}>No orders yet.</p>
            ) : (
              data.recentOrders.map((o) => (
                <div
                  key={o._id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "12px 16px",
                    borderBottom: "1px solid var(--border)",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>
                      {o.name}{" "}
                      <span className="tag" style={{ marginLeft: 4 }}>
                        {o.product}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {o.qty} shares · ₹{Number(o.price).toFixed(2)} · {o.status}
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                    <span className={`badge badge-${o.mode.toLowerCase()}`}>{o.mode}</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      ₹{(o.qty * o.price).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div
        className="summary-bottom-row"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
        }}
      >
        <div className="card">
          <div className="card-header">
            <span className="card-title">CNC Holdings ({data.holdingsCount || 0})</span>
            <Link to="/dashboard/holdings" style={{ fontSize: 13, color: "var(--zerodha-blue)" }}>
              View all →
            </Link>
          </div>
          <div className="card-body" style={{ fontSize: 14, color: "var(--text-secondary)" }}>
            {data.holdingsCount > 0 ? (
              <>
                You hold <strong>{data.holdingsCount}</strong> delivery stocks currently valued at{" "}
                <strong>₹{holdingsCurrent.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>.
              </>
            ) : (
              "No holdings yet. Go to Markets to buy CNC stocks."
            )}
          </div>
        </div>
        <div className="card">
          <div className="card-header">
            <span className="card-title">MIS Positions ({data.positionsCount || 0})</span>
            <Link to="/dashboard/positions" style={{ fontSize: 13, color: "var(--zerodha-blue)" }}>
              View all →
            </Link>
          </div>
          <div className="card-body" style={{ fontSize: 14, color: "var(--text-secondary)" }}>
            {data.positionsCount > 0 ? (
              <>
                You have <strong>{data.positionsCount}</strong> open intraday positions valued at{" "}
                <strong>₹{positionsCurrent.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>.
              </>
            ) : (
              "No open positions. Buy with MIS product for intraday trades."
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
