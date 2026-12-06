const { Server } = require("socket.io");
const { authenticateJwt } = require("./middleware/auth");
const { marketEngine } = require("./services/marketEngine");

function setupSocket(server, { allowedOrigins = [] } = {}) {
  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Require a valid, active, non-revoked JWT for live socket connections
  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        (typeof socket.handshake.headers?.authorization === "string" &&
        socket.handshake.headers.authorization.startsWith("Bearer ")
          ? socket.handshake.headers.authorization.slice(7).trim()
          : "");

      const result = await authenticateJwt(token);
      if (!result.user) {
        return next(new Error(result.message || "Authentication required."));
      }
      socket.data.userId = String(result.user._id);
      socket.join(`user:${socket.data.userId}`);
      return next();
    } catch (err) {
      return next(new Error("Authentication failed."));
    }
  });

  io.on("connection", (socket) => {
    const snapshot = marketEngine.getSnapshot();
    socket.emit("price_snapshot", snapshot);
  });

  const unsubscribeTicks = marketEngine.onTick((updates, seq) => {
    io.emit("price_update", {
      seq,
      isSimulated: true,
      updatedAt: new Date().toISOString(),
      prices: updates,
    });
  });

  function disconnectUserSockets(userId) {
    io.in(`user:${String(userId)}`).disconnectSockets(true);
  }

  function emitOrderExecuted(order) {
    if (!order?.user) return;
    io.to(`user:${String(order.user)}`).emit("order_executed", order);
  }

  function closeSocket() {
    unsubscribeTicks();
    io.close();
  }

  return { io, disconnectUserSockets, emitOrderExecuted, closeSocket };
}

module.exports = { setupSocket };
