import { Link } from "react-router-dom";

export default function Footer() {
  return (
    <footer className="footer">
      <div className="footer-grid">
        <div className="footer-brand">
          <h3>PaperKite</h3>
          <p>
            An open educational paper-trading simulator built with React, Express, MongoDB, and Socket.IO. All funds and prices are simulated.
          </p>
        </div>
        <div className="footer-col">
          <h4>Simulator</h4>
          <Link to="/about">About</Link>
          <Link to="/products">Features</Link>
          <Link to="/pricing">How It Works</Link>
          <Link to="/support">FAQ</Link>
        </div>
        <div className="footer-col">
          <h4>Account</h4>
          <Link to="/signup">Create Demo Account</Link>
          <Link to="/login">Sign In</Link>
          <Link to="/dashboard">Dashboard</Link>
          <Link to="/dashboard/markets">Simulated Markets</Link>
        </div>
        <div className="footer-col">
          <h4>Disclosure</h4>
          <p style={{ fontSize: 12, color: "#aaa", lineHeight: 1.6 }}>
            Educational project inspired by Zerodha Kite. Not affiliated with Zerodha Broking Ltd, NSE, BSE, or SEBI. No real trades or real money.
          </p>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} PaperKite Educational Simulator.</span>
        <span>Virtual funds &amp; simulated quotes only — not financial advice.</span>
      </div>
    </footer>
  );
}
