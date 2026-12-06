require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Order = require("../models/Order");
const Watchlist = require("../models/Watchlist");
const { syncInstruments } = require("../models/Instrument");
const { LEGACY_SYMBOL_ALIASES } = require("../data/instruments");
const { toPaise, fromPaise } = require("../utils/money");

async function runMigration() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required to run migration.");
  }

  await mongoose.connect(process.env.MONGO_URI);
  console.log("Connected to MongoDB for migration...");

  await syncInstruments();
  console.log("Synced canonical instruments.");

  // 1. Backfill User fundsPaise & reservedFundsPaise
  const users = await User.find({});
  let usersUpdated = 0;
  for (const user of users) {
    let changed = false;
    if (typeof user.fundsPaise !== "number") {
      user.fundsPaise = toPaise(Math.max(0, Number(user.funds || 0)));
      changed = true;
    }
    if (typeof user.reservedFundsPaise !== "number") {
      user.reservedFundsPaise = 0;
      changed = true;
    }
    if (typeof user.tokenVersion !== "number") {
      user.tokenVersion = 0;
      changed = true;
    }
    user.funds = fromPaise(user.fundsPaise);
    if (changed) {
      await user.save();
      usersUpdated += 1;
    }
  }

  // 2. Normalize legacy symbols (e.g. M_M -> M&M, BAJAJ_AUTO -> BAJAJ-AUTO)
  for (const [legacy, canonical] of Object.entries(LEGACY_SYMBOL_ALIASES)) {
    await Order.updateMany({ name: legacy }, { $set: { name: canonical } });
    await Watchlist.updateMany({ name: legacy }, { $set: { name: canonical } });
    await Holding.updateMany({ name: legacy }, { $set: { name: canonical } });
    await Position.updateMany({ name: legacy }, { $set: { name: canonical } });
  }

  // 3. Normalize legacy NRML product to CNC on orders, and backfill paise fields
  const orders = await Order.find({});
  let ordersUpdated = 0;
  for (const ord of orders) {
    let changed = false;
    if (ord.product === "NRML") {
      ord.product = "CNC";
      changed = true;
    }
    if (ord.orderType === "SL" || ord.orderType === "SL-M") {
      ord.orderType = "LIMIT";
      changed = true;
    }
    if (typeof ord.pricePaise !== "number") {
      ord.pricePaise = toPaise(Math.max(0.01, Number(ord.price || 0.01)));
      changed = true;
    }
    if (typeof ord.totalPaise !== "number") {
      ord.totalPaise = ord.qty * ord.pricePaise;
      changed = true;
    }
    if (changed) {
      await ord.save();
      ordersUpdated += 1;
    }
  }

  // 4. Backfill Holding & Position paise fields
  for (const Model of [Holding, Position]) {
    const docs = await Model.find({});
    for (const doc of docs) {
      let changed = false;
      if (typeof doc.avgPaise !== "number") {
        doc.avgPaise = toPaise(Math.max(0, Number(doc.avg || 0)));
        changed = true;
      }
      if (typeof doc.pricePaise !== "number") {
        doc.pricePaise = toPaise(Math.max(0, Number(doc.price || 0)));
        changed = true;
      }
      if (typeof doc.costBasisPaise !== "number") {
        doc.costBasisPaise = doc.qty * doc.avgPaise;
        changed = true;
      }
      if (typeof doc.reservedQty !== "number") {
        doc.reservedQty = 0;
        changed = true;
      }
      if (changed) await doc.save();
    }
  }

  console.log(`Migration complete. Users updated: ${usersUpdated}, Orders updated: ${ordersUpdated}`);
  await mongoose.connection.close();
}

if (require.main === module) {
  runMigration().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
}

module.exports = { runMigration };
