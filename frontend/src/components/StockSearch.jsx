import { useState, useRef, useEffect, useId } from "react";
import useMarketCatalogue from "../hooks/useMarketCatalogue";
import useLivePrices from "../hooks/useLivePrices";

export default function StockSearch({
  value,
  onChange,
  placeholder = "Search stock e.g. INFY, RELIANCE",
  disabled = false,
  instrumentsOverride = null,
}) {
  const { instruments: serverInstruments, loading } = useMarketCatalogue();
  const { prices } = useLivePrices();
  const instruments = instrumentsOverride || serverInstruments;

  const [query, setQuery] = useState(value || "");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(Boolean(value));
  const [activeIndex, setActiveIndex] = useState(-1);

  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const listboxId = useId();

  useEffect(() => {
    const handler = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (value) {
      setQuery(value);
      setSelected(true);
    } else if (value === "") {
      setQuery("");
      setSelected(false);
    }
  }, [value]);

  const trimmed = query.trim().toUpperCase();
  const results =
    trimmed.length >= 1 && !selected
      ? instruments
          .filter(
            (s) =>
              s.symbol.includes(trimmed) ||
              s.name.toUpperCase().includes(trimmed) ||
              (s.sector && s.sector.toUpperCase().includes(trimmed))
          )
          .sort((a, b) => {
            const aStarts = a.symbol.startsWith(trimmed) ? 0 : 1;
            const bStarts = b.symbol.startsWith(trimmed) ? 0 : 1;
            return aStarts - bStarts || a.symbol.localeCompare(b.symbol);
          })
          .slice(0, 8)
      : [];

  const handleInput = (e) => {
    const val = e.target.value.toUpperCase();
    setQuery(val);
    setSelected(false);
    setActiveIndex(-1);
    // Always invalidate parent selection immediately when user edits the query
    onChange(null);
    setOpen(val.trim().length >= 1);
  };

  const handleSelect = (stock) => {
    const live = prices[stock.symbol];
    const resolvedPrice = live ? live.price : stock.price;
    const resolvedStock = {
      ...stock,
      price: resolvedPrice,
      exchange: stock.primaryExchange || stock.exchanges?.[0] || "NSE",
    };
    setQuery(stock.symbol);
    setSelected(true);
    setOpen(false);
    setActiveIndex(-1);
    onChange(resolvedStock);
  };

  const handleKeyDown = (e) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open && results.length > 0) {
        setOpen(true);
        setActiveIndex(0);
      } else if (results.length > 0) {
        setActiveIndex((prev) => (prev + 1) % results.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      }
    } else if (e.key === "Enter") {
      if (open && results.length > 0) {
        e.preventDefault();
        const target = activeIndex >= 0 ? results[activeIndex] : results[0];
        if (target) handleSelect(target);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <div style={{ position: "relative" }}>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && activeIndex >= 0 && results[activeIndex]
              ? `${listboxId}-opt-${results[activeIndex].symbol}`
              : undefined
          }
          className="form-control"
          value={query}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (query.trim().length >= 1 && !selected) setOpen(true);
          }}
          placeholder={loading && instruments.length === 0 ? "Loading instruments..." : placeholder}
          disabled={disabled}
          autoComplete="off"
          style={{
            paddingRight: selected ? 36 : 12,
            borderColor: selected ? "var(--zerodha-green)" : undefined,
          }}
        />
        {selected && (
          <span
            aria-label="Stock selected"
            style={{
              position: "absolute",
              right: 10,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--zerodha-green)",
              fontSize: 16,
            }}
          >
            ✓
          </span>
        )}
      </div>

      {open && results.length > 0 && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Matching instruments"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            background: "#fff",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-sm)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
            zIndex: 9999,
            maxHeight: 280,
            overflowY: "auto",
            listStyle: "none",
            margin: 0,
            padding: 0,
          }}
        >
          {results.map((stock, idx) => {
            const livePrice = prices[stock.symbol]?.price ?? stock.price;
            const isHighlighted = idx === activeIndex;
            return (
              <li
                key={stock.symbol}
                id={`${listboxId}-opt-${stock.symbol}`}
                role="option"
                aria-selected={isHighlighted}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(stock);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                style={{
                  padding: "10px 14px",
                  cursor: "pointer",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "1px solid var(--border)",
                  background: isHighlighted ? "#f0f6ff" : "#fff",
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{stock.symbol}</div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                    {stock.name}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    ₹{Number(livePrice || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    {stock.primaryExchange || "NSE"}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {open && results.length === 0 && trimmed.length >= 1 && !selected && (
        <div
          role="status"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            background: "#fff",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-sm)",
            padding: "12px 14px",
            fontSize: 13,
            color: "var(--text-muted)",
            zIndex: 9999,
            boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
          }}
        >
          No instruments found for "{trimmed}"
        </div>
      )}
    </div>
  );
}
