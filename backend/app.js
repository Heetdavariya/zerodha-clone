const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const mongoose = require("mongoose");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");

function createApp({ allowedOrigins = [] } = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser / same-origin requests with no Origin header
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/+$/, "");
        if (allowedOrigins.includes(normalized)) {
          return callback(null, true);
        }
        const err = new Error("CORS origin not allowed.");
        err.statusCode = 403;
        return callback(err);
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Idempotency-Key"],
    })
  );

  app.use(express.json({ limit: "100kb" }));

  // Health & readiness probes
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "paperkite-api",
      simulation: true,
      time: new Date().toISOString(),
    });
  });

  app.get("/api/ready", (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    if (!dbReady) {
      return res.status(503).json({
        status: "not_ready",
        dbState: mongoose.connection.readyState,
      });
    }
    return res.json({ status: "ready", db: "connected" });
  });

  // Routes
  app.use("/api/auth", require("./routes/auth"));
  app.use("/api/market", require("./routes/market"));
  app.use("/api/dashboard", require("./routes/dashboard"));
  app.use("/api/admin", require("./routes/admin"));
  app.use("/api/ai", require("./routes/ai"));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
