const crypto = require("crypto");
const User = require("../models/User");
const Order = require("../models/Order");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const LedgerEntry = require("../models/LedgerEntry");
const { getCanonicalInstrument, normalizeSymbol } = require("../data/instruments");
const { marketEngine } = require("./marketEngine");
const { runInTransaction } = require("../utils/dbTransaction");
const { fromPaise, parseStrictRupeesToPaise, formatINR } = require("../utils/money");
const { isValidObjectId } = require("../utils/validation");

const SUPPORTED_MODES = new Set(["BUY", "SELL"]);
const SUPPORTED_PRODUCTS = new Set(["CNC", "MIS"]);
const SUPPORTED_ORDER_TYPES = new Set(["MARKET", "LIMIT"]);
const MAX_QTY = 1_000_000;

function createHttpError(statusCode, message, errors) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (errors) err.errors = errors;
  return err;
}

function sha256Hex(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

function computeOrderFingerprint({ symbol, exchange, mode, product, orderType, qty, limitPricePaise }) {
  return sha256Hex({
    symbol,
    exchange,
    mode,
    product,
    orderType,
    qty,
    limitPricePaise: orderType === "LIMIT" ? limitPricePaise : null,
  });
}

function computeDepositFingerprint(amountPaise) {
  return sha256Hex({ type: "DEPOSIT", amountPaise });
}

function isIdempotencyDuplicateError(err) {
  return Boolean(err && err.code === 11000 && JSON.stringify(err.keyPattern || err.message || "").includes("idempotencyKey"));
}

function parseWholeQuantity(rawQty) {
  if (rawQty === null || rawQty === undefined || rawQty === "" || typeof rawQty === "boolean") {
    return { error: "Quantity is required." };
  }
  let qty;
  if (typeof rawQty === "number") {
    qty = rawQty;
  } else if (typeof rawQty === "string") {
    const trimmed = rawQty.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { error: "Quantity must be a positive whole integer." };
    }
    qty = Number(trimmed);
  } else {
    return { error: "Quantity must be a positive whole integer." };
  }

  if (!Number.isSafeInteger(qty) || qty < 1 || qty > MAX_QTY) {
    return { error: `Quantity must be a whole integer between 1 and ${MAX_QTY.toLocaleString("en-IN")}.` };
  }
  return { qty };
}

function validateOrderInput(body = {}, headerIdempotencyKey) {
  const rawSymbol = body.symbol ?? body.name;
  const symbol = normalizeSymbol(rawSymbol);
  const instrument = getCanonicalInstrument(symbol);
  if (!instrument) {
    throw createHttpError(400, `Unsupported or unknown stock symbol: '${symbol || ""}'.`);
  }

  const exchange = String(body.exchange || instrument.primaryExchange || "NSE").trim().toUpperCase();
  if (!instrument.exchanges.includes(exchange)) {
    throw createHttpError(400, `Exchange '${exchange}' is not supported for ${instrument.symbol}.`);
  }

  const mode = String(body.mode || "").trim().toUpperCase();
  if (!SUPPORTED_MODES.has(mode)) {
    throw createHttpError(400, "Order mode must be BUY or SELL.");
  }

  const product = String(body.product || "CNC").trim().toUpperCase();
  if (!SUPPORTED_PRODUCTS.has(product)) {
    throw createHttpError(400, "Product must be CNC (delivery) or MIS (intraday).");
  }

  const orderType = String(body.orderType || "MARKET").trim().toUpperCase();
  if (!SUPPORTED_ORDER_TYPES.has(orderType)) {
    throw createHttpError(400, "Order type must be MARKET or LIMIT.");
  }

  const qtyRes = parseWholeQuantity(body.qty);
  if (qtyRes.error) {
    throw createHttpError(400, qtyRes.error);
  }

  let limitPricePaise = null;
  if (orderType === "LIMIT") {
    const priceRes = parseStrictRupeesToPaise(body.price, {
      minPaise: 1,
      field: "Limit price",
    });
    if (priceRes.error) {
      throw createHttpError(400, priceRes.error);
    }
    limitPricePaise = priceRes.paise;
  }

  let idempotencyKey;
  const rawKey = headerIdempotencyKey ?? body.idempotencyKey;
  if (rawKey !== undefined && rawKey !== null && rawKey !== "") {
    if (typeof rawKey !== "string") {
      throw createHttpError(400, "Idempotency key must be a string.");
    }
    const trimmedKey = rawKey.trim();
    if (trimmedKey.length < 8 || trimmedKey.length > 128) {
      throw createHttpError(400, "Idempotency key must be 8–128 characters.");
    }
    idempotencyKey = trimmedKey;
  }

  const fingerprint = computeOrderFingerprint({
    symbol: instrument.symbol,
    exchange,
    mode,
    product,
    orderType,
    qty: qtyRes.qty,
    limitPricePaise,
  });

  return {
    instrument,
    exchange,
    mode,
    product,
    orderType,
    qty: qtyRes.qty,
    limitPricePaise,
    idempotencyKey,
    fingerprint,
  };
}

