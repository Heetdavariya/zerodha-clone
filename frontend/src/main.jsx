import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { GeneralProvider } from "./context/GeneralContext";
import ErrorBoundary from "./components/ErrorBoundary";

import Navbar from "./landing_page/Navbar";
import Footer from "./landing_page/Footer";
import HomePage from "./landing_page/home/HomePage";
import { AboutPage, ProductPage, PricingPage, SupportPage, NotFound } from "./landing_page/pages";
import Signup from "./landing_page/signup/Signup";
import Login from "./landing_page/signup/Login";

import Dashboard from "./dashboard/Dashboard";

import AdminLayout from "./admin/AdminLayout";
import AdminDashboard from "./admin/AdminDashboard";
import AdminUsers from "./admin/AdminUsers";
import AdminUserDetail from "./admin/AdminUserDetail";
import AdminOrders from "./admin/AdminOrders";

import "./index.css";

function SessionRecovery({ message, onRetry, onLogout }) {
  return (
    <div
      role="alert"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background: "var(--bg-secondary)",
      }}
    >
      <div className="card" style={{ maxWidth: 420, width: "100%", padding: 28, textAlign: "center" }}>
        <div style={{ fontSize: 32, color: "var(--zerodha-orange)", marginBottom: 10 }}>
          <i className="fa fa-wifi" aria-hidden="true" />
        </div>
        <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 8 }}>Session check unavailable</h2>
        <p style={{ fontSize: 13.5, color: "var(--text-secondary)", marginBottom: 20 }}>{message}</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={onRetry}>
            Retry verification
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={onLogout}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

const ProtectedRoute = ({ children }) => {
  const { user, loading, authError, retrySession, logout } = useAuth();
  if (loading) {
    return (
      <div className="page-loader">
        <div className="spinner" />
      </div>
    );
  }
  if (authError && !user) {
    return <SessionRecovery message={authError} onRetry={retrySession} onLogout={logout} />;
  }
  if (!user) return <Navigate to="/login" replace />;
  return children;
};

const AdminRoute = ({ children }) => {
  const { user, loading, authError, retrySession, logout } = useAuth();
  if (loading) {
    return (
      <div className="page-loader">
        <div className="spinner" />
      </div>
    );
  }
  if (authError && !user) {
    return <SessionRecovery message={authError} onRetry={retrySession} onLogout={logout} />;
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "admin") return <Navigate to="/dashboard" replace />;
  return children;
};

const PublicRoute = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="page-loader">
        <div className="spinner" />
      </div>
    );
  }
  if (user) return <Navigate to={user.role === "admin" ? "/admin" : "/dashboard"} replace />;
  return children;
};

const LandingLayout = ({ children }) => (
  <>
    <Navbar />
    {children}
    <Footer />
  </>
);

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingLayout><HomePage /></LandingLayout>} />
      <Route path="/about" element={<LandingLayout><AboutPage /></LandingLayout>} />
      <Route path="/products" element={<LandingLayout><ProductPage /></LandingLayout>} />
      <Route path="/pricing" element={<LandingLayout><PricingPage /></LandingLayout>} />
      <Route path="/support" element={<LandingLayout><SupportPage /></LandingLayout>} />
      <Route path="/signup" element={<PublicRoute><Signup /></PublicRoute>} />
      <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
      <Route
        path="/dashboard/*"
        element={
          <ProtectedRoute>
            <GeneralProvider>
              <Dashboard />
            </GeneralProvider>
          </ProtectedRoute>
        }
      />
      <Route path="/admin" element={<AdminRoute><AdminLayout /></AdminRoute>}>
        <Route index element={<AdminDashboard />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="users/:id" element={<AdminUserDetail />} />
        <Route path="orders" element={<AdminOrders />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </ErrorBoundary>
    </StrictMode>
  );
}
