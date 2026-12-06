import { Link } from "react-router-dom";

export function AboutPage() {
  return (
    <>
      <section className="hero" style={{ padding: "60px 5% 40px" }}>
        <h1 style={{ fontSize: "clamp(26px, 5vw, 42px)" }}>About PaperKite</h1>
        <p>An educational full-stack paper-trading simulator inspired by modern Indian brokerage dashboards.</p>
      </section>
      <section className="section">
        <div style={{ maxWidth: 760, margin: "0 auto" }}>
          <h2 style={{ fontSize: 28, fontWeight: 700, marginBottom: 20 }}>Project Purpose</h2>
          <p style={{ color: "var(--text-secondary)", lineHeight: 1.9, marginBottom: 20 }}>
            PaperKite is an independent educational sandbox built to demonstrate transactional order execution, integer-paise ledger accounting, simulated WebSocket market feeds, and role-based portfolio administration.
          </p>
          <p style={{ color: "var(--text-secondary)", lineHeight: 1.9, marginBottom: 24 }}>
            This project is <strong>not</strong> affiliated with Zerodha Broking Ltd, NSE, BSE, or SEBI. It does not connect to live exchanges, accept real payments, or execute real securities transactions.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 20, marginTop: 32 }}>
            {[
              ["87", "Canonical Equities"],
              ["100%", "Simulated Quotes"],
              ["1 Paise", "Ledger Precision"],
              ["0", "Real Money Involved"],
            ].map(([v, l]) => (
              <div key={l} style={{ background: "#f8f9fa", borderRadius: 12, padding: "24px 20px", textAlign: "center" }}>
                <div style={{ fontSize: 28, fontWeight: 700, color: "var(--zerodha-blue)" }}>{v}</div>
                <div style={{ fontSize: 14, color: "var(--text-muted)", marginTop: 6 }}>{l}</div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

export function ProductPage() {
  const products = [
    {
      emoji: "📈",
      name: "Simulated Market Watch",
      desc: "87 canonical NSE/BSE equities powered by a server-side seeded random-walk simulator with session high/low tracking and live WebSocket ticks.",
      tag: "Markets",
    },
    {
      emoji: "⚡",
      name: "Order Engine (MARKET & LIMIT)",
      desc: "Atomic MongoDB transactions debit virtual funds or reserve cash/shares for pending LIMIT orders, preventing double-spending and partial writes.",
      tag: "Execution",
    },
    {
      emoji: "📊",
      name: "Holdings, Positions & Summary",
      desc: "Strict product separation between CNC delivery holdings and MIS intraday positions, with weighted average cost and realized/unrealized P&L.",
      tag: "Portfolio",
    },
    {
      emoji: "📒",
      name: "Double-Check Virtual Ledger",
      desc: "Every virtual deposit, fill, limit reservation, cancellation release, and admin adjustment writes an immutable ledger entry reconciling to your balance.",
      tag: "Accounting",
    },
  ];
  return (
    <>
      <section className="hero" style={{ padding: "60px 5% 40px" }}>
        <h1 style={{ fontSize: "clamp(26px, 5vw, 42px)" }}>Simulator Features</h1>
        <p>Explore how PaperKite models order lifecycles and portfolio accounting.</p>
      </section>
      <section className="section">
        <div style={{ maxWidth: 900, margin: "0 auto", display: "grid", gap: 24 }}>
          {products.map((p) => (
            <div
              key={p.name}
              style={{
                background: "#fff",
                border: "1px solid var(--border)",
                borderRadius: 14,
                padding: "28px 32px",
                display: "flex",
                gap: 20,
                alignItems: "flex-start",
                flexWrap: "wrap",
              }}
            >
              <div style={{ fontSize: 44, lineHeight: 1 }}>{p.emoji}</div>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                  <h3 style={{ fontSize: 20, fontWeight: 700 }}>{p.name}</h3>
                  <span className="tag">{p.tag}</span>
                </div>
                <p style={{ color: "var(--text-secondary)", lineHeight: 1.7 }}>{p.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

export function PricingPage() {
  return (
    <>
      <section className="hero" style={{ padding: "60px 5% 40px" }}>
        <h1 style={{ fontSize: "clamp(26px, 5vw, 42px)" }}>How the Simulator Works</h1>
        <p>No real fees, no real brokerage, and no real payments — everything uses virtual INR.</p>
      </section>
      <section className="section">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
            gap: 24,
            maxWidth: 900,
            margin: "0 auto",
          }}
        >
          {[
            {
              title: "CNC (Delivery)",
              price: "Virtual ₹",
              sub: "Tracked in Holdings",
              items: [
                "Buy & sell whole shares",
                "Stored in CNC Holdings",
                "Weighted average cost tracking",
                "MARKET & LIMIT orders",
              ],
            },
            {
              title: "MIS (Intraday)",
              price: "Virtual ₹",
              sub: "Tracked in Positions",
              items: [
                "Separate from CNC holdings",
                "Stored in MIS Positions",
                "Realized & unrealized P&L",
                "MARKET & LIMIT orders",
              ],
              featured: true,
            },
            {
              title: "Virtual Wallet",
              price: "₹0 Real",
              sub: "Reconciled ledger",
              items: [
                "Add virtual INR anytime",
                "Exact integer-paise math",
                "Reserved balance for OPEN limits",
                "Full ledger history",
              ],
            },
          ].map((p) => (
            <div key={p.title} className={`pricing-card${p.featured ? " featured" : ""}`}>
              <h3>{p.title}</h3>
              <p>{p.sub}</p>
              <div className="price" style={{ fontSize: 38 }}>{p.price}</div>
              <ul className="pricing-list" style={{ marginTop: 20 }}>
                {p.items.map((i) => (
                  <li key={i}>
                    <i className="fa fa-check" />
                    {i}
                  </li>
                ))}
              </ul>
              <Link
                to="/signup"
                className={`btn btn-${p.featured ? "primary" : "outline"}`}
                style={{ width: "100%", justifyContent: "center" }}
              >
                Try simulator
              </Link>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

export function SupportPage() {
  const faqs = [
    {
      q: "Is PaperKite connected to real stock exchanges?",
      a: "No. All stock prices are generated by a server-side simulation engine for educational paper trading only. Never make real investment decisions based on simulated prices.",
    },
    {
      q: "Is any real money or KYC document required?",
      a: "No. Virtual funds added in the Funds page are completely simulated. Never upload real Aadhaar, PAN, or banking credentials.",
    },
    {
      q: "How do MARKET and LIMIT orders behave?",
      a: "MARKET orders execute immediately at the server's current simulated price. LIMIT orders execute immediately if the current simulated price is already at or better than your limit, or stay OPEN (with virtual cash/shares reserved) until the simulated price reaches your limit or you cancel the order.",
    },
    {
      q: "What is the difference between CNC and MIS?",
      a: "CNC trades update your Holdings, while MIS trades update your Positions. Selling CNC only sells from Holdings, and selling MIS only sells from Positions.",
    },
  ];
  return (
    <>
      <section className="hero" style={{ padding: "60px 5% 40px" }}>
        <h1 style={{ fontSize: "clamp(26px, 5vw, 42px)" }}>Simulator FAQ</h1>
        <p>Common questions about PaperKite's simulated market rules and virtual accounting.</p>
      </section>
      <section className="section" style={{ maxWidth: 760, margin: "0 auto" }}>
        <h2 style={{ fontSize: 26, fontWeight: 700, marginBottom: 28 }}>Frequently asked questions</h2>
        {faqs.map((f) => (
          <div key={f.q} style={{ borderBottom: "1px solid var(--border)", paddingBottom: 20, marginBottom: 20 }}>
            <h4 style={{ fontWeight: 600, marginBottom: 10 }}>{f.q}</h4>
            <p style={{ color: "var(--text-secondary)", lineHeight: 1.7 }}>{f.a}</p>
          </div>
        ))}
      </section>
    </>
  );
}

export function NotFound() {
  return (
    <div
      style={{
        minHeight: "80vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "column",
        gap: 16,
        textAlign: "center",
        padding: 40,
      }}
    >
      <div style={{ fontSize: 80, lineHeight: 1, fontWeight: 700, color: "var(--zerodha-blue)" }}>404</div>
      <h2 style={{ fontSize: 28, fontWeight: 700 }}>Page not found</h2>
      <p style={{ color: "var(--text-secondary)" }}>The page you're looking for doesn't exist.</p>
      <Link to="/" className="btn btn-primary">
        Go home
      </Link>
    </div>
  );
}