function getPortfolioModel(product) {
  return product === "MIS" ? Position : Holding;
}

function getPortfolioFilter(userId, symbol, product) {
  if (product === "MIS") {
    return { user: userId, name: symbol, product: "MIS" };
  }
  return { user: userId, name: symbol };
}

async function applyBuyPortfolio({ userId, symbol, product, qty, fillPricePaise, session }) {
  const Model = getPortfolioModel(product);
  const filter = getPortfolioFilter(userId, symbol, product);
  const totalCostPaise = qty * fillPricePaise;
  const existing = await Model.findOne(filter).session(session);
  const qtyBefore = existing ? existing.qty : 0;

  if (existing) {
    const oldCostBasis = existing.costBasisPaise ?? existing.qty * existing.avgPaise;
    const newQty = existing.qty + qty;
    const newCostBasis = oldCostBasis + totalCostPaise;
    const newAvgPaise = Math.round(newCostBasis / newQty);

    existing.qty = newQty;
    existing.costBasisPaise = newCostBasis;
    existing.avgPaise = newAvgPaise;
    existing.avg = fromPaise(newAvgPaise);
    existing.pricePaise = fillPricePaise;
    existing.price = fromPaise(fillPricePaise);
    await existing.save({ session });
  } else {
    const payload = {
      user: userId,
      name: symbol,
      qty,
      reservedQty: 0,
      costBasisPaise: totalCostPaise,
      avgPaise: fillPricePaise,
      avg: fromPaise(fillPricePaise),
      pricePaise: fillPricePaise,
      price: fromPaise(fillPricePaise),
      ...(product === "MIS" ? { product: "MIS" } : {}),
    };
    await Model.create([payload], { session });
  }

  return { qtyBefore, qtyAfter: qtyBefore + qty };
}

async function applySellPortfolio({ userId, symbol, product, qty, fillPricePaise, fromReserved = false, session }) {
  const Model = getPortfolioModel(product);
  const filter = getPortfolioFilter(userId, symbol, product);
  const existing = await Model.findOne(filter).session(session);

  if (!existing) {
    throw createHttpError(
      400,
      `No ${product === "MIS" ? "MIS position" : "CNC holding"} found for ${symbol}.`
    );
  }

  const reservedQty = existing.reservedQty || 0;
  if (fromReserved) {
    if (reservedQty < qty || existing.qty < qty) {
      throw createHttpError(409, `Reserved ${product} quantity is insufficient for execution.`);
    }
  } else {
    const availableQty = existing.qty - reservedQty;
    if (availableQty < qty) {
      throw createHttpError(
        400,
        `Insufficient available ${product === "MIS" ? "MIS position" : "CNC holding"} quantity (available: ${availableQty}).`
      );
    }
  }

  const qtyBefore = existing.qty;
  const oldCostBasis = existing.costBasisPaise ?? existing.qty * existing.avgPaise;
  const removedCostPaise = Math.round((oldCostBasis * qty) / existing.qty);
  const proceedsPaise = qty * fillPricePaise;
  const realizedPnlPaise = proceedsPaise - removedCostPaise;

  const newQty = existing.qty - qty;
  const newReservedQty = fromReserved ? reservedQty - qty : reservedQty;
  const newCostBasis = Math.max(0, oldCostBasis - removedCostPaise);
  const newAvgPaise = newQty > 0 ? Math.round(newCostBasis / newQty) : 0;

  if (newQty === 0 && newReservedQty === 0) {
    await existing.deleteOne({ session });
  } else {
    existing.qty = newQty;
    existing.reservedQty = newReservedQty;
    existing.costBasisPaise = newCostBasis;
    existing.avgPaise = newAvgPaise;
    existing.avg = fromPaise(newAvgPaise);
    existing.pricePaise = fillPricePaise;
    existing.price = fromPaise(fillPricePaise);
    await existing.save({ session });
  }

  return { qtyBefore, qtyAfter: newQty, realizedPnlPaise, proceedsPaise };
}

