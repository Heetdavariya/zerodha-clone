import { useEffect, useState, useCallback, useRef } from "react";
import api from "../utils/api";
import { ErrorState } from "../components/StateFeedback";

function getPageNumbers(currentPage, totalPages) {
  const maxVisible = 5;
  if (totalPages <= maxVisible) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  let start = Math.max(1, currentPage - 2);
  let end = Math.min(totalPages, start + maxVisible - 1);
  if (end - start + 1 < maxVisible) {
    start = Math.max(1, end - maxVisible + 1);
  }
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

export default function AdminOrders() {
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [modeFilter, setModeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: "15" });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (modeFilter) params.set("mode", modeFilter);
      if (statusFilter) params.set("status", statusFilter);
      const { data } = await api.get(`/admin/orders?${params}`, { signal: controller.signal });
      setOrders(data.orders || []);
      setTotal(data.total || 0);
      setPages(data.pages || 1);
    } catch (err) {
      if (err.name === "CanceledError" || err.code === "ERR_CANCELED") return;
      setError(err.response?.data?.message || "Failed to load orders.");
    } finally {
      if (abortRef.current === controller) setLoading(false);
    }
  }, [page, debouncedSearch, modeFilter, statusFilter]);

  useEffect(() => {
    load();
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [load]);

  const visiblePages = getPageNumbers(page, pages);

  return (
    <div className="admin-content">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>All Orders</h2>
        <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{total} total orders</span>
      </div>

      <div className="filters-row">
        <div className="search-input-wrap">
          <i className="fa fa-search" />
          <input
            aria-label="Search orders by stock symbol"
            className="search-input"
            placeholder="Search by stock symbol…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter orders by mode"
          className="filter-select"
          value={modeFilter}
          onChange={(e) => {
            setModeFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All modes</option>
          <option value="BUY">Buy</option>
          <option value="SELL">Sell</option>
        </select>
        <select
          aria-label="Filter orders by status"
          className="filter-select"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All status</option>
          <option value="EXECUTED">Executed</option>
          <option value="OPEN">Open</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="REJECTED">Rejected</option>
        </select>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Trader</th>
                  <th>Stock</th>
                  <th>Mode</th>
                  <th>Product</th>
                  <th>Type</th>
                  <th>Qty</th>
                  <th>Price</th>
                  <th>Value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan="10" style={{ textAlign: "center", padding: 40 }}>
                      <div className="spinner" style={{ margin: "0 auto" }} />
                    </td>
                  </tr>
                ) : orders.length === 0 ? (
                  <tr>
                    <td colSpan="10" style={{ textAlign: "center", padding: 40, color: "var(--text-muted)" }}>
                      No orders found
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => (
                    <tr key={o._id}>
                      <td style={{ fontSize: 12, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                        {new Date(o.createdAt).toLocaleDateString("en-IN")}
                        <br />
                        {new Date(o.createdAt).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{o.user?.name || "—"}</div>
                        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{o.user?.email || ""}</div>
                      </td>
                      <td style={{ fontWeight: 700 }}>{o.name}</td>
                      <td>
                        <span className={`badge badge-${o.mode.toLowerCase()}`}>{o.mode}</span>
                      </td>
                      <td>
                        <span className="tag">{o.product || "CNC"}</span>
                      </td>
                      <td>
                        <span className="tag">{o.orderType}</span>
                      </td>
                      <td>{o.qty}</td>
                      <td>₹{Number(o.price).toFixed(2)}</td>
                      <td style={{ fontWeight: 600 }}>
                        ₹{(o.qty * o.price).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </td>
                      <td>
                        <span className={`badge badge-${o.status.toLowerCase()}`}>{o.status}</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <span>
              Page {page} of {pages} ({total} orders)
            </span>
            <div className="page-btns">
              <button
                type="button"
                className="page-btn"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <i className="fa fa-chevron-left" />
              </button>
              {visiblePages.map((n) => (
                <button
                  type="button"
                  key={n}
                  className={`page-btn${page === n ? " active" : ""}`}
                  onClick={() => setPage(n)}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                className="page-btn"
                aria-label="Next page"
                disabled={page >= pages}
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
              >
                <i className="fa fa-chevron-right" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
