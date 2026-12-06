import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import api from "../../utils/api";

const PASSWORD_RULE =
  "Password must be 8–128 characters with at least 1 uppercase letter, 1 lowercase letter, and 1 number.";

export default function Signup() {
  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "", confirm: "" });
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const validate = () => {
    const e = {};
    if (!form.name.trim() || form.name.trim().length < 2) {
      e.name = "Name must be at least 2 characters";
    }
    if (!form.email.trim()) e.email = "Email is required";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) {
      e.email = "Enter a valid email address";
    }
    if (form.phone.trim() && !/^\+?[0-9\s-]{7,15}$/.test(form.phone.trim())) {
      e.phone = "Enter a valid phone number (7–15 digits)";
    }
    if (!form.password) {
      e.password = "Password is required";
    } else if (
      form.password.length < 8 ||
      form.password.length > 128 ||
      !/[A-Z]/.test(form.password) ||
      !/[a-z]/.test(form.password) ||
      !/[0-9]/.test(form.password)
    ) {
      e.password = PASSWORD_RULE;
    }
    if (form.password !== form.confirm) e.confirm = "Passwords do not match";
    return e;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const e2 = validate();
    if (Object.keys(e2).length) {
      setErrors(e2);
      return;
    }
    setErrors({});
    setApiError("");
    setLoading(true);
    try {
      const { data } = await api.post("/auth/signup", {
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        password: form.password,
      });
      login(data.token, data.user);
      navigate("/dashboard");
    } catch (err) {
      if (err.response?.data?.errors) {
        setErrors(err.response.data.errors);
      }
      setApiError(err.response?.data?.message || "Signup failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

  return (
    <div className="auth-page">
      <div className="auth-left">
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 64, marginBottom: 20 }}>📈</div>
          <h2>PaperKite Simulator</h2>
          <p>
            Practice equity trading in an educational sandbox using virtual INR funds and simulated market quotes.
          </p>
          <div style={{ marginTop: 36, display: "flex", flexDirection: "column", gap: 14 }}>
            {[
              "100% virtual INR funds — no real money",
              "CNC delivery & MIS intraday simulation",
              "MARKET & LIMIT order execution",
              "Full virtual ledger & P&L tracking",
            ].map((i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 15 }}>
                <i className="fa fa-check-circle" style={{ color: "#4ade80" }} />
                {i}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="auth-right">
        <div className="auth-box">
          <h1>Create simulator account</h1>
          <p className="auth-sub">Educational paper-trading sandbox — no real funds involved</p>
          {apiError && (
            <div role="alert" className="alert alert-error">
              <i className="fa fa-exclamation-circle" />
              {apiError}
            </div>
          )}
          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="signup-name">Full name</label>
              <input
                id="signup-name"
                className={`form-control${errors.name ? " error" : ""}`}
                placeholder="Enter your full name"
                value={form.name}
                onChange={set("name")}
              />
              {errors.name && <p className="form-error">{errors.name}</p>}
            </div>
            <div className="form-group">
              <label htmlFor="signup-email">Email address</label>
              <input
                id="signup-email"
                type="email"
                className={`form-control${errors.email ? " error" : ""}`}
                placeholder="you@example.com"
                value={form.email}
                onChange={set("email")}
              />
              {errors.email && <p className="form-error">{errors.email}</p>}
            </div>
            <div className="form-group">
              <label htmlFor="signup-phone">
                Phone number <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>(optional)</span>
              </label>
              <input
                id="signup-phone"
                className={`form-control${errors.phone ? " error" : ""}`}
                placeholder="+91 XXXXXXXXXX"
                value={form.phone}
                onChange={set("phone")}
              />
              {errors.phone && <p className="form-error">{errors.phone}</p>}
            </div>
            <div className="form-group">
              <label htmlFor="signup-password">Password</label>
              <input
                id="signup-password"
                type="password"
                className={`form-control${errors.password ? " error" : ""}`}
                placeholder="Min 8 chars, upper, lower & number"
                value={form.password}
                onChange={set("password")}
              />
              {errors.password && <p className="form-error">{errors.password}</p>}
            </div>
            <div className="form-group">
              <label htmlFor="signup-confirm">Confirm password</label>
              <input
                id="signup-confirm"
                type="password"
                className={`form-control${errors.confirm ? " error" : ""}`}
                placeholder="Re-enter password"
                value={form.confirm}
                onChange={set("confirm")}
              />
              {errors.confirm && <p className="form-error">{errors.confirm}</p>}
            </div>
            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%", justifyContent: "center", padding: "13px" }}
              disabled={loading}
            >
              {loading ? (
                <>
                  <span className="spinner" style={{ width: 18, height: 18, borderWidth: 2 }} /> Creating account...
                </>
              ) : (
                "Create simulator account"
              )}
            </button>
          </form>
          <p className="auth-footer">
            Already have an account? <Link to="/login">Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