async function resolveExistingOrderIdempotency(userId, idempotencyKey, fingerprint, session) {
  const existingOrder = await Order.findOne({ user: userId, idempotencyKey }).session(session || null);
  if (!existingOrder) return null;

  if (existingOrder.idempotencyFingerprint && existingOrder.idempotencyFingerprint !== fingerprint) {
    throw createHttpError(
      409,
      "Idempotency key was already used with a different order payload."
    );
  }

  const currentUser = await User.findById(userId).session(session || null);
  return {
    idempotent: true,
    order: existingOrder,
    funds: currentUser ? fromPaise(currentUser.fundsPaise) : 0,
  };
}

async function placeOrder(userId, rawBody, { idempotencyKey: headerKey, _beforeCommitHook } = {}) {
  const input = validateOrderInput(rawBody, headerKey);
  const { instrument, exchange, mode, product, orderType, qty, limitPricePaise, idempotencyKey, fingerprint } = input;

  const marketPricePaise = marketEngine.getPricePaise(instrument.symbol);
  const placedAtSeq = marketEngine.seq;
  if (!Number.isSafeInteger(marketPricePaise) || marketPricePaise <= 0) {
    throw createHttpError(503, "Simulated market price is temporarily unavailable.");
  }

  const isImmediate =
    orderType === "MARKET" ||
    (mode === "BUY" && marketPricePaise <= limitPricePaise) ||
    (mode === "SELL" && marketPricePaise >= limitPricePaise);

  try {
    return await runInTransaction(async (session) => {
      if (idempotencyKey) {
        const hit = await resolveExistingOrderIdempotency(userId, idempotencyKey, fingerprint, session);
        if (hit) return hit;
      }

      const activeCheck = await User.findById(userId).select("isActive").session(session);
      if (!activeCheck) throw createHttpError(404, "User not found.");
      if (!activeCheck.isActive) throw createHttpError(403, "Account is deactivated.");

      if (isImmediate) {
        const fillPricePaise = marketPricePaise;
        const totalPaise = qty * fillPricePaise;
        if (!Number.isSafeInteger(totalPaise)) {
          throw createHttpError(400, "Order value exceeds safe precision limits.");
        }

        if (mode === "BUY") {
          const updatedUser = await User.findOneAndUpdate(
            { _id: userId, isActive: true, fundsPaise: { $gte: totalPaise } },
            { $inc: { fundsPaise: -totalPaise } },
            { new: true, session }
          );
          if (!updatedUser) {
            const exists = await User.findById(userId).select("isActive").session(session);
            if (!exists) throw createHttpError(404, "User not found.");
            if (!exists.isActive) throw createHttpError(403, "Account is deactivated.");
            throw createHttpError(400, "Insufficient available funds.");
          }
          updatedUser.funds = fromPaise(updatedUser.fundsPaise);
          await updatedUser.save({ session });

          const balanceAfterPaise = updatedUser.fundsPaise;
          const balanceBeforePaise = balanceAfterPaise + totalPaise;
          const { qtyBefore, qtyAfter } = await applyBuyPortfolio({
            userId,
            symbol: instrument.symbol,
            product,
            qty,
            fillPricePaise,
            session,
          });

          if (typeof _beforeCommitHook === "function") {
            await _beforeCommitHook({ stage: "before_order_create", session });
          }

          const [order] = await Order.create(
            [
              {
                user: userId,
                name: instrument.symbol,
                exchange,
                mode,
                orderType,
                product,
                qty,
                price: fromPaise(fillPricePaise),
                pricePaise: fillPricePaise,
                limitPricePaise,
                executedPricePaise: fillPricePaise,
                totalPaise,
                realizedPnlPaise: 0,
                status: "EXECUTED",
                createdAtSeq: placedAtSeq,
                executedAt: new Date(),
                ...(idempotencyKey
                  ? { idempotencyKey, idempotencyFingerprint: fingerprint }
                  : {}),
              },
            ],
            { session }
          );

          await LedgerEntry.create(
            [
              {
                user: userId,
                order: order._id,
                type: "ORDER_BUY",
                symbol: instrument.symbol,
                product,
                amountPaise: -totalPaise,
                balanceBeforePaise,
                balanceAfterPaise,
                reservedBeforePaise: updatedUser.reservedFundsPaise,
                reservedAfterPaise: updatedUser.reservedFundsPaise,
                qtyBefore,
                qtyAfter,
                realizedPnlPaise: 0,
                description: `Bought ${qty} ${instrument.symbol} (${product} ${orderType}) @ ${formatINR(fillPricePaise)}`,
              },
            ],
            { session }
          );

          return { idempotent: false, order, funds: updatedUser.funds };
        }

        // Immediate SELL
        const { qtyBefore, qtyAfter, realizedPnlPaise, proceedsPaise } = await applySellPortfolio({
          userId,
          symbol: instrument.symbol,
          product,
          qty,
          fillPricePaise,
          fromReserved: false,
          session,
        });

        const updatedUser = await User.findOneAndUpdate(
          { _id: userId, isActive: true },
          { $inc: { fundsPaise: proceedsPaise } },
          { new: true, session }
        );
        if (!updatedUser) {
          throw createHttpError(403, "Account not found or deactivated.");
        }
        updatedUser.funds = fromPaise(updatedUser.fundsPaise);
        await updatedUser.save({ session });

        if (typeof _beforeCommitHook === "function") {
          await _beforeCommitHook({ stage: "before_order_create", session });
        }

        const [order] = await Order.create(
          [
            {
              user: userId,
              name: instrument.symbol,
              exchange,
              mode,
              orderType,
              product,
              qty,
              price: fromPaise(fillPricePaise),
              pricePaise: fillPricePaise,
              limitPricePaise,
              executedPricePaise: fillPricePaise,
              totalPaise: proceedsPaise,
              realizedPnlPaise,
              status: "EXECUTED",
              createdAtSeq: placedAtSeq,
              executedAt: new Date(),
              ...(idempotencyKey
                ? { idempotencyKey, idempotencyFingerprint: fingerprint }
                : {}),
            },
          ],
          { session }
        );

        await LedgerEntry.create(
          [
            {
              user: userId,
              order: order._id,
              type: "ORDER_SELL",
              symbol: instrument.symbol,
              product,
              amountPaise: proceedsPaise,
              balanceBeforePaise: updatedUser.fundsPaise - proceedsPaise,
              balanceAfterPaise: updatedUser.fundsPaise,
              reservedBeforePaise: updatedUser.reservedFundsPaise,
              reservedAfterPaise: updatedUser.reservedFundsPaise,
              qtyBefore,
              qtyAfter,
              realizedPnlPaise,
              description: `Sold ${qty} ${instrument.symbol} (${product} ${orderType}) @ ${formatINR(fillPricePaise)}`,
            },
          ],
          { session }
        );

        return { idempotent: false, order, funds: updatedUser.funds };
      }

      // Pending LIMIT order (OPEN)
      const reservePaise = qty * limitPricePaise;
      if (!Number.isSafeInteger(reservePaise)) {
        throw createHttpError(400, "Order value exceeds safe precision limits.");
      }

      if (mode === "BUY") {
        const updatedUser = await User.findOneAndUpdate(
          { _id: userId, isActive: true, fundsPaise: { $gte: reservePaise } },
          { $inc: { fundsPaise: -reservePaise, reservedFundsPaise: reservePaise } },
          { new: true, session }
        );
        if (!updatedUser) {
          const exists = await User.findById(userId).select("isActive").session(session);
          if (!exists) throw createHttpError(404, "User not found.");
          if (!exists.isActive) throw createHttpError(403, "Account is deactivated.");
          throw createHttpError(400, "Insufficient available funds for limit order.");
        }
        updatedUser.funds = fromPaise(updatedUser.fundsPaise);
        await updatedUser.save({ session });

        if (typeof _beforeCommitHook === "function") {
          await _beforeCommitHook({ stage: "before_order_create", session });
        }

        const [order] = await Order.create(
          [
            {
              user: userId,
              name: instrument.symbol,
              exchange,
              mode,
              orderType: "LIMIT",
              product,
              qty,
              price: fromPaise(limitPricePaise),
              pricePaise: limitPricePaise,
              limitPricePaise,
              executedPricePaise: null,
              totalPaise: reservePaise,
              realizedPnlPaise: 0,
              status: "OPEN",
              createdAtSeq: placedAtSeq,
              ...(idempotencyKey
                ? { idempotencyKey, idempotencyFingerprint: fingerprint }
                : {}),
            },
          ],
          { session }
        );

        await LedgerEntry.create(
          [
            {
              user: userId,
              order: order._id,
              type: "ORDER_RESERVE",
              symbol: instrument.symbol,
              product,
              amountPaise: 0,
              balanceBeforePaise: updatedUser.fundsPaise + reservePaise,
              balanceAfterPaise: updatedUser.fundsPaise,
              reservedBeforePaise: updatedUser.reservedFundsPaise - reservePaise,
              reservedAfterPaise: updatedUser.reservedFundsPaise,
              qtyBefore: null,
              qtyAfter: null,
              realizedPnlPaise: 0,
              description: `Reserved ${formatINR(reservePaise)} for OPEN BUY LIMIT ${qty} ${instrument.symbol} @ ${formatINR(limitPricePaise)}`,
            },
          ],
          { session }
        );

        return { idempotent: false, order, funds: updatedUser.funds };
      }

      // Pending SELL LIMIT: reserve shares in matching Holding/Position
      const Model = getPortfolioModel(product);
      const filter = getPortfolioFilter(userId, instrument.symbol, product);
      const portfolio = await Model.findOne(filter).session(session);
      const availableQty = portfolio ? portfolio.qty - (portfolio.reservedQty || 0) : 0;
      if (!portfolio || availableQty < qty) {
        throw createHttpError(
          400,
          `Insufficient available ${product === "MIS" ? "MIS position" : "CNC holding"} quantity (available: ${availableQty}).`
        );
      }

      portfolio.reservedQty = (portfolio.reservedQty || 0) + qty;
      await portfolio.save({ session });

      if (typeof _beforeCommitHook === "function") {
        await _beforeCommitHook({ stage: "before_order_create", session });
      }

      const [order] = await Order.create(
        [
          {
            user: userId,
            name: instrument.symbol,
            exchange,
            mode,
            orderType: "LIMIT",
            product,
            qty,
            price: fromPaise(limitPricePaise),
            pricePaise: limitPricePaise,
            limitPricePaise,
            executedPricePaise: null,
            totalPaise: reservePaise,
            realizedPnlPaise: 0,
            status: "OPEN",
            createdAtSeq: placedAtSeq,
            ...(idempotencyKey
              ? { idempotencyKey, idempotencyFingerprint: fingerprint }
              : {}),
          },
        ],
        { session }
      );

      return { idempotent: false, order, funds: null };
    });
  } catch (err) {
    if (idempotencyKey && isIdempotencyDuplicateError(err)) {
      const hit = await resolveExistingOrderIdempotency(userId, idempotencyKey, fingerprint, null);
      if (hit) return hit;
    }
    throw err;
  }
}

