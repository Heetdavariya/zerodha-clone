import { createContext, useContext, useState, useEffect, useCallback } from "react";
import api, { setUnauthorizedHandler } from "../utils/api";
import { disconnectLiveSocket, syncLiveSocketToken } from "../hooks/useLivePrices";

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  const clearSession = useCallback(() => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    disconnectLiveSocket();
    setUser(null);
    setAuthError("");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const refreshUser = useCallback(
    async ({ showLoader = false } = {}) => {
      const token = localStorage.getItem("token");
      if (!token) {
        clearSession();
        setLoading(false);
        return null;
      }

      if (showLoader) setLoading(true);
      setAuthError("");
      try {
        const { data } = await api.get("/auth/me");
        localStorage.setItem("user", JSON.stringify(data.user));
        setUser(data.user);
        syncLiveSocketToken(token);
        return data.user;
      } catch (err) {
        const status = err.response?.status;
        if (status === 401 || status === 403) {
          clearSession();
          return null;
        }
        // Preserve token on transient network / 5xx errors; never expose protected routes if unverified
        setUser((prevUser) => {
          if (!prevUser) {
            setAuthError(
              err.response?.data?.message ||
                "Unable to verify your session due to a network or server error. Please retry."
            );
          }
          return prevUser;
        });
        return null;
      } finally {
        setLoading(false);
      }
    },
    [clearSession]
  );

  const retrySession = useCallback(() => refreshUser({ showLoader: true }), [refreshUser]);

  useEffect(() => {
    refreshUser({ showLoader: true });
  }, [refreshUser]);

  const login = useCallback((token, userData) => {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(userData));
    setAuthError("");
    setUser(userData);
    setLoading(false);
    syncLiveSocketToken(token);
  }, []);

  const updateUser = useCallback((userData) => {
    localStorage.setItem("user", JSON.stringify(userData));
    setUser(userData);
  }, []);

  const logout = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (token) {
      try {
        await api.post("/auth/logout");
      } catch {
        // Ignore network errors on logout; local session is still cleared
      }
    }
    clearSession();
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        login,
        logout,
        updateUser,
        refreshUser,
        retrySession,
        loading,
        authError,
        isAdmin: user?.role === "admin",
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
