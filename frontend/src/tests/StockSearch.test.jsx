import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import StockSearch from "../components/StockSearch";

vi.mock("../hooks/useLivePrices", () => ({
  default: () => ({ prices: {}, connectionStatus: "disconnected", isLive: false }),
}));

vi.mock("../hooks/useMarketCatalogue", () => ({
  default: () => ({
    instruments: [
      { symbol: "INFY", name: "Infosys Ltd", price: 1540.3, primaryExchange: "NSE", sector: "IT" },
      { symbol: "TCS", name: "Tata Consultancy Services Ltd", price: 3820.5, primaryExchange: "NSE", sector: "IT" },
      { symbol: "RELIANCE", name: "Reliance Industries Ltd", price: 2450.75, primaryExchange: "NSE", sector: "Energy" },
    ],
    loading: false,
    error: "",
  }),
}));

describe("StockSearch", () => {
  it("clears parent selection immediately when typing after a prior selection and supports keyboard selection", () => {
    const onChange = vi.fn();
    render(<StockSearch value="" onChange={onChange} />);

    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "INF" } });
    expect(onChange).toHaveBeenCalledWith(null);

    // Select via keyboard ArrowDown + Enter
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ symbol: "INFY" })
    );
    expect(input).toHaveValue("INFY");

    // Typing a different query without selecting clears parent selection immediately
    fireEvent.change(input, { target: { value: "TC" } });
    expect(onChange).toHaveBeenLastCalledWith(null);

    // Escape closes dropdown
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
