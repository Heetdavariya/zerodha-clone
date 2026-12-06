const mongoose = require("mongoose");
const User = require("../models/User");
const Order = require("../models/Order");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Watchlist = require("../models/Watchlist");
const LedgerEntry = require("../models/LedgerEntry");
const SystemLock = require("../models/SystemLock");
const { syncInstruments } = require("../models/Instrument");
const { marketEngine } = require("../services/marketEngine");
const { createApp } = require("../app");

const DEFAULT_TEST_MONGO =
  "mongodb://127.0.0.1:27018/paperkite_test?replicaSet=rs0&directConnection=true";

function configureTestEnv() {
  process.env.NODE_ENV = "test";
  process.env.MONGO_URI = process.env.TEST_MONGO_URI || DEFAULT_TEST_MONGO;
  process.env.JWT_SECRET = "test_jwt_secret_key_at_least_32_characters_long_1234";
  process.env.ADMIN_SETUP_KEY = "test_admin_setup_key_at_least_24_chars";
  process.env.FRONTEND_URL = "http://localhost:5173";
  process.env.DISABLE_RATE_LIMIT = "true";
}

async function connectTestDb() {
  configureTestEnv();
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.MONGO_URI);
  }
  await syncInstruments();
}

async function resetTestState() {
  await Promise.all([
    User.deleteMany({}),
    Order.deleteMany({}),
    Holding.deleteMany({}),
    Position.deleteMany({}),
    Watchlist.deleteMany({}),
    LedgerEntry.deleteMany({}),
    SystemLock.deleteMany({}),
  ]);
  marketEngine.stop();
  marketEngine.reset(20260412);
}

async function disconnectTestDb() {
  marketEngine.stop();
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}

function buildTestApp() {
  return createApp({ allowedOrigins: ["http://localhost:5173"] });
}

module.exports = {
  configureTestEnv,
  connectTestDb,
  resetTestState,
  disconnectTestDb,
  buildTestApp,
};
