import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import api from "../utils/api";
import GeneralContext from "../context/GeneralContext";
import Summary from "../dashboard/Summary";
import BuyActionWindow from "../dashboard/BuyActionWindow";
import SellActionWindow from "../dashboard/SellActionWindow";
import Funds from "../dashboard/Funds";
import Markets from "../dashboard/Markets";
import AIChatbot from "../dashboard/AIChatbot";

const mockLivePrices = {
  INFY: { symbol: "INFY", price: 1500, change: -50, changePercent: "-3.23%", isDown: true, dayLow: 1490, dayHigh: 1560 },
  TCS: { symbol: "TCS", price: 4000, change: 100, changePercent: "+2.56%", isDown: false, dayLow: 3900, dayHigh: 4050 },
};

vi.mock("../hooks/useLivePrices", () => ({
  default: () => ({ prices: mockLivePrices, connectionStatus: "connected", isLive: true }),
  disconnectLiveSocket: vi.fn(),
}));

vi.mock("../hooks/useMarketCatalogue", () => ({
  default: () => ({
    instruments: [
      { symbol: "INFY", name: "Infosys Ltd", price: 3000, primaryExchange: "NSE", sector: "IT", dayLow: 1490, dayHigh: 1560 },
      { symbol: "TCS", name: "Tata Consultancy Services Ltd", price: 2000, primaryExchange: "NSE", sector: "IT", dayLow: 3900, dayHigh: 4050 },
    ],
    loading: false,
    error: "",
    reload: vi.fn(),
  }),
}));

vi.mock("react-chartjs-2", () => ({
  Doughnut: ({ data }) => (
    <div data-testid="mock-donut" data-values={JSON.stringify(data.datasets[0].data)} />
  ),
  Bar: () => <div data-testid="mock-bar" />,
}));

const ctxValue = {
  refreshCount: 0,
  triggerRefresh: vi.fn(),
  openBuyWindow: vi.fn(),
  openSellWindow: vi.fn(),
};

