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

  return {
    instrument,
    exchange,
    mode,
    product,
    orderType,
    qty: qtyRes.qty,
    limitPricePaise,
    idempotencyKey,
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

async function placeOrder(userId, rawBody, { idempotencyKey: headerKey, _beforeCommitHook } = {}) {
  const input = validateOrderInput(rawBody, headerKey);
  const { instrument, exchange, mode, product, orderType, qty, limitPricePaise, idempotencyKey } = input;

  const marketPricePaise = marketEngine.getPricePaise(instrument.symbol);
  if (!Number.isSafeInteger(marketPricePaise) || marketPricePaise <= 0) {
    throw createHttpError(503, "Simulated market price is temporarily unavailable.");
  }

  const isImmediate =
    orderType === "MARKET" ||
    (mode === "BUY" && marketPricePaise <= limitPricePaise) ||
    (mode === "SELL" && marketPricePaise >= limitPricePaise);

  const result = await runInTransaction(async (session) => {
    if (idempotencyKey) {
      const existingOrder = await Order.findOne({ user: userId, idempotencyKey }).session(session);
      if (existingOrder) {
        const currentUser = await User.findById(userId).session(session);
        return {
          idempotent: true,
          order: existingOrder,
          funds: currentUser ? fromPaise(currentUser.fundsPaise) : 0,
        };
      }
    }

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
              executedAt: new Date(),
              ...(idempotencyKey ? { idempotencyKey } : {}),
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
            executedAt: new Date(),
            ...(idempotencyKey ? { idempotencyKey } : {}),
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
            ...(idempotencyKey ? { idempotencyKey } : {}),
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
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
      ],
      { session }
    );

    return { idempotent: false, order, funds: null };
  });

  return result;
}

async function cancelOrder(userId, orderId) {
  if (!isValidObjectId(String(orderId))) {
    throw createHttpError(400, "Invalid order ID.");
  }

  return runInTransaction(async (session) => {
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

    if (cancelledOrder.mode === "BUY") {
      const releasePaise = cancelledOrder.totalPaise;
      const updatedUser = await User.findOneAndUpdate(
        { _id: userId, reservedFundsPaise: { $gte: releasePaise } },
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
            user: userId,
            order: cancelledOrder._id,
            type: "ORDER_RELEASE",
            symbol: cancelledOrder.name,
            product: cancelledOrder.product,
            amountPaise: 0,
            balanceBeforePaise: updatedUser.fundsPaise - releasePaise,
            balanceAfterPaise: updatedUser.fundsPaise,
            reservedBeforePaise: updatedUser.reservedFundsPaise + releasePaise,
            reservedAfterPaise: updatedUser.reservedFundsPaise,
            qtyBefore: null,
            qtyAfter: null,
            realizedPnlPaise: 0,
            description: `Released ${formatINR(releasePaise)} from cancelled BUY LIMIT ${cancelledOrder.name}`,
          },
        ],
        { session }
      );
    } else {
      const Model = getPortfolioModel(cancelledOrder.product);
      const filter = {
        ...getPortfolioFilter(userId, cancelledOrder.name, cancelledOrder.product),
        reservedQty: { $gte: cancelledOrder.qty },
      };
      const portfolio = await Model.findOneAndUpdate(
        filter,
        { $inc: { reservedQty: -cancelledOrder.qty } },
        { new: true, session }
      );
      if (!portfolio) {
        throw createHttpError(409, "Reserved quantity mismatch while cancelling sell order.");
      }
    }

    return cancelledOrder;
  });
}

async function matchOpenLimitOrdersForSymbol(symbol, marketPricePaise) {
  const candidates = await Order.find({
    status: "OPEN",
    orderType: "LIMIT",
    name: symbol,
    $or: [
      { mode: "BUY", limitPricePaise: { $gte: marketPricePaise } },
      { mode: "SELL", limitPricePaise: { $lte: marketPricePaise } },
    ],
  }).select("_id");

  const executed = [];
  for (const candidate of candidates) {
    try {
      const filled = await runInTransaction(async (session) => {
        const order = await Order.findOne({ _id: candidate._id, status: "OPEN" }).session(session);
        if (!order) return null;

        if (order.mode === "BUY" && marketPricePaise > order.limitPricePaise) return null;
        if (order.mode === "SELL" && marketPricePaise < order.limitPricePaise) return null;

        const fillPricePaise = marketPricePaise;
        if (order.mode === "BUY") {
          const reservedPaise = order.totalPaise;
          const actualCostPaise = order.qty * fillPricePaise;
          const refundPaise = reservedPaise - actualCostPaise;

          const updatedUser = await User.findOneAndUpdate(
            { _id: order.user, isActive: true, reservedFundsPaise: { $gte: reservedPaise } },
            { $inc: { reservedFundsPaise: -reservedPaise, fundsPaise: refundPaise } },
            { new: true, session }
          );
          if (!updatedUser) return null;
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
        const { qtyBefore, qtyAfter, realizedPnlPaise, proceedsPaise } = await applySellPortfolio({
          userId: order.user,
          symbol: order.name,
          product: order.product,
          qty: order.qty,
          fillPricePaise,
          fromReserved: true,
          session,
        });

        const updatedUser = await User.findOneAndUpdate(
          { _id: order.user, isActive: true },
          { $inc: { fundsPaise: proceedsPaise } },
          { new: true, session }
        );
        if (!updatedUser) return null;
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
        console.error(`Limit order match error (${candidate._id}):`, err.message);
      }
    }
  }
  return executed;
}

async function matchAllOpenLimitOrders(updates) {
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
    if (
      (ord.mode === "BUY" && q.pricePaise <= ord.limitPricePaise) ||
      (ord.mode === "SELL" && q.pricePaise >= ord.limitPricePaise)
    ) {
      matchedSymbols.add(ord.name);
    }
  }

  const allExecuted = [];
  for (const sym of matchedSymbols) {
    const quote = updates[sym];
    if (!quote) continue;
    const execs = await matchOpenLimitOrdersForSymbol(sym, quote.pricePaise);
    allExecuted.push(...execs);
  }
  return allExecuted;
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

  let validatedKey;
  if (idempotencyKey !== undefined && idempotencyKey !== null && idempotencyKey !== "") {
    if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length < 8) {
      throw createHttpError(400, "Idempotency key must be at least 8 characters.");
    }
    validatedKey = idempotencyKey.trim();
  }

  return runInTransaction(async (session) => {
    if (validatedKey) {
      const existingEntry = await LedgerEntry.findOne({
        user: userId,
        idempotencyKey: validatedKey,
      }).session(session);
      if (existingEntry) {
        const user = await User.findById(userId).session(session);
        return {
          idempotent: true,
          funds: user ? fromPaise(user.fundsPaise) : 0,
          reservedFunds: user ? fromPaise(user.reservedFundsPaise) : 0,
          entry: existingEntry.toDTO(),
        };
      }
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
          ...(validatedKey ? { idempotencyKey: validatedKey } : {}),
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
  matchOpenLimitOrdersForSymbol,
  matchAllOpenLimitOrders,
  addVirtualFunds,
  reconcileUserAccount,
};
