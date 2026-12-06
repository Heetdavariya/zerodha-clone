import { useEffect, useState, useContext, useRef, useCallback } from "react";
import api from "../utils/api";
import GeneralContext from "../context/GeneralContext";
import useLivePrices from "../hooks/useLivePrices";
import { LoadingState, ErrorState, FeedStatusBadge } from "../components/StateFeedback";
import { Bar } from "react-chartjs-2";
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip, Legend } from "chart.js";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

export default function Positions() {
  const { refreshCount, openBuyWindow, openSellWindow } = useContext(GeneralContext);
  const [positions, setPositions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [flashMap, setFlashMap] = useState({});
  const [activeChart, setActiveChart] = useState("pnl");
  const prevPrices = useRef({});
  const timersRef = useRef({});
  const { prices, connectionStatus } = useLivePrices();

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    api
      .get("/dashboard/positions")
      .then(({ data }) => setPositions(Array.isArray(data) ? data : []))
      .catch((err) => setError(err.response?.data?.message || "Failed to load positions."))
      .finally(() => setLoading(false));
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
    setPositions((prev) =>
      prev.map((p) => {
        const live = prices[p.name];
        if (!live) return p;
        const old = prevPrices.current[p.name];
        if (old !== undefined && old !== live.price) {
          const dir = live.price > old ? "up" : "down";
          setFlashMap((f) => ({ ...f, [p.name]: dir }));
          if (timersRef.current[p.name]) clearTimeout(timersRef.current[p.name]);
          timersRef.current[p.name] = setTimeout(() => {
            setFlashMap((f) => ({ ...f, [p.name]: null }));
          }, 600);
        }
        prevPrices.current[p.name] = live.price;
        return {
          ...p,
          price: live.price,
          dayChangePercent: live.changePercent,
          dayIsDown: live.isDown,
        };
      })
    );
  }, [prices]);

  if (loading) return <LoadingState message="Loading MIS positions..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const totalPnl = positions.reduce((s, p) => s + (p.price - p.avg) * p.qty, 0);
  const pnlValues = positions.map((p) => Number(((p.price - p.avg) * p.qty).toFixed(2)));

  const pnlChartData = {
    labels: positions.map((p) => p.name),
    datasets: [
      {
        label: "Unrealized P&L (₹)",
        data: pnlValues,
        backgroundColor: pnlValues.map((v) =>
          v >= 0 ? "rgba(39,174,96,0.75)" : "rgba(231,76,60,0.75)"
        ),
        borderColor: pnlValues.map((v) => (v >= 0 ? "#1e8449" : "#c0392b")),
        borderWidth: 1.5,
        borderRadius: 6,
      },
    ],
  };

  const comparisonChartData = {
    labels: positions.map((p) => p.name),
    datasets: [
      {
        label: "Avg Entry Price (₹)",
        data: positions.map((p) => p.avg),
        backgroundColor: "rgba(56,126,209,0.75)",
        borderColor: "#387ed1",
        borderWidth: 1,
        borderRadius: 4,
      },
      {
        label: "Simulated LTP (₹)",
        data: positions.map((p) => p.price),
        backgroundColor: positions.map((p) =>
          p.price >= p.avg ? "rgba(39,174,96,0.75)" : "rgba(231,76,60,0.75)"
        ),
        borderColor: positions.map((p) => (p.price >= p.avg ? "#1e8449" : "#c0392b")),
        borderWidth: 1,
        borderRadius: 4,
      },
    ],
  };

  const commonOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: activeChart === "ltp",
        position: "top",
        labels: { font: { size: 12 }, boxWidth: 12, padding: 16 },
      },
      tooltip: {
        callbacks: {
          label: (ctx) => ` ₹${ctx.raw.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
        },
      },
    },
    scales: {
      x: { ticks: { font: { size: 11 }, maxRotation: 30 }, grid: { display: false } },
      y: {
        ticks: { font: { size: 11 }, callback: (v) => `₹${v.toLocaleString("en-IN")}` },
        grid: { color: "#f0f0f0" },
      },
    },
  };

  return (
    <div>
      <div
        className="page-header"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 style={{ fontSize: "clamp(16px, 4vw, 22px)", fontWeight: 700, margin: 0 }}>
            MIS Positions ({positions.length})
          </h2>
          <FeedStatusBadge status={connectionStatus} />
        </div>
        {positions.length > 0 && (
          <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>
            Total Unrealized P&amp;L:{" "}
            <span
              style={{
                fontWeight: 700,
                color: totalPnl >= 0 ? "var(--zerodha-green)" : "var(--zerodha-red)",
              }}
            >
              {totalPnl >= 0 ? "+" : "-"}₹{Math.abs(totalPnl).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </span>
          </div>
        )}
      </div>

      {positions.length === 0 ? (
        <div className="empty-state">
          <i className="fa fa-exchange-alt" />
          <p>No open positions. Intraday (MIS) trades appear here.</p>
        </div>
      ) : (
        <>
          <div className="card" style={{ marginBottom: 20 }}>
            <div className="card-header" style={{ flexWrap: "wrap", gap: 10 }}>
              <span className="card-title">Current Position Snapshot (Simulated)</span>
              <div style={{ display: "flex", gap: 6 }}>
                {[
                  { key: "pnl", label: "P&L Bar" },
                  { key: "ltp", label: "Entry vs Sim. LTP" },
                ].map((tab) => (
                  <button
                    type="button"
                    key={tab.key}
                    onClick={() => setActiveChart(tab.key)}
                    style={{
                      padding: "5px 14px",
                      borderRadius: "var(--radius-sm)",
                      fontSize: 12,
                      fontWeight: 600,
                      border: "none",
                      cursor: "pointer",
                      background:
                        activeChart === tab.key ? "var(--zerodha-blue)" : "var(--bg-secondary)",
                      color: activeChart === tab.key ? "#fff" : "var(--text-secondary)",
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="card-body">
              <div style={{ height: "clamp(160px, 28vw, 240px)", position: "relative" }}>
                <Bar
                  data={activeChart === "pnl" ? pnlChartData : comparisonChartData}
                  options={commonOptions}
                />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="table-wrap">
              <table style={{ minWidth: 680 }}>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Stock</th>
                    <th>Qty</th>
                    <th>Avg entry</th>
                    <th>Sim. LTP</th>
                    <th>Net P&amp;L</th>
                    <th>Return vs Avg</th>
                    <th>Session Chg%</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((p) => {
                    const invested = p.avg * p.qty;
                    const pnl = (p.price - p.avg) * p.qty;
                    const returnPct = invested > 0 ? ((pnl / invested) * 100).toFixed(2) : "0.00";
                    const flash = flashMap[p.name];
                    return (
                      <tr
                        key={p._id}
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
                          <span className="tag">{p.product}</span>
                        </td>
                        <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{p.name}</td>
                        <td>
                          {p.qty}
                          {p.reservedQty > 0 && (
                            <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
                              {p.reservedQty} reserved
                            </div>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>₹{Number(p.avg).toFixed(2)}</td>
                        <td
                          style={{
                            fontWeight: 700,
                            whiteSpace: "nowrap",
                            transition: "color 0.3s",
                            color:
                              flash === "up"
                                ? "var(--zerodha-green)"
                                : flash === "down"
                                ? "var(--zerodha-red)"
                                : "inherit",
                          }}
                        >
                          ₹{Number(p.price).toFixed(2)}
                          {flash && (
                            <span style={{ marginLeft: 4, fontSize: 10 }}>
                              {flash === "up" ? "▲" : "▼"}
                            </span>
                          )}
                        </td>
                        <td className={pnl >= 0 ? "gain" : "loss"} style={{ whiteSpace: "nowrap" }}>
                          {pnl >= 0 ? "+" : "-"}₹{Math.abs(pnl).toFixed(2)}
                        </td>
                        <td
                          className={Number(returnPct) >= 0 ? "gain" : "loss"}
                          style={{ whiteSpace: "nowrap" }}
                        >
                          {Number(returnPct) >= 0 ? "+" : ""}
                          {returnPct}%
                        </td>
                        <td className={p.dayIsDown ? "loss" : "gain"} style={{ whiteSpace: "nowrap" }}>
                          {p.dayChangePercent || "0.00%"}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => openBuyWindow(p.name, "MIS")}
                            >
                              Buy
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => openSellWindow(p.name, "MIS")}
                            >
                              Sell
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