describe("Summary, SellActionWindow, Markets & AIChatbot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Summary reconciles total equity mathematically with losses and open positions and shows retry on error", async () => {
    const getSpy = vi.spyOn(api, "get");
    getSpy.mockRejectedValueOnce({ response: { data: { message: "Network down" } } });

    render(
      <MemoryRouter>
        <GeneralContext.Provider value={ctxValue}>
          <Summary />
        </GeneralContext.Provider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Network down")).toBeInTheDocument();

    // Retry succeeds with CNC holding + MIS position at a net loss
    getSpy.mockResolvedValueOnce({
      data: {
        funds: 10000,
        reservedFunds: 0,
        investedValue: 9000, // e.g. INFY 2 @ 1600 (3200) + TCS 1 @ 5800 (5800) = 9000
        holdingsCount: 1,
        positionsCount: 1,
        holdings: [{ name: "INFY", qty: 2, avg: 1600, price: 1500 }], // live value = 3000
        positions: [{ name: "TCS", product: "MIS", qty: 1, avg: 5800, price: 4000 }], // live value = 4000
        recentOrders: [],
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));

    // Current = 3000 + 4000 = 7000; Total Equity = 10000 + 7000 = 17000; P&L = -2000
    expect(await screen.findByText(/₹17,000\.00/)).toBeInTheDocument();
    expect(screen.getByText(/-₹2,000\.00/)).toBeInTheDocument();

    const donut = screen.getByTestId("mock-donut");
    expect(JSON.parse(donut.getAttribute("data-values"))).toEqual([10000, 3000, 4000]);
  });

  it("SellActionWindow loads MIS positions separately from CNC holdings and locks MARKET price", async () => {
    vi.spyOn(api, "get").mockImplementation((url) => {
      if (url === "/dashboard/holdings") return Promise.resolve({ data: [] });
      if (url === "/dashboard/positions") {
        return Promise.resolve({
          data: [{ _id: "p1", name: "INFY", product: "MIS", qty: 5, reservedQty: 1, availableQty: 4, avg: 1450, price: 1500 }],
        });
      }
      return Promise.resolve({ data: {} });
    });

    render(
      <MemoryRouter>
        <SellActionWindow stockName="INFY" initialProduct="MIS" onClose={vi.fn()} />
      </MemoryRouter>
    );

    expect(await screen.findByText(/4 shares/i)).toBeInTheDocument();
    const priceInput = screen.getByLabelText(/Simulated Market Price/i);
    expect(priceInput).toHaveAttribute("readonly");
    expect(priceInput).toHaveValue(1500);
  });

  it("Markets sorts by live simulated price and sends canonical symbol only when watching", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ data: [] });
    const postSpy = vi.spyOn(api, "post").mockResolvedValue({ data: { _id: "w1", name: "INFY" } });

    render(
      <MemoryRouter>
        <GeneralContext.Provider value={ctxValue}>
          <Markets />
        </GeneralContext.Provider>
      </MemoryRouter>
    );

    // Click Sim. Price header twice to sort descending by live price (TCS 4000 > INFY 1500)
    const priceHeader = screen.getByText(/Sim\. Price/i);
    fireEvent.click(priceHeader); // asc: INFY (1500), TCS (4000)
    let rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("INFY");

    fireEvent.click(priceHeader); // desc: TCS (4000), INFY (1500)
    rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("TCS");

    // No 52W Range fake label
    expect(screen.queryByText(/52W Range/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Session Range \(Sim\.\)/i)).toBeInTheDocument();

    // Watch sends only canonical symbol & exchange
    const watchBtns = screen.getAllByRole("button", { name: /Watch/i });
    fireEvent.click(watchBtns[0]);
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith("/dashboard/watchlist", {
        symbol: "TCS",
        exchange: "NSE",
      });
    });
  });

  it("AIChatbot shows consent disclosure before chat and ignores stale response after clearChat", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      data: {
        configured: true,
        disclosure: "Sends simulated portfolio to Google Gemini.",
      },
    });

    let rejectOrResolve;
    vi.spyOn(api, "post").mockImplementation(
      () =>
        new Promise((resolve) => {
          rejectOrResolve = resolve;
        })
    );

    render(<AIChatbot />);
    fireEvent.click(screen.getByRole("button", { name: /Open PaperKite AI Assistant/i }));

    expect(await screen.findByText(/Data Sharing Disclosure/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /I understand, continue to AI chat/i }));

    const input = await screen.findByPlaceholderText(/Ask about your simulated portfolio/i);
    fireEvent.change(input, { target: { value: "Hello AI" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/i }));

    // Clear chat while request is in flight
    fireEvent.click(screen.getByRole("button", { name: /Clear chat/i }));

    // Resolve stale response — must NOT appear
    rejectOrResolve({ data: { reply: "STALE_REPLY_SHOULD_NOT_SHOW" } });
    await waitFor(() => {
      expect(screen.queryByText(/STALE_REPLY_SHOULD_NOT_SHOW/)).not.toBeInTheDocument();
    });
  });

  it("BuyActionWindow reuses the same X-Idempotency-Key across transient failure retries and rotates on payload change", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ data: { funds: 50000 } });
    const postSpy = vi
      .spyOn(api, "post")
      .mockRejectedValueOnce(new Error("Network Timeout"))
      .mockResolvedValueOnce({ data: { message: "Bought 1 share of INFY" } });

    render(
      <MemoryRouter>
        <GeneralContext.Provider value={ctxValue}>
          <BuyActionWindow stockName="INFY" onClose={vi.fn()} />
        </GeneralContext.Provider>
      </MemoryRouter>
    );

    const buyBtn = await screen.findByRole("button", { name: /Buy INFY/i });
    fireEvent.click(buyBtn);

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const firstKey = postSpy.mock.calls[0][2]?.headers?.["X-Idempotency-Key"];
    expect(firstKey).toBeTruthy();

    // Retry same payload after transient error -> MUST reuse exact same key
    fireEvent.click(screen.getByRole("button", { name: /Buy INFY/i }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    const retryKey = postSpy.mock.calls[1][2]?.headers?.["X-Idempotency-Key"];
    expect(retryKey).toBe(firstKey);

    // Changing quantity after completion must generate a fresh key on next order
    postSpy.mockResolvedValueOnce({ data: { message: "Bought 2 shares of INFY" } });
    fireEvent.change(screen.getByLabelText(/Quantity/i), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: /Buy INFY/i }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(3));
    const thirdKey = postSpy.mock.calls[2][2]?.headers?.["X-Idempotency-Key"];
    expect(thirdKey).toBeTruthy();
    expect(thirdKey).not.toBe(firstKey);
  });

  it("Funds reuses the same X-Idempotency-Key when retrying a deposit after a transient server error", async () => {
    vi.spyOn(api, "get").mockImplementation((url) => {
      if (url === "/dashboard/funds") return Promise.resolve({ data: { funds: 0, reservedFunds: 0, totalFunds: 0 } });
      return Promise.resolve({ data: { entries: [] } });
    });

    const postSpy = vi
      .spyOn(api, "post")
      .mockRejectedValueOnce({ response: { status: 503, data: { message: "Temporary outage" } } })
      .mockResolvedValueOnce({ data: { message: "₹5,000.00 added" } });

    render(
      <MemoryRouter>
        <GeneralContext.Provider value={ctxValue}>
          <Funds />
        </GeneralContext.Provider>
      </MemoryRouter>
    );

    const amountInput = await screen.findByLabelText(/Enter virtual amount/i);
    fireEvent.change(amountInput, { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: /Add virtual funds/i }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const key1 = postSpy.mock.calls[0][2]?.headers?.["X-Idempotency-Key"];

    // Retry same deposit amount
    fireEvent.click(screen.getByRole("button", { name: /Add virtual funds/i }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    const key2 = postSpy.mock.calls[1][2]?.headers?.["X-Idempotency-Key"];
    expect(key2).toBe(key1);
  });

  it("AIChatbot falls back to built-in simulator assistant when Gemini key is not configured", async () => {
    vi.spyOn(api, "get").mockImplementation((url) => {
      if (url === "/ai/status") {
        return Promise.resolve({ data: { configured: false, provider: null, disclosure: "" } });
      }
      if (url === "/dashboard/summary") {
        return Promise.resolve({
          data: {
            funds: 54690,
            reservedFunds: 0,
            investedValue: 397.39,
            currentValue: 8882.57,
            totalEquity: 63572.57,
            totalPnl: 8485.18,
            totalPnlPercent: "2135.23",
            holdings: [{ name: "ADANIENT", qty: 3, avg: 100, price: 2554.53 }],
            positions: [{ name: "INFY", product: "MIS", qty: 1, avg: 1600, price: 1500 }],
            recentOrders: [],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    render(<AIChatbot />);
    fireEvent.click(screen.getByRole("button", { name: /Open PaperKite AI Assistant/i }));

    expect(await screen.findByText(/Built-in simulator assistant/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Which of my holdings are in a loss/i }));

    expect(await screen.findByText(/INFY/i)).toBeInTheDocument();
    expect(screen.getByText(/currently in a loss/i)).toBeInTheDocument();
  });

  it("AIChatbot truncates oversized prior assistant replies in historyPayload to avoid 1500-char rejection", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      data: {
        configured: true,
        disclosure: "Sends simulated portfolio to Google Gemini.",
      },
    });

    const longReply = "A".repeat(2200);
    const postSpy = vi
      .spyOn(api, "post")
      .mockResolvedValueOnce({ data: { reply: longReply } })
      .mockResolvedValueOnce({ data: { reply: "Follow-up reply ok" } });

    render(<AIChatbot />);
    fireEvent.click(screen.getByRole("button", { name: /Open PaperKite AI Assistant/i }));
    fireEvent.click(await screen.findByRole("button", { name: /I understand, continue to AI chat/i }));

    const input = await screen.findByPlaceholderText(/Ask about your simulated portfolio/i);
    fireEvent.change(input, { target: { value: "First question" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/i }));

    expect(await screen.findByText(longReply)).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "hii bro" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/i }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    const sentHistory = postSpy.mock.calls[1][1].history;
    const assistantEntry = sentHistory.find((item) => item.role === "assistant");
    expect(assistantEntry.content.length).toBeLessThanOrEqual(1400);
  });
});
