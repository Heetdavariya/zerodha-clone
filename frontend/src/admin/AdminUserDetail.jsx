import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../utils/api";
import { LoadingState, ErrorState } from "../components/StateFeedback";

export default function AdminUserDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editFunds, setEditFunds] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    api
      .get(`/admin/users/${id}`)
      .then(({ data: resData }) => {
        setData(resData);
        setEditFunds(String(resData.user?.funds ?? 0));
      })
      .catch((err) => {
        setError(err.response?.data?.message || "Failed to load user details.");
      })
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const updateUser = async (updates) => {
    setSaving(true);
    setMsg(null);
    try {
      await api.put(`/admin/users/${id}`, updates);
      setMsg({ type: "success", text: "User updated successfully." });
      load();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.message || "Update failed." });
    } finally {
      setSaving(false);
    }
  };

  const handleSetFunds = () => {
    const parsed = Number(editFunds);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setMsg({ type: "error", text: "Virtual funds must be a non-negative number." });
      return;
    }
    updateUser({ funds: parsed });
  };

  const handleDeleteUser = async () => {
    if (!data?.user) return;
    if (!window.confirm(`Delete trader "${data.user.name}" and all their records? This cannot be undone.`)) {
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      await api.delete(`/admin/users/${id}`);
      navigate("/admin/users");
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.message || "Delete failed." });
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="admin-content">
        <LoadingState message="Loading trader profile..." />
      </div>
    );
  }
  if (error) {
    return (
      <div className="admin-content">
        <div style={{ marginBottom: 16 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate("/admin/users")}>
            <i className="fa fa-arrow-left" /> Back to Users
          </button>
        </div>
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!data?.user) return null;

  const { user, orders = [], holdings = [], positions = [], ledger = [] } = data;
  const initials =
    user.name
      ?.split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "TR";

  return (
    <div className="admin-content">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20, flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate("/admin/users")}>
            <i className="fa fa-arrow-left" /> Back
          </button>
          <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Trader detail</h2>
        </div>
        <button type="button" className="btn btn-danger btn-sm" disabled={saving} onClick={handleDeleteUser}>
          <i className="fa fa-trash" /> Delete trader
        </button>
      </div>

      {msg && (
        <div className={`alert alert-${msg.type}`} style={{ marginBottom: 20, maxWidth: 640 }}>
          <i className={`fa fa-${msg.type === "success" ? "check-circle" : "exclamation-circle"}`} />
          {msg.text}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 24 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="card">
            <div className="card-body" style={{ textAlign: "center", padding: "28px 24px" }}>
              <div
                style={{
                  width: 64,
                  height: 64,
                  background: "var(--zerodha-blue)",
                  color: "#fff",
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 24,
                  fontWeight: 700,
                  margin: "0 auto 14px",
                }}
              >
                {initials}
              </div>
              <h3 style={{ fontSize: 18, fontWeight: 700 }}>{user.name}</h3>
              <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 4 }}>{user.email}</p>
              <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 12 }}>
                <span className={`badge badge-${user.kycStatus}`}>{user.kycStatus.toUpperCase()}</span>
                <span className={`badge badge-${user.isActive ? "active" : "inactive"}`}>
                  {user.isActive ? "Active" : "Inactive"}
                </span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Account info</span>
            </div>
            <div className="card-body" style={{ fontSize: 14 }}>
              {[
                ["User ID", String(user._id).slice(-8).toUpperCase()],
                ["Phone", user.phone || "—"],
                ["Available Virtual Funds", `₹${Number(user.funds || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`],
                ["Reserved Funds", `₹${Number(user.reservedFunds || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`],
                ["Registered", new Date(user.createdAt).toLocaleDateString("en-IN")],
                ["Last login", user.lastLogin ? new Date(user.lastLogin).toLocaleDateString("en-IN") : "Never"],
                ["CNC Holdings", `${holdings.length} stocks`],
                ["MIS Positions", `${positions.length} positions`],
              ].map(([k, v]) => (
                <div
                  key={k}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    padding: "8px 0",
                    borderBottom: "1px solid var(--border)",
                  }}
                >
                  <span style={{ color: "var(--text-muted)" }}>{k}</span>
                  <span style={{ fontWeight: 500 }}>{v}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Manage trader</span>
            </div>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 14 }}>Account active</span>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={user.isActive}
                    disabled={saving}
                    onChange={() => updateUser({ isActive: !user.isActive })}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
              <div>
                <label htmlFor="admin-kyc-select" style={{ fontSize: 13, display: "block", marginBottom: 6, color: "var(--text-secondary)" }}>
                  Verification status
                </label>
                <select
                  id="admin-kyc-select"
                  className="filter-select"
                  style={{ width: "100%" }}
                  value={user.kycStatus}
                  disabled={saving}
                  onChange={(e) => updateUser({ kycStatus: e.target.value })}
                >
                  <option value="pending">Pending</option>
                  <option value="verified">Verified</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
              <div>
                <label htmlFor="admin-funds-input" style={{ fontSize: 13, display: "block", marginBottom: 6, color: "var(--text-secondary)" }}>
                  Set available virtual funds (₹)
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    id="admin-funds-input"
                    type="number"
                    min="0"
                    step="0.01"
                    className="form-control"
                    value={editFunds}
                    onChange={(e) => setEditFunds(e.target.value)}
                  />
                  <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={handleSetFunds}>
                    Set
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="card">
            <div className="card-header">
              <span className="card-title">CNC Holdings ({holdings.length})</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Stock</th>
                    <th>Qty</th>
                    <th>Avg</th>
                    <th>Ref Price</th>
                    <th>P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={{ textAlign: "center", padding: 20, color: "var(--text-muted)" }}>
                        No holdings
                      </td>
                    </tr>
                  ) : (
                    holdings.map((h) => {
                      const pnl = (h.price - h.avg) * h.qty;
                      return (
                        <tr key={h._id}>
                          <td style={{ fontWeight: 600 }}>{h.name}</td>
                          <td>{h.qty}</td>
                          <td>₹{Number(h.avg).toFixed(2)}</td>
                          <td>₹{Number(h.price).toFixed(2)}</td>
                          <td className={pnl >= 0 ? "gain" : "loss"}>
                            {pnl >= 0 ? "+" : "-"}₹{Math.abs(pnl).toFixed(2)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">MIS Positions ({positions.length})</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Stock</th>
                    <th>Qty</th>
                    <th>Avg</th>
                    <th>Ref Price</th>
                    <th>P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={{ textAlign: "center", padding: 20, color: "var(--text-muted)" }}>
                        No open positions
                      </td>
                    </tr>
                  ) : (
                    positions.map((p) => {
                      const pnl = (p.price - p.avg) * p.qty;
                      return (
                        <tr key={p._id}>
                          <td style={{ fontWeight: 600 }}>{p.name}</td>
                          <td>{p.qty}</td>
                          <td>₹{Number(p.avg).toFixed(2)}</td>
                          <td>₹{Number(p.price).toFixed(2)}</td>
                          <td className={pnl >= 0 ? "gain" : "loss"}>
                            {pnl >= 0 ? "+" : "-"}₹{Math.abs(pnl).toFixed(2)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Recent orders ({data.ordersTotal ?? orders.length})</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Stock</th>
                    <th>Mode</th>
                    <th>Product</th>
                    <th>Qty</th>
                    <th>Price</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ textAlign: "center", padding: 20, color: "var(--text-muted)" }}>
                        No orders
                      </td>
                    </tr>
                  ) : (
                    orders.map((o) => (
                      <tr key={o._id}>
                        <td style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          {new Date(o.createdAt).toLocaleDateString("en-IN")}
                        </td>
                        <td style={{ fontWeight: 600 }}>{o.name}</td>
                        <td>
                          <span className={`badge badge-${o.mode.toLowerCase()}`}>{o.mode}</span>
                        </td>
                        <td>
                          <span className="tag">{o.product}</span>
                        </td>
                        <td>{o.qty}</td>
                        <td>₹{Number(o.price).toFixed(2)}</td>
                        <td>
                          <span className={`badge badge-${o.status.toLowerCase()}`}>{o.status}</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Recent ledger ({ledger.length})</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Description</th>
                    <th>Amount</th>
                    <th>Balance After</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.length === 0 ? (
                    <tr>
                      <td colSpan="4" style={{ textAlign: "center", padding: 20, color: "var(--text-muted)" }}>
                        No ledger entries
                      </td>
                    </tr>
                  ) : (
                    ledger.map((e) => (
                      <tr key={e._id}>
                        <td>
                          <span className="tag">{e.type}</span>
                        </td>
                        <td style={{ fontSize: 12 }}>{e.description}</td>
                        <td className={e.amount > 0 ? "gain" : e.amount < 0 ? "loss" : ""}>
                          {e.amount > 0 ? "+" : e.amount < 0 ? "-" : ""}₹{Math.abs(e.amount).toFixed(2)}
                        </td>
                        <td>₹{Number(e.balanceAfter).toFixed(2)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
