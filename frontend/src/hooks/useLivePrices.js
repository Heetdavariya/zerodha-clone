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

export function disconnectLiveSocket() {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  socketToken = null;
  sharedPrices = {};
  lastSeq = 0;
  lastUpdatedAt = null;
  setStatus("disconnected");
}

function ensureSocket() {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
  if (!token) {
    disconnectLiveSocket();
    return null;
  }

  if (socket && socketToken === token) {
    return socket;
  }

  if (socket && socketToken !== token) {
    disconnectLiveSocket();
  }

  socketToken = token;
  setStatus("connecting");
  socket = io(getSocketUrl(), {
    transports: ["websocket", "polling"],
    auth: { token },
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });

  socket.on("connect", () => {
    setStatus("connected");
  });

  socket.on("disconnect", () => {
    setStatus("disconnected");
  });

  socket.on("connect_error", () => {
    setStatus("error");
  });

  socket.on("price_snapshot", (payload) => {
    const pricesMap = payload?.prices || payload || {};
    const seq = Number(payload?.seq || 0);
    lastSeq = seq;
    sharedPrices = { ...pricesMap };
    lastUpdatedAt = payload?.updatedAt || new Date().toISOString();
    notifyPriceListeners();
  });

  socket.on("price_update", (payload) => {
    const seq = Number(payload?.seq || 0);
    // Ignore stale or out-of-order updates
    if (seq > 0 && seq <= lastSeq) return;
    if (seq > 0) lastSeq = seq;
    const pricesMap = payload?.prices || payload || {};
    sharedPrices = { ...sharedPrices, ...pricesMap };
    lastUpdatedAt = payload?.updatedAt || new Date().toISOString();
    notifyPriceListeners();
  });

  socket.on("order_executed", (order) => {
    orderListeners.forEach((fn) => fn(order));
  });

  return socket;
}

export default function useLivePrices({ onOrderExecuted } = {}) {
  const [prices, setPrices] = useState(() => ({ ...sharedPrices }));
  const [status, setLocalStatus] = useState(connectionStatus);
  const [updatedAt, setUpdatedAt] = useState(lastUpdatedAt);

  useEffect(() => {
    ensureSocket();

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
