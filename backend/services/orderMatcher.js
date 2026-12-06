const { matchAllOpenLimitOrders } = require("./orderService");

class SerializedOrderMatcher {
  constructor({ matchFn = matchAllOpenLimitOrders, onExecuted = null, maxQueueSize = 200 } = {}) {
    this.matchFn = matchFn;
    this.onExecuted = onExecuted;
    this.maxQueueSize = maxQueueSize;
    this.queue = [];
    this.activePromise = null;
    this.lastProcessedSeq = 0;
  }

  _normalizeTick(updates, meta = {}) {
    const normalized = {};
    for (const [symbol, q] of Object.entries(updates || {})) {
      if (!q || typeof q.pricePaise !== "number") continue;
      normalized[symbol] = {
        pricePaise: q.pricePaise,
        minPricePaise: q.minPricePaise ?? q.pricePaise,
        maxPricePaise: q.maxPricePaise ?? q.pricePaise,
      };
    }
    return {
      seq: typeof meta.seq === "number" ? meta.seq : null,
      timestamp: meta.timestamp ? new Date(meta.timestamp) : new Date(),
      updates: normalized,
    };
  }

  _mergeEvents(older, newer) {
    const mergedUpdates = { ...older.updates };
    for (const [symbol, nq] of Object.entries(newer.updates)) {
      const oq = mergedUpdates[symbol];
      if (!oq) {
        mergedUpdates[symbol] = { ...nq };
      } else {
        mergedUpdates[symbol] = {
          pricePaise: nq.pricePaise,
          minPricePaise: Math.min(oq.minPricePaise, nq.minPricePaise),
          maxPricePaise: Math.max(oq.maxPricePaise, nq.maxPricePaise),
        };
      }
    }
    return {
      seq: newer.seq ?? older.seq,
      timestamp: newer.timestamp > older.timestamp ? newer.timestamp : older.timestamp,
      updates: mergedUpdates,
    };
  }

  enqueueTick(updates, meta = {}) {
    const event = this._normalizeTick(updates, meta);
    if (Object.keys(event.updates).length === 0) return this.activePromise || Promise.resolve();

    this.queue.push(event);
    // Bound queue memory without dropping threshold crossings by merging oldest events
    while (this.queue.length > this.maxQueueSize) {
      const oldest = this.queue.shift();
      this.queue[0] = this._mergeEvents(oldest, this.queue[0]);
    }

    if (!this.activePromise) {
      this.activePromise = this._drain().finally(() => {
        this.activePromise = null;
      });
    }
    return this.activePromise;
  }

  async _drain() {
    while (this.queue.length > 0) {
      const nextEvent = this.queue.shift();
      try {
        if (typeof nextEvent.seq === "number") {
          if (nextEvent.seq <= this.lastProcessedSeq) continue;
          this.lastProcessedSeq = nextEvent.seq;
        }
        const executed = await this.matchFn(nextEvent.updates, {
          seq: nextEvent.seq,
          timestamp: nextEvent.timestamp,
        });
        if (Array.isArray(executed) && typeof this.onExecuted === "function") {
          for (const order of executed) {
            this.onExecuted(order);
          }
        }
      } catch (err) {
        if (process.env.NODE_ENV !== "test") {
          console.error("Serialized order matcher error (will recover on next tick):", err.message);
        }
      }
    }
  }

  async flush() {
    if (this.activePromise) {
      await this.activePromise;
    }
  }

  getQueueLength() {
    return this.queue.length;
  }
}

module.exports = { SerializedOrderMatcher };
