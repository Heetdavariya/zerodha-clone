import { useEffect, useState, useContext, useCallback } from "react";
import api from "../utils/api";
import GeneralContext from "../context/GeneralContext";
import { LoadingState, ErrorState } from "../components/StateFeedback";

export default function Orders() {
  const { refreshCount, openBuyWindow, triggerRefresh } = useContext(GeneralContext);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState(null);
  const [cancellingId, setCancellingId] = useState(null);
  const [filter, setFilter] = useState("ALL");

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    api
      .get("/dashboard/orders")
      .then(({ data }) => setOrders(Array.isArray(data) ? data : []))
      .catch((err) => setError(err.response?.data?.message || "Failed to load orders."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshCount]);

  const cancel = async (id) => {
    if (!window.confirm("Cancel this OPEN order and release reserved funds/shares?")) return;
    setCancellingId(id);
    setActionMsg(null);
    try {
      const { data } = await api.delete(`/dashboard/orders/${id}`);
      setActionMsg({ type: "success", text: data.message || "Order cancelled." });
      triggerRefresh();
    } catch (err) {
      setActionMsg({
        type: "error",
        text: err.response?.data?.message || "Failed to cancel order.",
      });
    } finally {
      setCancellingId(null);
    }
  };

  if (loading) return <LoadingState message="Loading orders..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const filtered = filter === "ALL" ? orders : orders.filter((o) => o.mode === filter);
  const hasActionableOrders = filtered.some((o) => o.status === "OPEN");

  return (
    <div>
      <div
        className="orders-header"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <h2 style={{ fontSize: "clamp(16px, 4vw, 22px)", fontWeight: 700, margin: 0 }}>
          Orders ({orders.length})
        </h2>
        <div className="orders-filters" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {["ALL", "BUY", "SELL"].map((f) => (
            <button
              type="button"
              key={f}
              className={`btn btn-sm ${filter === f ? "btn-primary" : "btn-outline"}`}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
          <button type="button" className="btn btn-sm btn-primary" onClick={() => openBuyWindow("")}>
            + New order
          </button>
        </div>
      </div>

      {actionMsg && (
        <div className={`alert alert-${actionMsg.type}`} style={{ marginBottom: 14 }}>
          <i
            className={`fa fa-${actionMsg.type === "success" ? "check-circle" : "exclamation-circle"}`}
          />{" "}
          {actionMsg.text}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <i className="fa fa-list-alt" />
          <p>No orders found.</p>
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table style={{ minWidth: hasActionableOrders ? 700 : 620 }}>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Stock</th>
                  <th>Product</th>
                  <th>Type</th>
                  <th>Mode</th>
                  <th>Qty</th>
                  <th>Price</th>
                  <th>Value</th>
                  <th>Status</th>
                  {hasActionableOrders && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((o) => (
                  <tr key={o._id}>
                    <td style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                      {new Date(o.createdAt).toLocaleDateString("en-IN")}
                      <br />
                      {new Date(o.createdAt).toLocaleTimeString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                      {o.name}
                      <span style={{ fontSize: 10, color: "var(--text-muted)", marginLeft: 4 }}>
                        {o.exchange}
                      </span>
                    </td>
                    <td>
                      <span className="tag">{o.product || "CNC"}</span>
                    </td>
                    <td>
                      <span className="tag">{o.orderType}</span>
                    </td>
                    <td>
                      <span className={`badge badge-${o.mode.toLowerCase()}`}>{o.mode}</span>
                    </td>
                    <td>{o.qty}</td>
                    <td style={{ whiteSpace: "nowrap" }}>₹{Number(o.price).toFixed(2)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      ₹{(o.qty * o.price).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td>
                      <span className={`badge badge-${o.status.toLowerCase()}`}>{o.status}</span>
                    </td>
                    {hasActionableOrders && (
                      <td>
                        {o.status === "OPEN" && (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            disabled={cancellingId === o._id}
                            onClick={() => cancel(o._id)}
                          >
                            {cancellingId === o._id ? "Cancelling..." : "Cancel"}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
