import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { getSocketUrl } from "../utils/config";

let socket = null;
let socketToken = null;
const priceListeners = new Set();
const statusListeners = new Set();
const orderListeners = new Set();

let sharedPrices = {};
let lastSeq = 0;
let connectionStatus = "disconnected";
let lastUpdatedAt = null;

function notifyPriceListeners() {
  const snapshot = { ...sharedPrices };
  priceListeners.forEach((fn) => fn(snapshot, lastUpdatedAt));
}

function setStatus(nextStatus) {
  connectionStatus = nextStatus;
  statusListeners.forEach((fn) => fn(nextStatus));
}

function hasActiveListeners() {
  return priceListeners.size > 0 || statusListeners.size > 0 || orderListeners.size > 0;
}

export function disconnectLiveSocket() {
  if (socket) {
    socket.removeAllListeners();
    if (socket.io && typeof socket.io.off === "function") {
      socket.io.off("reconnect_attempt");
    }
    socket.disconnect();
    socket = null;
  }
  socketToken = null;
  sharedPrices = {};
  lastSeq = 0;
  lastUpdatedAt = null;
  setStatus("disconnected");
}

function createSocketWithToken(token) {
  socketToken = token;
  setStatus("connecting");
  const nextSocket = io(getSocketUrl(), {
    transports: ["websocket", "polling"],
    auth: { token },
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });

  if (nextSocket.io && typeof nextSocket.io.on === "function") {
    nextSocket.io.on("reconnect_attempt", () => {
      const latestToken = typeof window !== "undefined" ? localStorage.getItem("token") : null;
      if (latestToken) {
        socketToken = latestToken;
        nextSocket.auth = { token: latestToken };
      }
    });
  }

  nextSocket.on("connect", () => {
    setStatus("connected");
  });

  nextSocket.on("disconnect", () => {
    setStatus("disconnected");
  });

  nextSocket.on("connect_error", () => {
    setStatus("error");
  });

  nextSocket.on("price_snapshot", (payload) => {
    const pricesMap = payload?.prices || payload || {};
    const seq = Number(payload?.seq || 0);
    lastSeq = seq;
    sharedPrices = { ...pricesMap };
    lastUpdatedAt = payload?.updatedAt || new Date().toISOString();
    notifyPriceListeners();
  });

  nextSocket.on("price_update", (payload) => {
    const seq = Number(payload?.seq || 0);
    if (seq > 0 && seq <= lastSeq) return;
    if (seq > 0) lastSeq = seq;
    const pricesMap = payload?.prices || payload || {};
    sharedPrices = { ...sharedPrices, ...pricesMap };
    lastUpdatedAt = payload?.updatedAt || new Date().toISOString();
    notifyPriceListeners();
  });

  nextSocket.on("order_executed", (order) => {
    orderListeners.forEach((fn) => fn(order));
  });

  socket = nextSocket;
  return nextSocket;
}

function ensureSocket() {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
  if (!token) {
    disconnectLiveSocket();
    return null;
  }

  if (socket && socketToken === token) {
    if (!socket.connected && connectionStatus !== "connecting") {
      socket.auth = { token };
      socket.connect();
    }
    return socket;
  }

  if (socket && socketToken !== token) {
    disconnectLiveSocket();
  }

  return createSocketWithToken(token);
}

export function syncLiveSocketToken(nextToken) {
  if (!nextToken) {
    disconnectLiveSocket();
    return null;
  }
  const tokenChanged = socketToken !== nextToken;
  if (tokenChanged && socket) {
    disconnectLiveSocket();
  }
  if (hasActiveListeners()) {
    return ensureSocket();
  }
  return null;
}

export default function useLivePrices({ onOrderExecuted } = {}) {
  const [prices, setPrices] = useState(() => ({ ...sharedPrices }));
  const [status, setLocalStatus] = useState(connectionStatus);
  const [updatedAt, setUpdatedAt] = useState(lastUpdatedAt);

  useEffect(() => {
    const onPrices = (nextPrices, ts) => {
      setPrices(nextPrices);
      setUpdatedAt(ts);
    };
    const onStatus = (nextStatus) => {
      setLocalStatus(nextStatus);
    };

    priceListeners.add(onPrices);
    statusListeners.add(onStatus);
    if (onOrderExecuted) orderListeners.add(onOrderExecuted);

    ensureSocket();

    setLocalStatus(connectionStatus);
    if (Object.keys(sharedPrices).length > 0) {
      setPrices({ ...sharedPrices });
      setUpdatedAt(lastUpdatedAt);
    }

    return () => {
      priceListeners.delete(onPrices);
      statusListeners.delete(onStatus);
      if (onOrderExecuted) orderListeners.delete(onOrderExecuted);
    };
  }, [onOrderExecuted]);

  return {
    prices,
    connectionStatus: status,
    lastUpdatedAt: updatedAt,
    isLive: status === "connected",
  };
}