async function releaseOrderReservation(order, session, descriptionPrefix) {
  if (order.mode === "BUY") {
    const releasePaise = order.totalPaise;
    const updatedUser = await User.findOneAndUpdate(
      { _id: order.user, reservedFundsPaise: { $gte: releasePaise } },
      { $inc: { fundsPaise: releasePaise, reservedFundsPaise: -releasePaise } },
      { new: true, session }
    );
    if (!updatedUser) {
      throw createHttpError(409, "Reserved funds mismatch while cancelling order.");
    }
    updatedUser.funds = fromPaise(updatedUser.fundsPaise);
    await updatedUser.save({ session });

    await LedgerEntry.create(
      [
        {
          user: order.user,
          order: order._id,
          type: "ORDER_RELEASE",
          symbol: order.name,
          product: order.product,
          amountPaise: 0,
          balanceBeforePaise: updatedUser.fundsPaise - releasePaise,
          balanceAfterPaise: updatedUser.fundsPaise,
          reservedBeforePaise: updatedUser.reservedFundsPaise + releasePaise,
          reservedAfterPaise: updatedUser.reservedFundsPaise,
          qtyBefore: null,
          qtyAfter: null,
          realizedPnlPaise: 0,
          description: `${descriptionPrefix || "Released"} ${formatINR(releasePaise)} from cancelled BUY LIMIT ${order.name}`,
        },
      ],
      { session }
    );
  } else {
    const Model = getPortfolioModel(order.product);
    const filter = {
      ...getPortfolioFilter(order.user, order.name, order.product),
      reservedQty: { $gte: order.qty },
    };
    const portfolio = await Model.findOneAndUpdate(
      filter,
      { $inc: { reservedQty: -order.qty } },
      { new: true, session }
    );
    if (!portfolio) {
      throw createHttpError(409, "Reserved quantity mismatch while cancelling sell order.");
    }
  }
}

