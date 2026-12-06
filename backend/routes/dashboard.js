const express = require("express");
const { verifyToken } = require("../middleware/auth");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Order = require("../models/Order");
const Watchlist = require("../models/Watchlist");
const LedgerEntry = require("../models/LedgerEntry");
const User = require("../models/User");
const { getCanonicalInstrument, normalizeSymbol } = require("../data/instruments");
const { marketEngine } = require("../services/marketEngine");
const {
  placeOrder,
  cancelOrder,
  addVirtualFunds,
} = require("../services/orderService");
const { fromPaise, formatINR } = require("../utils/money");
const { isValidObjectId, parsePositiveInt } = require("../utils/validation");

const router = express.Router();

function enrichHolding(doc) {
  const quote = marketEngine.getQuote(doc.name);
  const livePricePaise = quote ? quote.pricePaise : doc.pricePaise;
  const livePrice = fromPaise(livePricePaise);
  const avgPaise = doc.avgPaise;
  const investedPaise = doc.costBasisPaise ?? doc.qty * avgPaise;
  const currentPaise = doc.qty * livePricePaise;
  const pnlPaise = currentPaise - investedPaise;
  return {
    _id: String(doc._id),
    name: doc.name,
    qty: doc.qty,
    reservedQty: doc.reservedQty || 0,
    availableQty: Math.max(0, doc.qty - (doc.reservedQty || 0)),
    avg: fromPaise(avgPaise),
    avgPaise,
    price: livePrice,
    pricePaise: livePricePaise,
    investedValue: fromPaise(investedPaise),
    currentValue: fromPaise(currentPaise),
    pnl: fromPaise(pnlPaise),
    dayChange: quote ? quote.change : 0,
    dayChangePercent: quote ? quote.changePercent : "0.00%",
    dayIsDown: quote ? quote.isDown : false,
  };
}

function enrichPosition(doc) {
  const base = enrichHolding(doc);
  return {
    ...base,
    product: doc.product,
  };
}

// ── HOLDINGS (CNC) ────────────────────────────────────────
router.get("/holdings", verifyToken, async (req, res, next) => {
  try {
    const holdings = await Holding.find({ user: req.user._id }).sort({ name: 1 });
    return res.json(holdings.map(enrichHolding));
  } catch (err) {
    return next(err);
  }
});

// ── POSITIONS (MIS) ───────────────────────────────────────
router.get("/positions", verifyToken, async (req, res, next) => {
  try {
    const positions = await Position.find({ user: req.user._id }).sort({ name: 1 });
    return res.json(positions.map(enrichPosition));
  } catch (err) {
    return next(err);
  }
});

// ── ORDERS ────────────────────────────────────────────────
router.get("/orders", verifyToken, async (req, res, next) => {
  try {
    const orders = await Order.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(500);
    return res.json(orders);
  } catch (err) {
    return next(err);
  }
});

