import { useEffect, useState, useCallback, useContext, useRef } from "react";
import api from "../utils/api";
import GeneralContext from "../context/GeneralContext";
import { LoadingState, ErrorState } from "../components/StateFeedback";

function generateDepositKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `dep_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function isDefinitiveClientRejection(err) {
  const status = err?.response?.status;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export default function Funds() {
  const { refreshCount, triggerRefresh } = useContext(GeneralContext);
  const [fundsData, setFundsData] = useState({ funds: 0, reservedFunds: 0, totalFunds: 0 });
  const [ledger, setLedger] = useState([]);
  const [amount, setAmount] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState(null);
  const pendingDepositRef = useRef({ fingerprint: null, key: null });

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    Promise.all([api.get("/dashboard/funds"), api.get("/dashboard/ledger?limit=20")])
      .then(([fRes, lRes]) => {
        setFundsData({
          funds: fRes.data.funds ?? 0,
          reservedFunds: fRes.data.reservedFunds ?? 0,
          totalFunds: fRes.data.totalFunds ?? fRes.data.funds ?? 0,
        });
        setLedger(lRes.data.entries || []);
      })
      .catch((err) => setError(err.response?.data?.message || "Failed to load virtual funds."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshCount]);

  const addFunds = async (e) => {
    e.preventDefault();
    if (adding) return;
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt < 1) {
      setMsg({ type: "error", text: "Enter a valid virtual deposit amount (minimum ₹1)." });
      return;
    }
    setAdding(true);
    setMsg(null);
    const fingerprint = String(amt);
    if (pendingDepositRef.current.fingerprint !== fingerprint || !pendingDepositRef.current.key) {
      pendingDepositRef.current = { fingerprint, key: generateDepositKey() };
    }
    const idempotencyKey = pendingDepositRef.current.key;

    try {
      const { data } = await api.post(
        "/dashboard/funds/add",
        { amount: amt },
        { headers: { "X-Idempotency-Key": idempotencyKey } }
      );
      pendingDepositRef.current = { fingerprint: null, key: null };
      setAmount("");
      setMsg({ type: "success", text: data.message });
      triggerRefresh();
    } catch (err) {
      if (isDefinitiveClientRejection(err)) {
        pendingDepositRef.current = { fingerprint: null, key: null };
      } else {
        triggerRefresh();
      }
      setMsg({ type: "error", text: err.response?.data?.message || "Failed to add virtual funds." });
    } finally {
      setAdding(false);
    }
  };

  const presets = [1000, 5000, 10000, 25000, 50000];

  if (loading) return <LoadingState message="Loading virtual funds..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div>
      <h2 style={{ fontSize: "clamp(16px, 4vw, 22px)", fontWeight: 700, marginBottom: 20 }}>
        Virtual Funds &amp; Ledger
      </h2>

      <div className="funds-grid">
        <div className="card">
          <div className="card-header">
            <span className="card-title">Available virtual balance</span>
          </div>
          <div className="card-body" style={{ textAlign: "center", padding: "28px 20px" }}>
            <div style={{ fontSize: "clamp(28px, 8vw, 42px)", fontWeight: 700, color: "var(--zerodha-blue)" }}>
              ₹{fundsData.funds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </div>
            <p style={{ color: "var(--text-muted)", marginTop: 8, fontSize: 14 }}>
              Available for paper trading
            </p>
            <div
              style={{
                marginTop: 20,
                padding: 14,
                background: "var(--bg-secondary)",
                borderRadius: "var(--radius-sm)",
                fontSize: 13,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <span style={{ color: "var(--text-muted)" }}>Available cash</span>
                <span style={{ fontWeight: 600 }}>
                  ₹{fundsData.funds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <span style={{ color: "var(--text-muted)" }}>Reserved in OPEN orders</span>
                <span style={{ fontWeight: 600 }}>
                  ₹{fundsData.reservedFunds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-muted)" }}>Total virtual cash</span>
                <span style={{ fontWeight: 700 }}>
                  ₹{fundsData.totalFunds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="card-title">Add virtual funds</span>
          </div>
          <div className="card-body">
            {msg && (
              <div className={`alert alert-${msg.type}`} style={{ marginBottom: 14 }}>
                <i className={`fa fa-${msg.type === "success" ? "check-circle" : "exclamation-circle"}`} />
                {msg.text}
              </div>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
              {presets.map((p) => (
                <button
                  type="button"
                  key={p}
                  className="btn btn-outline btn-sm"
                  onClick={() => setAmount(String(p))}
                >
                  ₹{p.toLocaleString("en-IN")}
                </button>
              ))}
            </div>
            <form onSubmit={addFunds}>
              <div className="form-group">
                <label htmlFor="funds-amount">Enter virtual amount (₹)</label>
                <input
                  id="funds-amount"
                  type="number"
                  className="form-control"
                  placeholder="e.g. 10000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  min="1"
                  step="0.01"
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: "100%", justifyContent: "center" }}
                disabled={adding || !amount}
              >
                {adding ? "Adding..." : "Add virtual funds"}
              </button>
            </form>
          </div>
        </div>
      </div>

      <div
        style={{
          marginTop: 20,
          marginBottom: 20,
          padding: "14px 18px",
          background: "#fff8e1",
          border: "1px solid #ffe082",
          borderRadius: "var(--radius-sm)",
          fontSize: 13,
          color: "#795548",
        }}
      >
        <i className="fa fa-info-circle" style={{ marginRight: 8 }} />
        Educational simulator only. No real money, bank accounts, or payment gateways are involved.
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Recent Ledger Activity ({ledger.length})</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Type</th>
                <th>Description</th>
                <th>Amount</th>
                <th>Balance After</th>
              </tr>
            </thead>
            <tbody>
              {ledger.length === 0 ? (
                <tr>
                  <td colSpan="5" style={{ textAlign: "center", padding: 24, color: "var(--text-muted)" }}>
                    No ledger entries yet.
                  </td>
                </tr>
              ) : (
                ledger.map((e) => (
                  <tr key={e._id}>
                    <td style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                      {new Date(e.createdAt).toLocaleDateString("en-IN")}{" "}
                      {new Date(e.createdAt).toLocaleTimeString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td>
                      <span className="tag">{e.type}</span>
                    </td>
                    <td style={{ fontSize: 13 }}>{e.description}</td>
                    <td
                      className={e.amount > 0 ? "gain" : e.amount < 0 ? "loss" : ""}
                      style={{ fontWeight: 600, whiteSpace: "nowrap" }}
                    >
                      {e.amount > 0 ? "+" : e.amount < 0 ? "-" : ""}₹
                      {Math.abs(e.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      ₹{Number(e.balanceAfter).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