async function cancelOrder(userId, orderId) {
  if (!isValidObjectId(String(orderId))) {
    throw createHttpError(400, "Invalid order ID.");
  }

  return runInTransaction(async (session) => {
    const user = await User.findById(userId).select("isActive").session(session);
    if (!user) throw createHttpError(404, "User not found.");
    if (!user.isActive) throw createHttpError(403, "Account is deactivated.");

    const existing = await Order.findOne({ _id: orderId, user: userId }).session(session);
    if (!existing) {
      throw createHttpError(404, "Order not found.");
    }
    if (existing.status !== "OPEN") {
      throw createHttpError(
        409,
        `Only OPEN orders can be cancelled. This order is ${existing.status}.`
      );
    }

    const cancelledOrder = await Order.findOneAndUpdate(
      { _id: orderId, user: userId, status: "OPEN" },
      { $set: { status: "CANCELLED", cancelledAt: new Date() } },
      { new: true, session }
    );
    if (!cancelledOrder) {
      throw createHttpError(409, "Order could not be cancelled because its status changed.");
    }

    await releaseOrderReservation(cancelledOrder, session, "Released");
    return cancelledOrder;
  });
}

async function cancelOpenOrdersForUser(userId, session, reason = "Cancelled because account was deactivated.") {
  const openOrders = await Order.find({ user: userId, status: "OPEN" })
    .sort({ createdAt: 1 })
    .session(session);

  const cancelled = [];
  for (const ord of openOrders) {
    const cancelledOrder = await Order.findOneAndUpdate(
      { _id: ord._id, user: userId, status: "OPEN" },
      {
        $set: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          rejectionReason: reason,
        },
      },
      { new: true, session }
    );
    if (!cancelledOrder) continue;
    await releaseOrderReservation(cancelledOrder, session, "Account deactivation released");
    cancelled.push(cancelledOrder);
  }
  return cancelled;
}

