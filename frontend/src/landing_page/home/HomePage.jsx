import { Link } from "react-router-dom";

export default function HomePage() {
  const features = [
    {
      icon: "fa-bolt",
      title: "Atomic paper execution",
      desc: "Place MARKET and LIMIT orders for CNC delivery or MIS intraday using server-owned simulated quotes and transactional accounting.",
    },
    {
      icon: "fa-chart-line",
      title: "Simulated live ticks",
      desc: "Watch 87 canonical Indian equity symbols stream over WebSockets with sequence ordering and connection-status indicators.",
    },
    {
      icon: "fa-book",
      title: "Auditable virtual ledger",
      desc: "Every virtual deposit, trade fill, limit reservation, and cancellation writes a reconciled ledger record in integer paise.",
    },
    {
      icon: "fa-rupee-sign",
      title: "100% virtual INR funds",
      desc: "Practice position sizing and risk management with zero real money, zero brokerage fees, and zero payment risk.",
    },
    {
      icon: "fa-briefcase",
      title: "Holdings & Positions",
      desc: "Track long-term CNC holdings separately from intraday MIS positions with weighted average cost and P&L breakdown.",
    },
    {
      icon: "fa-robot",
      title: "Optional AI study helper",
      desc: "Review your simulated portfolio with Gemini AI only after explicit data-sharing consent (when configured on the server).",
    },
  ];

  return (
    <>
      <section className="hero">
        <div style={{ marginBottom: 14 }}>
          <span className="tag" style={{ padding: "4px 12px", fontSize: 12 }}>
            Educational Paper-Trading Simulator · Virtual Funds Only
          </span>
        </div>
        <h1>Practice equity trading risk-free</h1>
        <p>
          Explore order books, CNC holdings, MIS intraday positions, and portfolio analytics using simulated NSE/BSE quotes and virtual INR balances.
        </p>
        <div className="hero-buttons">
          <Link to="/signup" className="btn btn-primary btn-lg">
            Create simulator account
          </Link>
          <Link to="/products" className="btn btn-outline btn-lg">
            Explore features
          </Link>
        </div>
        <div className="hero-stats">
          <div className="stat-item">
            <h3>87</h3>
            <p>Canonical simulated equities</p>
          </div>
          <div className="stat-item">
            <h3>CNC + MIS</h3>
            <p>Delivery &amp; intraday products</p>
          </div>
          <div className="stat-item">
            <h3>MARKET + LIMIT</h3>
            <p>Supported order types</p>
          </div>
          <div className="stat-item">
            <h3>₹0 Real Money</h3>
            <p>100% educational sandbox</p>
          </div>
        </div>
      </section>

      <section className="section section-alt section-center">
        <h2 className="section-title">Built for learning market mechanics</h2>
        <p className="section-subtitle">
          Every balance, price tick, and order fill is simulated on our server so you can learn safely.
        </p>
        <div className="feature-grid">
          {features.map((f) => (
            <div className="feature-card" key={f.title}>
              <div className="feature-icon">
                <i className={`fa ${f.icon}`} aria-hidden="true" />
              </div>
              <h3>{f.title}</h3>
              <p>{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section
        className="section section-center"
        style={{
          background: "linear-gradient(135deg, #387ed1 0%, #1e3a8a 100%)",
          color: "#fff",
          padding: "80px 5%",
        }}
      >
        <h2 style={{ fontSize: "clamp(24px, 4vw, 36px)", fontWeight: 700, marginBottom: 16 }}>
          Ready to try the simulator?
        </h2>
        <p style={{ fontSize: "18px", opacity: 0.9, marginBottom: 36 }}>
          Create a free educational account, add virtual INR funds, and place your first simulated order.
        </p>
        <Link
          to="/signup"
          className="btn btn-lg"
          style={{ background: "#fff", color: "#387ed1", fontWeight: 700 }}
        >
          Open simulator account
        </Link>
      </section>
    </>
  );
}
