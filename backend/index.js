require("dotenv").config();
const http = require("http");
const mongoose = require("mongoose");
const { validateEnv } = require("./config/env");
const { createApp } = require("./app");
const { setupSocket } = require("./socket");
const { syncInstruments } = require("./models/Instrument");
const { marketEngine } = require("./services/marketEngine");
const { SerializedOrderMatcher } = require("./services/orderMatcher");

const config = validateEnv();
const app = createApp({ allowedOrigins: config.allowedOrigins });
const server = http.createServer(app);
const { disconnectUserSockets, emitOrderExecuted, closeSocket } = setupSocket(server, {
  allowedOrigins: config.allowedOrigins,
});

app.set("disconnectUserSockets", disconnectUserSockets);

const orderMatcher = new SerializedOrderMatcher({
  onExecuted: (order) => emitOrderExecuted(order),
});

const stopOrderMatcher = marketEngine.onTick((updates, seq) => {
  orderMatcher.enqueueTick(updates, { seq, timestamp: new Date() });
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);
  stopOrderMatcher();
  marketEngine.stop();
  await orderMatcher.flush().catch(() => {});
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