async function matchOpenLimitOrdersForSymbol(
  symbol,
  marketPricePaise,
  { seq = null, timestamp = null, minPricePaise = null, maxPricePaise = null, _beforeUserCreditHook = null } = {}
) {
  const buyCheckPricePaise = minPricePaise ?? marketPricePaise;
  const sellCheckPricePaise = maxPricePaise ?? marketPricePaise;

  const candidates = await Order.find({
    status: "OPEN",
    orderType: "LIMIT",
    name: symbol,
    $or: [
      { mode: "BUY", limitPricePaise: { $gte: buyCheckPricePaise } },
      { mode: "SELL", limitPricePaise: { $lte: sellCheckPricePaise } },
    ],
  })
    .sort({ createdAt: 1, _id: 1 })
    .select("_id");

  const executed = [];
  for (const candidate of candidates) {
    try {
      const filled = await runInTransaction(async (session) => {
        const order = await Order.findOne({ _id: candidate._id, status: "OPEN" }).session(session);
        if (!order) return null;

        // Do not execute orders using price events from before the order existed
        if (typeof seq === "number" && order.createdAtSeq !== null && order.createdAtSeq !== undefined) {
          if (seq <= order.createdAtSeq) return null;
        }
        if (timestamp instanceof Date && order.createdAt && order.createdAt > timestamp) {
          return null;
        }

        // Verify user exists and is active BEFORE mutating portfolio or funds
        const userRecord = await User.findById(order.user).select("isActive").session(session);
        if (!userRecord || !userRecord.isActive) {
          throw createHttpError(403, "Cannot execute pending order for inactive or missing account.");
        }

        if (order.mode === "BUY") {
          if (buyCheckPricePaise > order.limitPricePaise) return null;
          const fillPricePaise =
            marketPricePaise <= order.limitPricePaise ? marketPricePaise : buyCheckPricePaise;

          const reservedPaise = order.totalPaise;
          const actualCostPaise = order.qty * fillPricePaise;
          const refundPaise = reservedPaise - actualCostPaise;

          const updatedUser = await User.findOneAndUpdate(
            { _id: order.user, isActive: true, reservedFundsPaise: { $gte: reservedPaise } },
            { $inc: { reservedFundsPaise: -reservedPaise, fundsPaise: refundPaise } },
            { new: true, session }
          );
          if (!updatedUser) {
            throw createHttpError(409, "Account became inactive or reserved funds mismatch during BUY LIMIT execution.");
          }
          updatedUser.funds = fromPaise(updatedUser.fundsPaise);
          await updatedUser.save({ session });

          const { qtyBefore, qtyAfter } = await applyBuyPortfolio({
            userId: order.user,
            symbol: order.name,
            product: order.product,
            qty: order.qty,
            fillPricePaise,
            session,
          });

          order.status = "EXECUTED";
          order.executedPricePaise = fillPricePaise;
          order.pricePaise = fillPricePaise;
          order.price = fromPaise(fillPricePaise);
          order.totalPaise = actualCostPaise;
          order.executedAt = new Date();
          await order.save({ session });

          await LedgerEntry.create(
            [
              {
                user: order.user,
                order: order._id,
                type: "ORDER_BUY",
                symbol: order.name,
                product: order.product,
                amountPaise: -actualCostPaise,
                balanceBeforePaise: updatedUser.fundsPaise - refundPaise,
                balanceAfterPaise: updatedUser.fundsPaise,
                reservedBeforePaise: updatedUser.reservedFundsPaise + reservedPaise,
                reservedAfterPaise: updatedUser.reservedFundsPaise,
                qtyBefore,
                qtyAfter,
                realizedPnlPaise: 0,
                description: `Executed BUY LIMIT ${order.qty} ${order.name} (${order.product}) @ ${formatINR(fillPricePaise)}`,
              },
            ],
            { session }
          );

          return order;
        }

        // SELL LIMIT execution
        if (sellCheckPricePaise < order.limitPricePaise) return null;
        const fillPricePaise =
          marketPricePaise >= order.limitPricePaise ? marketPricePaise : sellCheckPricePaise;

        const { qtyBefore, qtyAfter, realizedPnlPaise, proceedsPaise } = await applySellPortfolio({
          userId: order.user,
          symbol: order.name,
          product: order.product,
          qty: order.qty,
          fillPricePaise,
          fromReserved: true,
          session,
        });

        if (typeof _beforeUserCreditHook === "function") {
          await _beforeUserCreditHook({ order, session });
        }

        const updatedUser = await User.findOneAndUpdate(
          { _id: order.user, isActive: true },
          { $inc: { fundsPaise: proceedsPaise } },
          { new: true, session }
        );
        if (!updatedUser) {
          throw createHttpError(409, "Account became inactive or missing during SELL LIMIT execution.");
        }
        updatedUser.funds = fromPaise(updatedUser.fundsPaise);
        await updatedUser.save({ session });

        order.status = "EXECUTED";
        order.executedPricePaise = fillPricePaise;
        order.pricePaise = fillPricePaise;
        order.price = fromPaise(fillPricePaise);
        order.totalPaise = proceedsPaise;
        order.realizedPnlPaise = realizedPnlPaise;
        order.executedAt = new Date();
        await order.save({ session });

        await LedgerEntry.create(
          [
            {
              user: order.user,
              order: order._id,
              type: "ORDER_SELL",
              symbol: order.name,
              product: order.product,
              amountPaise: proceedsPaise,
              balanceBeforePaise: updatedUser.fundsPaise - proceedsPaise,
              balanceAfterPaise: updatedUser.fundsPaise,
              reservedBeforePaise: updatedUser.reservedFundsPaise,
              reservedAfterPaise: updatedUser.reservedFundsPaise,
              qtyBefore,
              qtyAfter,
              realizedPnlPaise,
              description: `Executed SELL LIMIT ${order.qty} ${order.name} (${order.product}) @ ${formatINR(fillPricePaise)}`,
            },
          ],
          { session }
        );

        return order;
      });
      if (filled) executed.push(filled);
    } catch (err) {
      if (process.env.NODE_ENV !== "test") {
        console.error(`Limit order match aborted (${candidate._id}):`, err.message);
      }
    }
  }
  return executed;
}

