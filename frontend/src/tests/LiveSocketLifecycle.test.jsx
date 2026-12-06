import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";

const mockSockets = [];

vi.mock("socket.io-client", () => ({
  io: vi.fn((_url, opts) => {
    const handlers = {};
    const mgrHandlers = {};
    const sock = {
      auth: opts?.auth,
      connected: true,
      io: {
        on: vi.fn((ev, fn) => { mgrHandlers[ev] = fn; }),
        off: vi.fn(),
      },
      on: vi.fn((ev, fn) => { handlers[ev] = fn; }),
      connect: vi.fn(),
      disconnect: vi.fn(() => { sock.connected = false; }),
      removeAllListeners: vi.fn(),
      _emit: (ev, data) => handlers[ev]?.(data),
    };
    mockSockets.push(sock);
    return sock;
  }),
}));

import useLivePrices, { syncLiveSocketToken, disconnectLiveSocket } from "../hooks/useLivePrices";

function LivePricesHarness() {
  const { connectionStatus } = useLivePrices();
  return <div data-testid="status">{connectionStatus}</div>;
}

describe("Live Socket Auth Lifecycle", () => {
  beforeEach(() => {
    disconnectLiveSocket();
    mockSockets.length = 0;
    localStorage.clear();
  });

  it("reconnects with new token after password change without creating duplicate sockets", () => {
    localStorage.setItem("token", "old-jwt-token");
    const { unmount } = render(<LivePricesHarness />);

    expect(mockSockets).toHaveLength(1);
    expect(mockSockets[0].auth).toEqual({ token: "old-jwt-token" });

    // Simulate password change issuing replacement token
    act(() => {
      localStorage.setItem("token", "new-jwt-token");
      syncLiveSocketToken("new-jwt-token");
    });

    expect(mockSockets[0].disconnect).toHaveBeenCalledTimes(1);
    expect(mockSockets).toHaveLength(2);
    expect(mockSockets[1].auth).toEqual({ token: "new-jwt-token" });

    // Calling sync with same token again must NOT spawn a duplicate socket
    act(() => {
      syncLiveSocketToken("new-jwt-token");
    });
    expect(mockSockets).toHaveLength(2);

    unmount();
    disconnectLiveSocket();
  });
});
