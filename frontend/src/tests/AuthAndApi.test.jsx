import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import api, { setUnauthorizedHandler } from "../utils/api";
import Login from "../landing_page/signup/Login";
import Signup from "../landing_page/signup/Signup";
import Profile from "../dashboard/Profile";

const mockAuthState = {
  user: {
    id: "u1",
    name: "Test Trader",
    email: "trader@example.com",
    phone: "+91 9876543210",
    kycStatus: "verified",
    isActive: false,
  },
  login: vi.fn(),
  updateUser: vi.fn(),
  refreshUser: vi.fn(),
};

vi.mock("../context/AuthContext", () => ({
  useAuth: () => mockAuthState,
}));

describe("Auth, Interceptor & Profile", () => {
  beforeEach(() => {
    mockAuthState.login.mockReset();
    mockAuthState.updateUser.mockReset();
    mockAuthState.refreshUser.mockReset();
  });

  it("stays on Login page and shows error on wrong-password 401 without clearing session", async () => {
    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);
    localStorage.setItem("token", "existing-token");

    vi.spyOn(api, "post").mockRejectedValueOnce({
      response: { status: 401, data: { message: "Invalid email or password." } },
      config: { url: "/auth/login", headers: {} },
    });

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );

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
        <Signup />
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

  it("displays actual Inactive status on Profile when user isActive is false", () => {
    render(
      <MemoryRouter>
        <Profile />
      </MemoryRouter>
    );

    expect(screen.getByText("Inactive")).toBeInTheDocument();
    expect(screen.getByText(/VERIFIED DEMO VERIFICATION/i)).toBeInTheDocument();
  });
});
