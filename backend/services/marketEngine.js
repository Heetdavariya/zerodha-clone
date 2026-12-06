const { INSTRUMENTS, getCanonicalInstrument } = require("../data/instruments");
const { fromPaise } = require("../utils/money");

// Mulberry32 deterministic PRNG for reproducible simulated market ticks
function createSeededRng(seed = 20260412) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class SimulatedMarketEngine {
  constructor({ seed } = {}) {
    this.seed = seed ?? Number(process.env.MARKET_SIM_SEED || 20260412);
    this.rng = createSeededRng(this.seed);
    this.seq = 0;
    this.intervalHandle = null;
    this.tickListeners = new Set();
    this.state = new Map();
    this.reset();
  }

  reset(seed = this.seed) {
    this.seed = seed;
    this.rng = createSeededRng(seed);
    this.seq = 1;
    this.state.clear();
    const now = new Date().toISOString();
    for (const inst of INSTRUMENTS) {
      this.state.set(inst.symbol, {
        symbol: inst.symbol,
        name: inst.name,
        sector: inst.sector,
        exchanges: inst.exchanges,
        primaryExchange: inst.primaryExchange,
        openPricePaise: inst.basePricePaise,
        pricePaise: inst.basePricePaise,
        dayHighPaise: inst.basePricePaise,
        dayLowPaise: inst.basePricePaise,
        updatedAt: now,
      });
    }
  }

  _formatQuote(entry) {
    const changePaise = entry.pricePaise - entry.openPricePaise;
    const changePct = entry.openPricePaise > 0
      ? Number(((changePaise / entry.openPricePaise) * 100).toFixed(2))
      : 0;
    return {
      symbol: entry.symbol,
      name: entry.name,
      sector: entry.sector,
      exchanges: entry.exchanges,
      primaryExchange: entry.primaryExchange,
      price: fromPaise(entry.pricePaise),
      pricePaise: entry.pricePaise,
      openPrice: fromPaise(entry.openPricePaise),
      openPricePaise: entry.openPricePaise,
      dayHigh: fromPaise(entry.dayHighPaise),
      dayLow: fromPaise(entry.dayLowPaise),
      change: fromPaise(changePaise),
      changePercent: `${changePaise >= 0 ? "+" : ""}${changePct.toFixed(2)}%`,
      isDown: changePaise < 0,
      seq: this.seq,
      updatedAt: entry.updatedAt,
      isSimulated: true,
    };
  }

  getQuote(rawSymbol) {
    const inst = getCanonicalInstrument(rawSymbol);
    if (!inst) return null;
    const entry = this.state.get(inst.symbol);
    return entry ? this._formatQuote(entry) : null;
  }

  getPricePaise(rawSymbol) {
    const inst = getCanonicalInstrument(rawSymbol);
    if (!inst) return null;
    const entry = this.state.get(inst.symbol);
    return entry ? entry.pricePaise : null;
  }

  setPricePaise(rawSymbol, newPricePaise) {
    const inst = getCanonicalInstrument(rawSymbol);
    if (!inst) {
      throw new Error(`Unknown symbol: ${rawSymbol}`);
    }
    if (!Number.isSafeInteger(newPricePaise) || newPricePaise <= 0) {
      throw new Error("Simulated price in paise must be a positive integer.");
    }
    const entry = this.state.get(inst.symbol);
    entry.pricePaise = newPricePaise;
    entry.dayHighPaise = Math.max(entry.dayHighPaise, newPricePaise);
    entry.dayLowPaise = Math.min(entry.dayLowPaise, newPricePaise);
    entry.updatedAt = new Date().toISOString();
    this.seq += 1;

    const quote = this._formatQuote(entry);
    const updates = { [inst.symbol]: quote };
    for (const listener of this.tickListeners) {
      Promise.resolve(listener(updates, this.seq)).catch((err) => {
        console.error("Market tick listener error:", err.message);
      });
    }
    return quote;
  }

  getSnapshot() {
    const prices = {};
    for (const [symbol, entry] of this.state.entries()) {
      prices[symbol] = this._formatQuote(entry);
    }
    return {
      seq: this.seq,
      isSimulated: true,
      disclaimer: "Simulated market prices for educational paper trading only. Not exchange data.",
      updatedAt: new Date().toISOString(),
      prices,
    };
  }

  getInstrumentsList(search = "") {
    const q = String(search || "").trim().toUpperCase();
    const list = [];
    for (const entry of this.state.values()) {
      if (
        !q ||
        entry.symbol.includes(q) ||
        entry.name.toUpperCase().includes(q) ||
        entry.sector.toUpperCase().includes(q)
      ) {
        list.push(this._formatQuote(entry));
      }
    }
    return list;
  }

  step() {
    this.seq += 1;
    const now = new Date().toISOString();
    const updates = {};

    for (const [symbol, entry] of this.state.entries()) {
      const rand = this.rng();
      const movePct =
        rand < 0.02
          ? (this.rng() - 0.5) * 0.01
          : (this.rng() - 0.5) * 0.005;

      const minPaise = Math.max(100, Math.round(entry.openPricePaise * 0.8));
      const maxPaise = Math.round(entry.openPricePaise * 1.2);
      const rawNext = Math.round(entry.pricePaise * (1 + movePct));
      const nextPaise = Math.max(minPaise, Math.min(maxPaise, rawNext));

      entry.pricePaise = nextPaise;
      entry.dayHighPaise = Math.max(entry.dayHighPaise, nextPaise);
      entry.dayLowPaise = Math.min(entry.dayLowPaise, nextPaise);
      entry.updatedAt = now;

      updates[symbol] = this._formatQuote(entry);
    }

    for (const listener of this.tickListeners) {
      Promise.resolve(listener(updates, this.seq)).catch((err) => {
        console.error("Market tick listener error:", err.message);
      });
    }

    return { seq: this.seq, updates };
  }

  onTick(listener) {
    this.tickListeners.add(listener);
    return () => this.tickListeners.delete(listener);
  }

  start(intervalMs = 1000) {
    if (this.intervalHandle) return;
    this.intervalHandle = setInterval(() => {
      this.step();
    }, intervalMs);
    if (typeof this.intervalHandle.unref === "function") {
      this.intervalHandle.unref();
    }
  }

  stop() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }
}

const marketEngine = new SimulatedMarketEngine();

module.exports = { SimulatedMarketEngine, marketEngine };
