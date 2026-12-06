import { useEffect, useState, useCallback } from "react";
import api from "../utils/api";
import { LoadingState, ErrorState } from "../components/StateFeedback";
import { Bar } from "react-chartjs-2";
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend } from "chart.js";

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

export default function AdminDashboard() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    api
      .get("/admin/stats")
      .then(({ data }) => setStats(data))
      .catch((err) => setError(err.response?.data?.message || "Failed to load admin statistics."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="admin-content">
        <LoadingState message="Loading platform stats..." />
      </div>
    );
  }
  if (error) {
    return (
      <div className="admin-content">
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!stats) return null;

  const statCards = [
    { label: "Total traders", value: stats.totalUsers, icon: "fa-users", cls: "icon-blue" },
    { label: "Active traders", value: stats.activeUsers, icon: "fa-user-check", cls: "icon-green" },
    { label: "Total orders", value: stats.totalOrders, icon: "fa-shopping-cart", cls: "icon-purple" },
    { label: "Orders today (UTC)", value: stats.todayOrders, icon: "fa-calendar-day", cls: "icon-orange" },
    { label: "New traders today (UTC)", value: stats.newUsersToday, icon: "fa-user-plus", cls: "icon-green" },
    { label: "Pending verification", value: stats.pendingKyc, icon: "fa-id-card", cls: "icon-red" },
  ];

  // Build last 7 UTC days to match server UTC aggregation
  const now = new Date();
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    const found = (stats.usersByDay || []).find((x) => x._id === key);
    last7.push({
      date: d.toLocaleDateString("en-IN", { timeZone: "UTC", month: "short", day: "numeric" }),
      count: found ? found.count : 0,
    });
  }

  const chartData = {
    labels: last7.map((d) => d.date),
    datasets: [
      {
        label: "New traders",
        data: last7.map((d) => d.count),
        backgroundColor: "rgba(56,126,209,0.7)",
        borderColor: "#387ed1",
        borderWidth: 1.5,
        borderRadius: 6,
      },
    ],
  };

  const chartOptions = {
    responsive: true,
    plugins: { legend: { display: false }, title: { display: false } },
    scales: {
      y: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 12 } }, grid: { color: "#f0f0f0" } },
      x: { ticks: { font: { size: 12 } }, grid: { display: false } },
    },
  };

  return (
    <div className="admin-content">
      <div className="admin-stat-grid">
        {statCards.map((s) => (
          <div className="admin-stat" key={s.label}>
            <div className={`admin-stat-icon ${s.cls}`}>
              <i className={`fa ${s.icon}`} aria-hidden="true" />
            </div>
            <div className="admin-stat-info">
              <div className="value">{Number(s.value || 0).toLocaleString("en-IN")}</div>
              <div className="label">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 20 }}>
        <div className="card">
          <div className="card-header">
            <span className="card-title">Trader registrations — last 7 days (UTC)</span>
          </div>
          <div className="card-body">
            <Bar data={chartData} options={chartOptions} height={100} />
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="card-title">Order status &amp; mode breakdown</span>
          </div>
          <div className="card-body">
            {[
              { label: "Executed orders", value: stats.executedOrders ?? 0, color: "var(--zerodha-green)" },
              { label: "Open (pending limit)", value: stats.openOrders ?? 0, color: "var(--zerodha-orange)" },
              { label: "Cancelled orders", value: stats.cancelledOrders ?? 0, color: "#94a3b8" },
              { label: "Buy orders", value: stats.buyOrders ?? 0, color: "var(--zerodha-blue)" },
              { label: "Sell orders", value: stats.sellOrders ?? 0, color: "var(--zerodha-red)" },
            ].map((item) => {
              const pct = stats.totalOrders ? Math.round((item.value / stats.totalOrders) * 100) : 0;
              return (
                <div key={item.label} style={{ marginBottom: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 5 }}>
                    <span style={{ color: "var(--text-secondary)" }}>{item.label}</span>
                    <strong>{item.value}</strong>
                  </div>
                  <div style={{ height: 6, background: "#f0f0f0", borderRadius: 3 }}>
                    <div
                      style={{
                        height: "100%",
                        width: `${pct}%`,
                        background: item.color,
                        borderRadius: 3,
                        transition: "width 0.4s ease",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
