import { useContext, useState, useCallback } from "react";
import { NavLink, Routes, Route, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import GeneralContext from "../context/GeneralContext";
import useLivePrices from "../hooks/useLivePrices";
import { FeedStatusBadge } from "../components/StateFeedback";
import WatchList from "./WatchList";
import Summary from "./Summary";
import Holdings from "./Holdings";
import Positions from "./Positions";
import Orders from "./Orders";
import Funds from "./Funds";
import Profile from "./Profile";
import Markets from "./Markets";
import BuyActionWindow from "./BuyActionWindow";
import SellActionWindow from "./SellActionWindow";
import AIChatbot from "./AIChatbot";
import { NotFound } from "../landing_page/pages";

export default function Dashboard() {
  const { user, logout } = useAuth();
  const {
    isBuyWindowOpen,
    closeBuyWindow,
    isSellWindowOpen,
    closeSellWindow,
    selectedStock,
    selectedProduct,
    triggerRefresh,
  } = useContext(GeneralContext);
  const navigate = useNavigate();

  const handleOrderExecuted = useCallback(() => {
    triggerRefresh();
  }, [triggerRefresh]);

  const { connectionStatus } = useLivePrices({ onOrderExecuted: handleOrderExecuted });
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const navItems = [
    { to: "/dashboard", icon: "fa-home", label: "Summary", end: true },
    { to: "/dashboard/orders", icon: "fa-list-alt", label: "Orders" },
    { to: "/dashboard/holdings", icon: "fa-briefcase", label: "Holdings" },
    { to: "/dashboard/positions", icon: "fa-exchange-alt", label: "Positions" },
    { to: "/dashboard/markets", icon: "fa-chart-line", label: "Markets" },
    { to: "/dashboard/funds", icon: "fa-rupee-sign", label: "Funds" },
    { to: "/dashboard/profile", icon: "fa-user", label: "Profile" },
  ];

  const initials =
    user?.name
      ?.split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "PK";

  const closeSidebar = () => setSidebarOpen(false);

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  return (
    <div className="dashboard-container">
      <div
        className={`sidebar-overlay${sidebarOpen ? " open" : ""}`}
        onClick={closeSidebar}
      />

      <aside className={`dashboard-sidebar${sidebarOpen ? " open" : ""}`} aria-label="Dashboard navigation">
        <div className="sidebar-header">
          <div>
            <div className="sidebar-logo">PaperKite</div>
            <div style={{ fontSize: 10, color: "var(--text-muted)", fontWeight: 600 }}>
              SIMULATED TRADING
            </div>
          </div>
          <button
            type="button"
            className="sidebar-close"
            onClick={closeSidebar}
            aria-label="Close menu"
          >
            ✕
          </button>
        </div>
        <nav className="sidebar-nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive ? "active" : "")}
              onClick={closeSidebar}
            >
              <i className={`fa ${item.icon}`} aria-hidden="true" />
              {item.label}
            </NavLink>
          ))}
          {user?.role === "admin" && (
            <NavLink to="/admin" onClick={closeSidebar}>
              <i className="fa fa-user-shield" aria-hidden="true" />
              Admin Console
            </NavLink>
          )}
        </nav>
        <div className="sidebar-footer">
          <div style={{ marginBottom: 10 }}>
            <FeedStatusBadge status={connectionStatus} />
          </div>
          <div className="sidebar-user">
            <div className="user-avatar">{initials}</div>
            <div className="user-info">
              <div className="name">{user?.name}</div>
              <div className="email">{user?.email}</div>
            </div>
          </div>
          <button type="button" className="logout-btn" onClick={handleLogout}>
            <i className="fa fa-sign-out-alt" aria-hidden="true" /> Logout
          </button>
        </div>
      </aside>

      <div style={{ flex: 1, display: "flex", overflow: "hidden", flexDirection: "column" }}>
        <div className="dashboard-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="topbar-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <i className="fa fa-bars" aria-hidden="true" />
            </button>
            <span className="topbar-title">PaperKite</span>
          </div>
          <FeedStatusBadge status={connectionStatus} />
        </div>

        <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
          <WatchList />
          <main className="dashboard-main">
            <div className="dashboard-content">
              <Routes>
                <Route index element={<Summary />} />
                <Route path="orders" element={<Orders />} />
                <Route path="holdings" element={<Holdings />} />
                <Route path="positions" element={<Positions />} />
                <Route path="markets" element={<Markets />} />
                <Route path="funds" element={<Funds />} />
                <Route path="profile" element={<Profile />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </div>
          </main>
        </div>
      </div>

      {isBuyWindowOpen && (
        <BuyActionWindow
          stockName={selectedStock}
          initialProduct={selectedProduct}
          onClose={(didTrade) => closeBuyWindow(Boolean(didTrade))}
        />
      )}
      {isSellWindowOpen && (
        <SellActionWindow
          stockName={selectedStock}
          initialProduct={selectedProduct}
          onClose={(didTrade) => closeSellWindow(Boolean(didTrade))}
        />
      )}

      <AIChatbot />
    </div>
  );
}
