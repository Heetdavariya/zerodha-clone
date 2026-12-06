require("dotenv").config();
const http = require("http");
const mongoose = require("mongoose");
const { validateEnv } = require("./config/env");
const { createApp } = require("./app");
const { setupSocket } = require("./socket");
const { syncInstruments } = require("./models/Instrument");
const { marketEngine } = require("./services/marketEngine");
const { matchAllOpenLimitOrders } = require("./services/orderService");

const config = validateEnv();
const app = createApp({ allowedOrigins: config.allowedOrigins });
const server = http.createServer(app);
const { disconnectUserSockets, emitOrderExecuted, closeSocket } = setupSocket(server, {
  allowedOrigins: config.allowedOrigins,
});

app.set("disconnectUserSockets", disconnectUserSockets);

let isMatchingOrders = false;
const stopOrderMatcher = marketEngine.onTick(async (updates) => {
  if (isMatchingOrders) return;
  isMatchingOrders = true;
  try {
    const executed = await matchAllOpenLimitOrders(updates);
    for (const order of executed) {
      emitOrderExecuted(order);
    }
  } catch (err) {
    console.error("Limit order matcher tick error:", err.message);
  } finally {
    isMatchingOrders = false;
  }
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);
  stopOrderMatcher();
  marketEngine.stop();
  closeSocket();
  server.close(async () => {
    await mongoose.connection.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

mongoose
  .connect(config.mongoUri)
  .then(async () => {
    console.log("MongoDB connected");
    await syncInstruments();
    marketEngine.start(1000);
    server.listen(config.port, () => {
      console.log(`Server running on port ${config.port} (simulated market feed active)`);
    });
  })
  .catch((err) => {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  });
