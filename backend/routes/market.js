const express = require("express");
const { marketEngine } = require("../services/marketEngine");
const { normalizeSymbol } = require("../data/instruments");

const router = express.Router();

// GET /api/market/instruments — canonical simulated instrument catalogue with live simulated quotes
router.get("/instruments", (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.slice(0, 60) : "";
  const instruments = marketEngine.getInstrumentsList(search);
  res.json({
    isSimulated: true,
    disclaimer: "Simulated market prices for educational paper trading only. Not exchange data.",
    seq: marketEngine.seq,
    count: instruments.length,
    instruments,
  });
});

// GET /api/market/snapshot — full simulated quote map keyed by canonical symbol
router.get("/snapshot", (_req, res) => {
  res.json(marketEngine.getSnapshot());
});

// GET /api/market/instruments/:symbol — single canonical instrument + quote
router.get("/instruments/:symbol", (req, res) => {
  const symbol = normalizeSymbol(req.params.symbol);
  const quote = marketEngine.getQuote(symbol);
  if (!quote) {
    return res.status(404).json({ message: `Instrument '${symbol}' not found.` });
  }
  return res.json({ isSimulated: true, instrument: quote });
});

module.exports = router;
