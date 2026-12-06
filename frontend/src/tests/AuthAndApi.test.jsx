import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import api, { setUnauthorizedHandler } from "../utils/api";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { AppRoutes } from "../main";
import Login from "../landing_page/signup/Login";
import Signup from "../landing_page/signup/Signup";
import Profile from "../dashboard/Profile";

vi.mock("../hooks/useLivePrices", () => ({
  default: () => ({ prices: {}, connectionStatus: "disconnected", isLive: false }),
  disconnectLiveSocket: vi.fn(),
  syncLiveSocketToken: vi.fn(),
}));

describe("Auth, Interceptor, Session Recovery & Profile Regressions", () => {
  beforeEach(() => {
    localStorage.clear();
    setUnauthorizedHandler(null);
    vi.restoreAllMocks();
  });

  it("stays on Login page and shows error on wrong-password 401 without clearing session", async () => {
    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);

    vi.spyOn(api, "post").mockRejectedValueOnce({
      response: { status: 401, data: { message: "Invalid email or password." } },
      config: { url: "/auth/login", headers: {} },
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <Login />
        </AuthProvider>
      </MemoryRouter>
    );

    localStorage.setItem("token", "existing-token");
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "trader@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: "WrongPassword1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Sign in/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password.");
    });
    expect(onUnauth).not.toHaveBeenCalled();
    expect(localStorage.getItem("token")).toBe("existing-token");
  });

  it("validates Signup password policy on client before submitting", async () => {
    const postSpy = vi.spyOn(api, "post");
    render(
      <MemoryRouter>
        <AuthProvider>
          <Signup />
        </AuthProvider>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: "Alice Trader" } });
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: "alice@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "weak" } });
    fireEvent.change(screen.getByLabelText(/Confirm password/i), { target: { value: "weak" } });
    fireEvent.click(screen.getByRole("button", { name: /Create simulator account/i }));

    expect(await screen.findByText(/8–128 characters/i)).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it("wrong current password (400) keeps user logged in and preserves token while real 401 logs out", async () => {
    localStorage.setItem("token", "valid-token-1");
    const origAdapter = api.defaults.adapter;

    api.defaults.adapter = async (config) => {
      if (config.url === "/auth/me") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            user: {
              id: "u1",
              name: "Test Trader",
              email: "trader@example.com",
              phone: "+91 9876543210",
              role: "user",
              kycStatus: "verified",
              isActive: true,
            },
          },
        };
      }
      if (config.url === "/auth/change-password") {
        throw {
          response: { status: 400, data: { message: "Current password is incorrect." } },
          config,
        };
      }
      if (config.url === "/auth/profile") {
        throw {
          response: { status: 401, data: { message: "Invalid or expired token." } },
          config,
        };
      }
      if (config.url?.includes("/dashboard/watchlist") || config.url?.includes("/dashboard/holdings") || config.url?.includes("/dashboard/positions") || config.url?.includes("/dashboard/orders")) {
        return { status: 200, data: [], headers: {}, config };
      }
      return { status: 200, data: {}, headers: {}, config };
    };

    try {
      render(
        <MemoryRouter>
          <AuthProvider>
            <Profile />
          </AuthProvider>
        </MemoryRouter>
      );

      expect(await screen.findByText("Test Trader")).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/Current password/i), { target: { value: "WrongOld1" } });
      fireEvent.change(screen.getByLabelText(/^New password$/i), { target: { value: "NewPass123" } });
      fireEvent.change(screen.getByLabelText(/Confirm new password/i), { target: { value: "NewPass123" } });
      fireEvent.click(screen.getByRole("button", { name: /Update password/i }));

      expect(await screen.findByText("Current password is incorrect.")).toBeInTheDocument();
      expect(localStorage.getItem("token")).toBe("valid-token-1");

      // Triggering an actual protected 401 still clears the session
      await expect(api.put("/auth/profile", { name: "Test" })).rejects.toBeTruthy();
      expect(localStorage.getItem("token")).toBeNull();
    } finally {
      api.defaults.adapter = origAdapter;
    }
  });

  it("AuthProvider preserves token on transient 503 failure, blocks protected route, and recovers on Retry", async () => {
    localStorage.setItem("token", "valid-session-token");
    const origAdapter = api.defaults.adapter;
    let attempt = 0;

    api.defaults.adapter = async (config) => {
      if (config.url === "/auth/me") {
        attempt += 1;
        if (attempt === 1) {
          throw {
            response: { status: 503, data: { message: "Service temporarily unavailable." } },
            config,
          };
        }
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            user: {
              id: "u1",
              name: "Recovered Trader",
              email: "rec@example.com",
              role: "user",
              kycStatus: "verified",
              isActive: true,
            },
          },
        };
      }
      if (config.url?.includes("/dashboard/watchlist") || config.url?.includes("/dashboard/holdings") || config.url?.includes("/dashboard/positions") || config.url?.includes("/dashboard/orders")) {
        return { status: 200, data: [], headers: {}, config };
      }
      return { status: 200, data: {}, headers: {}, config };
    };

    function Probe() {
      const { user } = useAuth();
      return <div data-testid="protected-user">{user?.name}</div>;
    }

    try {
      render(
        <MemoryRouter initialEntries={["/dashboard"]}>
          <AuthProvider>
            <AppRoutes />
            <Probe />
          </AuthProvider>
        </MemoryRouter>
      );

      // Should show Session check unavailable & preserve token
      expect(await screen.findByText(/Session check unavailable/i)).toBeInTheDocument();
      expect(localStorage.getItem("token")).toBe("valid-session-token");
      expect(screen.queryByText("Recovered Trader")).not.toBeInTheDocument();

      // Retry succeeds and restores session
      fireEvent.click(screen.getByRole("button", { name: /Retry verification/i }));
      expect(await screen.findByTestId("protected-user")).toHaveTextContent("Recovered Trader");
    } finally {
      api.defaults.adapter = origAdapter;
    }
  });

  it("displays actual Inactive status on Profile when user isActive is false", async () => {
    localStorage.setItem("token", "t-inactive");
    vi.spyOn(api, "get").mockResolvedValue({
      data: {
        user: {
          id: "u1",
          name: "Inactive User",
          email: "inact@example.com",
          role: "user",
          kycStatus: "verified",
          isActive: false,
        },
      },
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <Profile />
        </AuthProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Inactive")).toBeInTheDocument();
    expect(screen.getByText(/VERIFIED DEMO VERIFICATION/i)).toBeInTheDocument();
  });
});
