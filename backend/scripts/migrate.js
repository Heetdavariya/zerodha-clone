/**
 * Idempotent database migration from legacy rupee/alias/NRML/SL schemas to canonical integer-paise schemas.
 * Uses raw MongoDB BSON reads so Mongoose schema defaults never mask absent fields.
 *
 * Recommended before running against an existing database:
 *   1. Back up the database with `mongodump`.
 *   2. Preview changes with `node scripts/migrate.js --dry-run`.
 *   3. Run `node scripts/migrate.js` and verify with `reconcileUserAccount()`.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Order = require("../models/Order");
const Watchlist = require("../models/Watchlist");
const LedgerEntry = require("../models/LedgerEntry");
const SystemLock = require("../models/SystemLock");
const { syncInstruments } = require("../models/Instrument");
const { LEGACY_SYMBOL_ALIASES } = require("../data/instruments");
const { toPaise, fromPaise, formatINR } = require("../utils/money");

function hasOwnNumber(doc, field) {
  return (
    Object.prototype.hasOwnProperty.call(doc, field) &&
    typeof doc[field] === "number" &&
    Number.isFinite(doc[field])
  );
}

function resolveRawCostBasisPaise(rawDoc) {
  if (hasOwnNumber(rawDoc, "costBasisPaise")) return Math.max(0, Math.round(rawDoc.costBasisPaise));
  const avgPaise = hasOwnNumber(rawDoc, "avgPaise")
    ? Math.max(0, Math.round(rawDoc.avgPaise))
    : toPaise(Math.max(0, Number(rawDoc.avg || 0)));
  return Math.max(0, Number(rawDoc.qty || 0)) * avgPaise;
}

async function migratePortfolioAliases(Model, hasProduct, { dryRun, summary }) {
  for (const [legacy, canonical] of Object.entries(LEGACY_SYMBOL_ALIASES)) {
    const legacyDocs = await Model.collection.find({ name: legacy }).toArray();
    for (const leg of legacyDocs) {
      const filter = { user: leg.user, name: canonical, ...(hasProduct ? { product: leg.product || "MIS" } : {}) };
      const existingCanon = await Model.collection.findOne(filter);
      if (existingCanon) {
        const legQty = Number(leg.qty || 0);
        const legRes = Number(leg.reservedQty || 0);
        const legCost = resolveRawCostBasisPaise(leg);

        const canonQty = Number(existingCanon.qty || 0);
        const canonRes = Number(existingCanon.reservedQty || 0);
        const canonCost = resolveRawCostBasisPaise(existingCanon);

        const newQty = canonQty + legQty;
        const newRes = canonRes + legRes;
        const newCost = canonCost + legCost;
        const newAvgPaise = newQty > 0 ? Math.round(newCost / newQty) : 0;
        const newPricePaise = hasOwnNumber(existingCanon, "pricePaise")
          ? existingCanon.pricePaise
          : toPaise(Math.max(0, Number(existingCanon.price || leg.price || 0)));

        summary.mergedSymbols += 1;
        if (!dryRun) {
          await Model.collection.updateOne(
            { _id: existingCanon._id },
            {
              $set: {
                qty: newQty,
                reservedQty: newRes,
                costBasisPaise: newCost,
                avgPaise: newAvgPaise,
                avg: fromPaise(newAvgPaise),
                pricePaise: newPricePaise,
                price: fromPaise(newPricePaise),
              },
            }
          );
          await Model.collection.deleteOne({ _id: leg._id });
        }
      } else {
        summary.renamedSymbols += 1;
        if (!dryRun) {
          await Model.collection.updateOne({ _id: leg._id }, { $set: { name: canonical } });
        }
      }
    }
  }
}

async function runMigration({ dryRun = false, closeConnection = false } = {}) {
  if (mongoose.connection.readyState === 0) {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is required to run migration.");
    }
    await mongoose.connect(process.env.MONGO_URI);
  }

  const summary = {
    dryRun,
    usersUpdated: 0,
    openingLedgerEntriesCreated: 0,
    holdingsUpdated: 0,
    positionsUpdated: 0,
    ordersUpdated: 0,
    cancelledUnsupportedOrders: 0,
    renamedSymbols: 0,
    mergedSymbols: 0,
    watchlistDuplicatesRemoved: 0,
  };

  if (!dryRun) {
    await syncInstruments();
  }

  // 1. Symbol alias normalization & duplicate merging
  for (const [legacy, canonical] of Object.entries(LEGACY_SYMBOL_ALIASES)) {
    const legacyWatch = await Watchlist.collection.find({ name: legacy }).toArray();
    for (const w of legacyWatch) {
      const canonWatch = await Watchlist.collection.findOne({ user: w.user, name: canonical });
      if (canonWatch) {
        summary.watchlistDuplicatesRemoved += 1;
        if (!dryRun) await Watchlist.collection.deleteOne({ _id: w._id });
      } else {
        summary.renamedSymbols += 1;
        if (!dryRun) await Watchlist.collection.updateOne({ _id: w._id }, { $set: { name: canonical } });
      }
    }

    const legacyOrdCount = await Order.collection.countDocuments({ name: legacy });
    summary.renamedSymbols += legacyOrdCount;
    if (!dryRun && legacyOrdCount > 0) {
      await Order.collection.updateMany({ name: legacy }, { $set: { name: canonical } });
    }
  }

  await migratePortfolioAliases(Holding, false, { dryRun, summary });
  await migratePortfolioAliases(Position, true, { dryRun, summary });

  // 2. Backfill User raw documents & opening-balance ledger entries
  const rawUsers = await User.collection.find({}).toArray();
  let hasAnyAdmin = false;
  for (const rawUser of rawUsers) {
    if (rawUser.role === "admin") hasAnyAdmin = true;

    const updates = {};
    let fundsPaise = hasOwnNumber(rawUser, "fundsPaise")
      ? Math.max(0, Math.round(rawUser.fundsPaise))
      : toPaise(Math.max(0, Number(rawUser.funds || 0)));

    if (!hasOwnNumber(rawUser, "fundsPaise")) {
      updates.fundsPaise = fundsPaise;
    }

    const reservedFundsPaise = hasOwnNumber(rawUser, "reservedFundsPaise")
      ? Math.max(0, Math.round(rawUser.reservedFundsPaise))
      : 0;
    if (!hasOwnNumber(rawUser, "reservedFundsPaise")) {
      updates.reservedFundsPaise = reservedFundsPaise;
    }

    if (!hasOwnNumber(rawUser, "tokenVersion")) {
      updates.tokenVersion = 0;
    }

    const expectedRupees = fromPaise(fundsPaise);
    if (!hasOwnNumber(rawUser, "funds") || rawUser.funds !== expectedRupees) {
      updates.funds = expectedRupees;
    }

    if (Object.keys(updates).length > 0) {
      summary.usersUpdated += 1;
      if (!dryRun) {
        await User.collection.updateOne({ _id: rawUser._id }, { $set: updates });
      }
    }

    // Backfill opening ledger entry for legacy users with balance and zero ledger history
    const totalPaise = fundsPaise + reservedFundsPaise;
    if (totalPaise > 0) {
      const existingLedgerCount = await LedgerEntry.collection.countDocuments({ user: rawUser._id });
      const openingKey = `migration_opening_balance_${String(rawUser._id)}`;
      if (existingLedgerCount === 0) {
        summary.openingLedgerEntriesCreated += 1;
        if (!dryRun) {
          await LedgerEntry.create({
            user: rawUser._id,
            type: "DEPOSIT",
            amountPaise: totalPaise,
            balanceBeforePaise: 0,
            balanceAfterPaise: fundsPaise,
            reservedBeforePaise: 0,
            reservedAfterPaise: reservedFundsPaise,
            realizedPnlPaise: 0,
            idempotencyKey: openingKey,
            description: `Migrated opening virtual balance (${formatINR(totalPaise)})`,
          });
        }
      }
    }
  }

  if (hasAnyAdmin && !dryRun) {
    await SystemLock.updateOne(
      { _id: "initial_admin_bootstrap" },
      { $setOnInsert: { completedAt: new Date() } },
      { upsert: true }
    );
  }

  // 3. Backfill Holding & Position raw documents
  for (const [Model, counterKey] of [
    [Holding, "holdingsUpdated"],
    [Position, "positionsUpdated"],
  ]) {
    const rawDocs = await Model.collection.find({}).toArray();
    for (const raw of rawDocs) {
      const updates = {};
      const qty = Math.max(0, Math.round(Number(raw.qty || 0)));
      const avgPaise = hasOwnNumber(raw, "avgPaise")
        ? Math.max(0, Math.round(raw.avgPaise))
        : toPaise(Math.max(0, Number(raw.avg || 0)));
      const pricePaise = hasOwnNumber(raw, "pricePaise")
        ? Math.max(0, Math.round(raw.pricePaise))
        : toPaise(Math.max(0, Number(raw.price || 0)));
      const costBasisPaise = hasOwnNumber(raw, "costBasisPaise")
        ? Math.max(0, Math.round(raw.costBasisPaise))
        : qty * avgPaise;
      const reservedQty = hasOwnNumber(raw, "reservedQty")
        ? Math.min(qty, Math.max(0, Math.round(raw.reservedQty)))
        : 0;

      if (!hasOwnNumber(raw, "avgPaise")) updates.avgPaise = avgPaise;
      if (!hasOwnNumber(raw, "pricePaise")) updates.pricePaise = pricePaise;
      if (!hasOwnNumber(raw, "costBasisPaise")) updates.costBasisPaise = costBasisPaise;
      if (!hasOwnNumber(raw, "reservedQty")) updates.reservedQty = reservedQty;
      if (raw.avg !== fromPaise(avgPaise)) updates.avg = fromPaise(avgPaise);
      if (raw.price !== fromPaise(pricePaise)) updates.price = fromPaise(pricePaise);

      if (Object.keys(updates).length > 0) {
        summary[counterKey] += 1;
        if (!dryRun) {
          await Model.collection.updateOne({ _id: raw._id }, { $set: updates });
        }
      }
    }
  }

  // 4. Backfill & safely convert legacy Orders (NRML, SL, SL-M, paise, limitPricePaise)
  const rawOrders = await Order.collection.find({}).toArray();
  for (const rawOrd of rawOrders) {
    const updates = {};
    const qty = Math.max(1, Math.round(Number(rawOrd.qty || 1)));
    const pricePaise = hasOwnNumber(rawOrd, "pricePaise")
      ? Math.max(1, Math.round(rawOrd.pricePaise))
      : toPaise(Math.max(0.01, Number(rawOrd.price || 0.01)));
    const totalPaise = hasOwnNumber(rawOrd, "totalPaise")
      ? Math.max(1, Math.round(rawOrd.totalPaise))
      : qty * pricePaise;

    if (!hasOwnNumber(rawOrd, "pricePaise")) updates.pricePaise = pricePaise;
    if (!hasOwnNumber(rawOrd, "totalPaise")) updates.totalPaise = totalPaise;
    if (!hasOwnNumber(rawOrd, "realizedPnlPaise")) updates.realizedPnlPaise = 0;

    if (rawOrd.product === "NRML") {
      updates.product = "CNC";
    }
    const effectiveProduct = updates.product || rawOrd.product || "CNC";

    if (rawOrd.orderType === "SL" || rawOrd.orderType === "SL-M") {
      updates.orderType = "LIMIT";
      updates.limitPricePaise = pricePaise;

      if (rawOrd.status === "OPEN") {
        // Pending SL/SL-M has no valid stop-trigger semantics -> cancel safely & release any reservation
        updates.status = "CANCELLED";
        updates.cancelledAt = new Date();
        updates.rejectionReason = "Cancelled by migration: SL/SL-M order types are unsupported.";
        summary.cancelledUnsupportedOrders += 1;

        if (!dryRun) {
          if (rawOrd.mode === "BUY") {
            const rawUser = await User.collection.findOne({ _id: rawOrd.user });
            if (rawUser && hasOwnNumber(rawUser, "reservedFundsPaise") && rawUser.reservedFundsPaise > 0) {
              const releasePaise = Math.min(totalPaise, Math.round(rawUser.reservedFundsPaise));
              const newFundsPaise = Math.round(rawUser.fundsPaise || 0) + releasePaise;
              const newReservedPaise = Math.round(rawUser.reservedFundsPaise) - releasePaise;
              await User.collection.updateOne(
                { _id: rawUser._id },
                {
                  $set: {
                    fundsPaise: newFundsPaise,
                    reservedFundsPaise: newReservedPaise,
                    funds: fromPaise(newFundsPaise),
                  },
                }
              );
              await LedgerEntry.create({
                user: rawUser._id,
                order: rawOrd._id,
                type: "ORDER_RELEASE",
                symbol: rawOrd.name,
                product: effectiveProduct,
                amountPaise: 0,
                balanceBeforePaise: Math.round(rawUser.fundsPaise || 0),
                balanceAfterPaise: newFundsPaise,
                reservedBeforePaise: Math.round(rawUser.reservedFundsPaise),
                reservedAfterPaise: newReservedPaise,
                description: `Migration released ${formatINR(releasePaise)} from unsupported OPEN ${rawOrd.orderType} order`,
              });
            }
          } else if (rawOrd.mode === "SELL") {
            const TargetModel = effectiveProduct === "MIS" ? Position : Holding;
            const filter =
              effectiveProduct === "MIS"
                ? { user: rawOrd.user, name: rawOrd.name, product: "MIS" }
                : { user: rawOrd.user, name: rawOrd.name };
            const port = await TargetModel.collection.findOne(filter);
            if (port && hasOwnNumber(port, "reservedQty") && port.reservedQty > 0) {
              const decQty = Math.min(qty, Math.round(port.reservedQty));
              await TargetModel.collection.updateOne(
                { _id: port._id },
                { $inc: { reservedQty: -decQty } }
              );
            }
          }
        }
      } else if (rawOrd.status === "EXECUTED") {
        if (!hasOwnNumber(rawOrd, "executedPricePaise")) {
          updates.executedPricePaise = pricePaise;
        }
        if (!rawOrd.executedAt) {
          updates.executedAt = rawOrd.createdAt || new Date();
        }
      }
    } else if (rawOrd.orderType === "LIMIT" && !hasOwnNumber(rawOrd, "limitPricePaise")) {
      if (hasOwnNumber(rawOrd, "price") && rawOrd.price > 0) {
        updates.limitPricePaise = pricePaise;
        if (rawOrd.status === "EXECUTED" && !hasOwnNumber(rawOrd, "executedPricePaise")) {
          updates.executedPricePaise = pricePaise;
        }
      } else if (rawOrd.status === "OPEN") {
        updates.status = "CANCELLED";
        updates.cancelledAt = new Date();
        updates.rejectionReason = "Cancelled by migration: missing valid limit price.";
        summary.cancelledUnsupportedOrders += 1;
      }
    }

    if (Object.keys(updates).length > 0) {
      summary.ordersUpdated += 1;
      if (!dryRun) {
        await Order.collection.updateOne({ _id: rawOrd._id }, { $set: updates });
      }
    }
  }

  if (closeConnection) {
    await mongoose.connection.close();
  }
  return summary;
}

if (require.main === module) {
  const dryRun = process.argv.includes("--dry-run");
  runMigration({ dryRun, closeConnection: true })
    .then((summary) => {
      console.log("Migration summary:", JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}

module.exports = { runMigration };
