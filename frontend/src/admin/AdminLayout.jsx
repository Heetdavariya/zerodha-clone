import { useState, useEffect } from "react";
import { NavLink, Outlet, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function AdminLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = sidebarOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [sidebarOpen]);

  const navItems = [
    { to: "/admin", icon: "fa-tachometer-alt", label: "Dashboard", end: true },
    { to: "/admin/users", icon: "fa-users", label: "Users" },
    { to: "/admin/orders", icon: "fa-shopping-cart", label: "All Orders" },
  ];

  const initials =
    user?.name
      ?.split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "AD";

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  return (
    <div className="admin-layout">
      <div
        className={`sidebar-overlay${sidebarOpen ? " open" : ""}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`admin-sidebar${sidebarOpen ? " open" : ""}`} aria-label="Admin navigation">
        <div className="admin-sidebar-header">
          <div>
            <div className="admin-sidebar-logo">
              PaperKite <span>Admin</span>
            </div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.45)", marginTop: 4 }}>
              Simulator Console
            </div>
          </div>
          <button
            type="button"
            aria-label="Close admin sidebar"
            className="admin-sidebar-close"
            onClick={() => setSidebarOpen(false)}
          >
            <i className="fa fa-times" />
          </button>
        </div>
        <nav className="admin-nav">
          <div className="nav-section">Main</div>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive ? "active" : "")}
            >
              <i className={`fa ${item.icon}`} aria-hidden="true" />
              {item.label}
            </NavLink>
          ))}
          <div className="nav-section" style={{ marginTop: 8 }}>
            Account
          </div>
          <NavLink to="/dashboard">
            <i className="fa fa-arrow-left" aria-hidden="true" />
            Back to Simulator
          </NavLink>
        </nav>
        <div style={{ padding: "16px 20px", borderTop: "1px solid rgba(255,255,255,0.1)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <div
              style={{
                width: 34,
                height: 34,
                background: "var(--zerodha-blue)",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 13,
                fontWeight: 700,
                color: "#fff",
                flexShrink: 0,
              }}
            >
              {initials}
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "#fff" }}>{user?.name}</div>
              <div style={{ fontSize: 11, color: "rgba(255,255,255,0.5)" }}>Administrator</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            style={{
              width: "100%",
              padding: "8px",
              background: "rgba(231,76,60,0.15)",
              color: "#fc8181",
              border: "1px solid rgba(231,76,60,0.3)",
              borderRadius: "var(--radius-sm)",
              fontSize: 13,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
            }}
          >
            <i className="fa fa-sign-out-alt" aria-hidden="true" /> Logout
          </button>
        </div>
      </aside>

      <main className="admin-main">
        <div className="admin-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              aria-label="Open admin sidebar"
              className="admin-menu-btn"
              onClick={() => setSidebarOpen(true)}
            >
              <i className="fa fa-bars" />
            </button>
            <h1>Admin Panel</h1>
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
            <i className="fa fa-user-shield" style={{ marginRight: 6 }} />
            {user?.name}
          </div>
        </div>
        <Outlet />
      </main>
    </div>
  );
}