async function matchAllOpenLimitOrders(updates, meta = {}) {
  const entries = Object.entries(updates || {});
  if (entries.length === 0) return [];
  const openOrders = await Order.find({ status: "OPEN", orderType: "LIMIT" })
    .select("name mode limitPricePaise")
    .lean();
  if (openOrders.length === 0) return [];

  const matchedSymbols = new Set();
  for (const ord of openOrders) {
    const q = updates[ord.name];
    if (!q) continue;
    const buyPrice = q.minPricePaise ?? q.pricePaise;
    const sellPrice = q.maxPricePaise ?? q.pricePaise;
    if (
      (ord.mode === "BUY" && buyPrice <= ord.limitPricePaise) ||
      (ord.mode === "SELL" && sellPrice >= ord.limitPricePaise)
    ) {
      matchedSymbols.add(ord.name);
    }
  }

  const allExecuted = [];
  for (const sym of matchedSymbols) {
    const quote = updates[sym];
    if (!quote) continue;
    const execs = await matchOpenLimitOrdersForSymbol(sym, quote.pricePaise, {
      seq: meta.seq,
      timestamp: meta.timestamp,
      minPricePaise: quote.minPricePaise ?? quote.pricePaise,
      maxPricePaise: quote.maxPricePaise ?? quote.pricePaise,
    });
    allExecuted.push(...execs);
  }
  return allExecuted;
}