// POST /api/dashboard/orders — place a new paper-trading order
router.post("/orders", verifyToken, async (req, res, next) => {
  try {
    const idempotencyKey = req.headers["x-idempotency-key"];
    const result = await placeOrder(req.user._id, req.body, { idempotencyKey });
    const { order, idempotent } = result;

    const action = order.mode === "BUY" ? "Bought" : "Sold";
    let message;
    if (order.status === "OPEN") {
      message = `Placed OPEN ${order.mode} LIMIT order for ${order.qty} share${order.qty > 1 ? "s" : ""} of ${order.name} @ ${formatINR(order.pricePaise)}.`;
    } else {
      message = `${action} ${order.qty} share${order.qty > 1 ? "s" : ""} of ${order.name} @ ${formatINR(order.pricePaise)} — ${formatINR(order.totalPaise)} ${order.mode === "BUY" ? "debited" : "credited"}.`;
    }

    return res.status(idempotent ? 200 : 201).json({
      message,
      idempotent,
      order,
    });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/dashboard/orders/:id — cancel an OPEN order
router.delete("/orders/:id", verifyToken, async (req, res, next) => {
  try {
    const order = await cancelOrder(req.user._id, req.params.id);
    return res.json({ message: "Order cancelled.", order });
  } catch (err) {
    return next(err);
  }
});

// ── FUNDS & LEDGER ────────────────────────────────────────
router.get("/funds", verifyToken, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: "User not found." });
    return res.json({
      funds: fromPaise(user.fundsPaise),
      reservedFunds: fromPaise(user.reservedFundsPaise),
      totalFunds: fromPaise(user.fundsPaise + user.reservedFundsPaise),
      fundsPaise: user.fundsPaise,
      reservedFundsPaise: user.reservedFundsPaise,
      isSimulated: true,
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/funds/add", verifyToken, async (req, res, next) => {
  try {
    const idempotencyKey = req.headers["x-idempotency-key"] || req.body?.idempotencyKey;
    const result = await addVirtualFunds(req.user._id, req.body?.amount, { idempotencyKey });
    return res.status(result.idempotent ? 200 : 201).json({
      message: `${formatINR(result.entry.amountPaise)} virtual funds added successfully.`,
      funds: result.funds,
      reservedFunds: result.reservedFunds,
      entry: result.entry,
      idempotent: result.idempotent,
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/ledger", verifyToken, async (req, res, next) => {
  try {
    const limit = parsePositiveInt(req.query.limit, 50, { min: 1, max: 200 }) || 50;
    const page = parsePositiveInt(req.query.page, 1, { min: 1, max: 1000 }) || 1;
    const [total, entries] = await Promise.all([
      LedgerEntry.countDocuments({ user: req.user._id }),
      LedgerEntry.find({ user: req.user._id })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
    ]);
    return res.json({
      entries: entries.map((e) => e.toDTO()),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    return next(err);
  }
});

// ── WATCHLIST ─────────────────────────────────────────────
router.get("/watchlist", verifyToken, async (req, res, next) => {
  try {
    const list = await Watchlist.find({ user: req.user._id }).sort({ createdAt: 1 });
    const enriched = list.map((item) => {
      const quote = marketEngine.getQuote(item.name);
      return {
        _id: String(item._id),
        name: item.name,
        companyName: quote?.name || item.name,
        exchange: item.exchange,
        price: quote ? quote.price : 0,
        change: quote ? quote.change : 0,
        changePercent: quote ? quote.changePercent : "0.00%",
        isDown: quote ? quote.isDown : false,
        isSimulated: true,
      };
    });
    return res.json(enriched);
  } catch (err) {
    return next(err);
  }
});

router.post("/watchlist", verifyToken, async (req, res, next) => {
  try {
    const rawSymbol = req.body?.symbol ?? req.body?.name;
    const symbol = normalizeSymbol(rawSymbol);
    const instrument = getCanonicalInstrument(symbol);
    if (!instrument) {
      return res.status(400).json({ message: `Unknown stock symbol: '${symbol || ""}'.` });
    }

    const exchange = String(req.body?.exchange || instrument.primaryExchange || "NSE")
      .trim()
      .toUpperCase();
    if (!instrument.exchanges.includes(exchange)) {
      return res.status(400).json({ message: `Unsupported exchange '${exchange}' for ${instrument.symbol}.` });
    }

    const exists = await Watchlist.findOne({ user: req.user._id, name: instrument.symbol });
    if (exists) {
      return res.status(409).json({ message: "Already in watchlist." });
    }

    const item = await Watchlist.create({
      user: req.user._id,
      name: instrument.symbol,
      exchange,
    });
    const quote = marketEngine.getQuote(instrument.symbol);

    return res.status(201).json({
      _id: String(item._id),
      name: item.name,
      companyName: quote?.name || instrument.name,
      exchange: item.exchange,
      price: quote ? quote.price : 0,
      change: quote ? quote.change : 0,
      changePercent: quote ? quote.changePercent : "0.00%",
      isDown: quote ? quote.isDown : false,
      isSimulated: true,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "Already in watchlist." });
    }
    return next(err);
  }
});

router.delete("/watchlist/:id", verifyToken, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid watchlist item ID." });
    }
    const deleted = await Watchlist.findOneAndDelete({
      _id: req.params.id,
      user: req.user._id,
    });
    if (!deleted) {
      return res.status(404).json({ message: "Watchlist item not found." });
    }
    return res.json({ message: "Removed from watchlist." });
  } catch (err) {
    return next(err);
  }
});

// ── SUMMARY / PORTFOLIO ───────────────────────────────────
router.get("/summary", verifyToken, async (req, res, next) => {
  try {
    const [user, rawHoldings, rawPositions, recentOrders] = await Promise.all([
      User.findById(req.user._id),
      Holding.find({ user: req.user._id }),
      Position.find({ user: req.user._id }),
      Order.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(5),
    ]);
    if (!user) return res.status(404).json({ message: "User not found." });

    const holdings = rawHoldings.map(enrichHolding);
    const positions = rawPositions.map(enrichPosition);

    const holdingsInvestedPaise = rawHoldings.reduce(
      (sum, h) => sum + (h.costBasisPaise ?? h.qty * h.avgPaise),
      0
    );
    const holdingsCurrentPaise = holdings.reduce(
      (sum, h) => sum + h.qty * h.pricePaise,
      0
    );

    const positionsInvestedPaise = rawPositions.reduce(
      (sum, p) => sum + (p.costBasisPaise ?? p.qty * p.avgPaise),
      0
    );
    const positionsCurrentPaise = positions.reduce(
      (sum, p) => sum + p.qty * p.pricePaise,
      0
    );

    const totalInvestedPaise = holdingsInvestedPaise + positionsInvestedPaise;
    const totalCurrentPaise = holdingsCurrentPaise + positionsCurrentPaise;
    const totalPnlPaise = totalCurrentPaise - totalInvestedPaise;
    const totalPnlPercent =
      totalInvestedPaise > 0
        ? Number(((totalPnlPaise / totalInvestedPaise) * 100).toFixed(2))
        : 0;

    const fundsPaise = user.fundsPaise;
    const reservedFundsPaise = user.reservedFundsPaise;
    const totalEquityPaise = fundsPaise + reservedFundsPaise + totalCurrentPaise;

    return res.json({
      user: user.toSafeObject(),
      funds: fromPaise(fundsPaise),
      reservedFunds: fromPaise(reservedFundsPaise),
      holdingsInvestedValue: fromPaise(holdingsInvestedPaise),
      holdingsCurrentValue: fromPaise(holdingsCurrentPaise),
      positionsInvestedValue: fromPaise(positionsInvestedPaise),
      positionsCurrentValue: fromPaise(positionsCurrentPaise),
      investedValue: fromPaise(totalInvestedPaise),
      currentValue: fromPaise(totalCurrentPaise),
      totalEquity: fromPaise(totalEquityPaise),
      totalPnl: fromPaise(totalPnlPaise),
      totalPnlPercent: totalPnlPercent.toFixed(2),
      holdingsCount: holdings.length,
      positionsCount: positions.length,
      recentOrders,
      holdings: holdings.map((h) => ({
        name: h.name,
        qty: h.qty,
        avg: h.avg,
        price: h.price,
      })),
      positions: positions.map((p) => ({
        name: p.name,
        product: p.product,
        qty: p.qty,
        avg: p.avg,
        price: p.price,
      })),
      isSimulated: true,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
