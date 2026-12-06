import { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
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

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [kycFilter, setKycFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionLoading, setActionLoading] = useState(null);
  const abortRef = useRef(null);
  const navigate = useNavigate();

  // Single debounced search effect: updates debouncedSearch & resets page once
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
      const params = new URLSearchParams({ page: String(page), limit: "10" });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (statusFilter) params.set("status", statusFilter);
      if (kycFilter) params.set("kyc", kycFilter);
      const { data } = await api.get(`/admin/users?${params}`, { signal: controller.signal });
      setUsers(data.users || []);
      setTotal(data.total || 0);
      setPages(data.pages || 1);
    } catch (err) {
      if (err.name === "CanceledError" || err.code === "ERR_CANCELED") return;
      setError(err.response?.data?.message || "Failed to load users.");
    } finally {
      if (abortRef.current === controller) setLoading(false);
    }
  }, [page, debouncedSearch, statusFilter, kycFilter]);

  useEffect(() => {
    load();
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [load]);

  const toggleActive = async (id, current) => {
    setActionLoading(id);
    setActionError("");
    try {
      await api.put(`/admin/users/${id}`, { isActive: !current });
      await load();
    } catch (err) {
      setActionError(err.response?.data?.message || "Failed to update user status.");
    } finally {
      setActionLoading(null);
    }
  };

  const updateKyc = async (id, kycStatus) => {
    setActionLoading(id + kycStatus);
    setActionError("");
    try {
      await api.put(`/admin/users/${id}`, { kycStatus });
      await load();
    } catch (err) {
      setActionError(err.response?.data?.message || "Failed to update verification status.");
    } finally {
      setActionLoading(null);
    }
  };

  const deleteUser = async (id, name) => {
    if (!window.confirm(`Delete trader "${name}" and all their orders, holdings, positions, watchlist, and ledger? This cannot be undone.`)) {
      return;
    }
    setActionLoading("del" + id);
    setActionError("");
    try {
      await api.delete(`/admin/users/${id}`);
      await load();
    } catch (err) {
      setActionError(err.response?.data?.message || "Failed to delete user.");
    } finally {
      setActionLoading(null);
    }
  };

  const visiblePages = getPageNumbers(page, pages);

  return (
    <div className="admin-content">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Traders</h2>
        <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{total} total traders</span>
      </div>

      <div className="filters-row">
        <div className="search-input-wrap">
          <i className="fa fa-search" />
          <input
            aria-label="Search traders by name or email"
            className="search-input"
            placeholder="Search by name or email…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by active status"
          className="filter-select"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All status</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        <select
          aria-label="Filter by verification status"
          className="filter-select"
          value={kycFilter}
          onChange={(e) => {
            setKycFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All verification</option>
          <option value="pending">Pending</option>
          <option value="verified">Verified</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      {actionError && (
        <div className="alert alert-error" style={{ marginBottom: 14 }}>
          <i className="fa fa-exclamation-circle" /> {actionError}
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Virtual Funds</th>
                  <th>Verification</th>
                  <th>Status</th>
                  <th>Registered</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan="8" style={{ textAlign: "center", padding: 40 }}>
                      <div className="spinner" style={{ margin: "0 auto" }} />
                    </td>
                  </tr>
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan="8" style={{ textAlign: "center", padding: 40, color: "var(--text-muted)" }}>
                      No traders match the selected filters
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u._id}>
                      <td style={{ fontWeight: 600 }}>{u.name}</td>
                      <td style={{ fontSize: 13 }}>{u.email}</td>
                      <td style={{ fontSize: 13, color: "var(--text-muted)" }}>{u.phone || "—"}</td>
                      <td style={{ fontWeight: 600, color: "var(--zerodha-blue)" }}>
                        ₹{(u.funds || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </td>
                      <td>
                        <select
                          aria-label={`Verification status for ${u.name}`}
                          className="filter-select"
                          style={{ padding: "4px 8px", fontSize: 12 }}
                          value={u.kycStatus}
                          onChange={(e) => updateKyc(u._id, e.target.value)}
                          disabled={Boolean(actionLoading)}
                        >
                          <option value="pending">Pending</option>
                          <option value="verified">Verified</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </td>
                      <td>
                        <label className="toggle" title={u.isActive ? "Click to deactivate" : "Click to activate"}>
                          <input
                            type="checkbox"
                            aria-label={`Toggle active status for ${u.name}`}
                            checked={u.isActive}
                            onChange={() => toggleActive(u._id, u.isActive)}
                            disabled={actionLoading === u._id}
                          />
                          <span className="toggle-slider" />
                        </label>
                      </td>
                      <td style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {new Date(u.createdAt).toLocaleDateString("en-IN")}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            aria-label={`View ${u.name}`}
                            onClick={() => navigate(`/admin/users/${u._id}`)}
                          >
                            <i className="fa fa-eye" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            aria-label={`Delete ${u.name}`}
                            onClick={() => deleteUser(u._id, u.name)}
                            disabled={actionLoading === "del" + u._id}
                          >
                            <i className="fa fa-trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <span>
              Page {page} of {pages} ({total} traders)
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