async function resolveExistingDepositIdempotency(userId, idempotencyKey, fingerprint, session) {
  const existingEntry = await LedgerEntry.findOne({
    user: userId,
    idempotencyKey,
  }).session(session || null);
  if (!existingEntry) return null;

  if (existingEntry.idempotencyFingerprint && existingEntry.idempotencyFingerprint !== fingerprint) {
    throw createHttpError(
      409,
      "Idempotency key was already used with a different deposit amount."
    );
  }

  const user = await User.findById(userId).session(session || null);
  return {
    idempotent: true,
    funds: user ? fromPaise(user.fundsPaise) : 0,
    reservedFunds: user ? fromPaise(user.reservedFundsPaise) : 0,
    entry: existingEntry.toDTO(),
  };
}

async function addVirtualFunds(userId, rawAmount, { idempotencyKey } = {}) {
  const amountRes = parseStrictRupeesToPaise(rawAmount, {
    minPaise: 100, // ₹1.00
    maxPaise: 1_000_000_000, // ₹1,00,00,000.00 per deposit
    field: "Amount",
  });
  if (amountRes.error) {
    throw createHttpError(400, amountRes.error);
  }
  const amountPaise = amountRes.paise;
  const fingerprint = computeDepositFingerprint(amountPaise);

  let validatedKey;
  if (idempotencyKey !== undefined && idempotencyKey !== null && idempotencyKey !== "") {
    if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length < 8 || idempotencyKey.trim().length > 128) {
      throw createHttpError(400, "Idempotency key must be 8–128 characters.");
    }
    validatedKey = idempotencyKey.trim();
  }

  try {
    return await runInTransaction(async (session) => {
      if (validatedKey) {
        const hit = await resolveExistingDepositIdempotency(userId, validatedKey, fingerprint, session);
        if (hit) return hit;
      }

      const updatedUser = await User.findOneAndUpdate(
        { _id: userId, isActive: true },
        { $inc: { fundsPaise: amountPaise } },
        { new: true, session }
      );
      if (!updatedUser) {
        throw createHttpError(403, "Account not found or deactivated.");
      }
      updatedUser.funds = fromPaise(updatedUser.fundsPaise);
      await updatedUser.save({ session });

      const [entry] = await LedgerEntry.create(
        [
          {
            user: userId,
            type: "DEPOSIT",
            amountPaise,
            balanceBeforePaise: updatedUser.fundsPaise - amountPaise,
            balanceAfterPaise: updatedUser.fundsPaise,
            reservedBeforePaise: updatedUser.reservedFundsPaise,
            reservedAfterPaise: updatedUser.reservedFundsPaise,
            realizedPnlPaise: 0,
            ...(validatedKey
              ? { idempotencyKey: validatedKey, idempotencyFingerprint: fingerprint }
              : {}),
            description: `Added ${formatINR(amountPaise)} virtual funds`,
          },
        ],
        { session }
      );

      return {
        idempotent: false,
        funds: updatedUser.funds,
        reservedFunds: fromPaise(updatedUser.reservedFundsPaise),
        entry: entry.toDTO(),
      };
    });
  } catch (err) {
    if (validatedKey && isIdempotencyDuplicateError(err)) {
      const hit = await resolveExistingDepositIdempotency(userId, validatedKey, fingerprint, null);
      if (hit) return hit;
    }
    throw err;
  }
}

async function reconcileUserAccount(userId) {
  const [user, entries] = await Promise.all([
    User.findById(userId),
    LedgerEntry.find({ user: userId }).sort({ createdAt: 1, _id: 1 }),
  ]);
  if (!user) throw createHttpError(404, "User not found.");

  const ledgerSumPaise = entries.reduce((sum, e) => sum + e.amountPaise, 0);
  const actualTotalPaise = user.fundsPaise + user.reservedFundsPaise;
  return {
    matches: ledgerSumPaise === actualTotalPaise,
    ledgerSumPaise,
    actualTotalPaise,
    fundsPaise: user.fundsPaise,
    reservedFundsPaise: user.reservedFundsPaise,
    entriesCount: entries.length,
  };
}

module.exports = {
  validateOrderInput,
  placeOrder,
  cancelOrder,
  cancelOpenOrdersForUser,
  matchOpenLimitOrdersForSymbol,
  matchAllOpenLimitOrders,
  addVirtualFunds,
  reconcileUserAccount,
};
