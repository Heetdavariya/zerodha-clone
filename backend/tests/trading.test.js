const request = require("supertest");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Order = require("../models/Order");
const LedgerEntry = require("../models/LedgerEntry");
const User = require("../models/User");
const { marketEngine } = require("../services/marketEngine");
const {
  placeOrder,
  matchOpenLimitOrdersForSymbol,
  matchAllOpenLimitOrders,
  reconcileUserAccount,
} = require("../services/orderService");
const { SerializedOrderMatcher } = require("../services/orderMatcher");
const { toPaise } = require("../utils/money");
const {
  connectTestDb,
  resetTestState,
  disconnectTestDb,
  buildTestApp,
} = require("./setup");

describe("Trading, Order Execution & Accounting Integrity", () => {
  let app;
  let token;
  let userId;

  beforeAll(async () => {
    await connectTestDb();
    app = buildTestApp();
  });

  beforeEach(async () => {
    await resetTestState();
    const res = await request(app).post("/api/auth/signup").send({
      name: "Trader Order",
      email: "orders@example.com",
      password: "Password1",
    });
    token = res.body.token;
    userId = res.body.user.id;
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("rejects invalid order inputs, unsupported products/types, and malformed bodies", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 50000 });

    const invalidCases = [
      { name: "UNKNOWN_STOCK", qty: 1, mode: "BUY", orderType: "MARKET", product: "CNC" },
      { name: "INFY", qty: 0, mode: "BUY", orderType: "MARKET", product: "CNC" },
      { name: "INFY", qty: -5, mode: "BUY", orderType: "MARKET", product: "CNC" },
      { name: "INFY", qty: 1.5, mode: "BUY", orderType: "MARKET", product: "CNC" },
      { name: "INFY", qty: "1.5", mode: "BUY", orderType: "MARKET", product: "CNC" },
      { name: "INFY", qty: 10000000, mode: "BUY", orderType: "MARKET", product: "CNC" },
      { name: "INFY", qty: 1, mode: "HOLD", orderType: "MARKET", product: "CNC" },
      { name: "INFY", qty: 1, mode: "BUY", orderType: "MARKET", product: "NRML" },
      { name: "INFY", qty: 1, mode: "BUY", orderType: "SL", product: "CNC", price: 1500 },
      { name: "INFY", qty: 1, mode: "BUY", orderType: "SL-M", product: "CNC" },
      { name: "INFY", qty: 1, mode: "BUY", orderType: "MARKET", product: "CNC", exchange: "NYSE" },
      { name: "INFY", qty: 1, mode: "BUY", orderType: "LIMIT", product: "CNC", price: -100 },
      { name: "INFY", qty: 1, mode: "BUY", orderType: "LIMIT", product: "CNC", price: 0 },
      { name: "INFY", qty: 1, mode: "BUY", orderType: "LIMIT", product: "CNC", price: "NaN" },
    ];

    for (const payload of invalidCases) {
      const res = await request(app)
        .post("/api/dashboard/orders")
        .set("Authorization", `Bearer ${token}`)
        .send(payload);
      expect(res.status).toBe(400);
    }

    const funds = await request(app)
      .get("/api/dashboard/funds")
      .set("Authorization", `Bearer ${token}`);
    expect(funds.body.funds).toBe(50000);
  });

  it("ignores client price on MARKET orders, tracks weighted average cost, partial/full sells, and reconciles ledger", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 50000 });

    marketEngine.setPricePaise("INFY", toPaise(1500));

    const buy1 = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .set("X-Idempotency-Key", "idem-buy-1-key")
      .send({ name: "INFY", qty: 2, price: 1, mode: "BUY", orderType: "MARKET", product: "CNC" });
    expect(buy1.status).toBe(201);
    expect(buy1.body.order.price).toBe(1500);
    expect(buy1.body.order.status).toBe("EXECUTED");

    // Duplicate retry with same key + same payload returns idempotent 200
    const dupBuy = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .set("X-Idempotency-Key", "idem-buy-1-key")
      .send({ name: "INFY", qty: 2, price: 1, mode: "BUY", orderType: "MARKET", product: "CNC" });
    expect(dupBuy.status).toBe(200);
    expect(dupBuy.body.idempotent).toBe(true);

    // Reusing same key with DIFFERENT payload returns 409 Conflict
    const conflictBuy = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .set("X-Idempotency-Key", "idem-buy-1-key")
      .send({ name: "INFY", qty: 5, mode: "BUY", orderType: "MARKET", product: "CNC" });
    expect(conflictBuy.status).toBe(409);

    marketEngine.setPricePaise("INFY", toPaise(1800));
    const buy2 = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 2, mode: "BUY", orderType: "MARKET", product: "CNC" });
    expect(buy2.status).toBe(201);

    let holdings = await Holding.find({ user: userId });
    expect(holdings).toHaveLength(1);
    expect(holdings[0].qty).toBe(4);
    expect(holdings[0].avg).toBe(1650);

    marketEngine.setPricePaise("INFY", toPaise(2000));
    const sell1 = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 1, mode: "SELL", orderType: "MARKET", product: "CNC" });
    expect(sell1.status).toBe(201);
    expect(sell1.body.order.realizedPnlPaise).toBe(toPaise(350));

    holdings = await Holding.find({ user: userId });
    expect(holdings[0].qty).toBe(3);
    expect(holdings[0].avg).toBe(1650);

    const wrongProductSell = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 1, mode: "SELL", orderType: "MARKET", product: "MIS" });
    expect(wrongProductSell.status).toBe(400);

    const sell2 = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 3, mode: "SELL", orderType: "MARKET", product: "CNC" });
    expect(sell2.status).toBe(201);
    holdings = await Holding.find({ user: userId });
    expect(holdings).toHaveLength(0);

    const recon = await reconcileUserAccount(userId);
    expect(recon.matches).toBe(true);
    expect(recon.actualTotalPaise).toBe(toPaise(51400));
  });

  it("enforces deposit idempotency fingerprints and prevents duplicate execution under concurrent identical keys", async () => {
    const depKey = "deposit-idem-key-1234";
    const [d1, d2] = await Promise.all([
      request(app)
        .post("/api/dashboard/funds/add")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Idempotency-Key", depKey)
        .send({ amount: 5000 }),
      request(app)
        .post("/api/dashboard/funds/add")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Idempotency-Key", depKey)
        .send({ amount: 5000 }),
    ]);
    expect([d1.status, d2.status].sort()).toEqual([200, 201]);

    const conflictDep = await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .set("X-Idempotency-Key", depKey)
      .send({ amount: 9000 });
    expect(conflictDep.status).toBe(409);

    const funds = await request(app)
      .get("/api/dashboard/funds")
      .set("Authorization", `Bearer ${token}`);
    expect(funds.body.funds).toBe(5000);
    expect((await reconcileUserAccount(userId)).matches).toBe(true);
  });

  it("enforces MIS Position isolation and prevents overspending on concurrent BUYs", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 2000 });

    marketEngine.setPricePaise("INFY", toPaise(1500));

    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/dashboard/orders")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "INFY", qty: 1, mode: "BUY", orderType: "MARKET", product: "MIS" }),
      request(app)
        .post("/api/dashboard/orders")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "INFY", qty: 1, mode: "BUY", orderType: "MARKET", product: "MIS" }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 400]);

    const user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(500));
    const positions = await Position.find({ user: userId });
    expect(positions).toHaveLength(1);
    expect(positions[0].qty).toBe(1);
    expect(await Holding.countDocuments({ user: userId })).toBe(0);

    const recon = await reconcileUserAccount(userId);
    expect(recon.matches).toBe(true);
  });

  it("rolls back all writes completely when a mid-transaction DB failure occurs", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 10000 });

    marketEngine.setPricePaise("TCS", toPaise(3000));

    await expect(
      placeOrder(
        userId,
        { name: "TCS", qty: 2, mode: "BUY", orderType: "MARKET", product: "CNC" },
        {
          _beforeCommitHook: async () => {
            throw new Error("Simulated mid-transaction database crash");
          },
        }
      )
    ).rejects.toThrow("Simulated mid-transaction database crash");

    const user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(10000));
    expect(await Holding.countDocuments({ user: userId })).toBe(0);
    expect(await Order.countDocuments({ user: userId })).toBe(0);
    expect(await LedgerEntry.countDocuments({ user: userId })).toBe(1);
  });

  it("handles pending LIMIT orders, prevents premature fill/double cancellation, and releases reserves on cancel", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 10000 });

    marketEngine.setPricePaise("SBIN", toPaise(600));

    const openLimitRes = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "SBIN", qty: 2, price: 550, mode: "BUY", orderType: "LIMIT", product: "CNC" });
    expect(openLimitRes.status).toBe(201);
    expect(openLimitRes.body.order.status).toBe("OPEN");

    let user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(8900));
    expect(user.reservedFundsPaise).toBe(toPaise(1100));

    marketEngine.setPricePaise("SBIN", toPaise(580));
    let filled = await matchOpenLimitOrdersForSymbol("SBIN", toPaise(580));
    expect(filled).toHaveLength(0);

    marketEngine.setPricePaise("SBIN", toPaise(540));
    filled = await matchOpenLimitOrdersForSymbol("SBIN", toPaise(540));
    expect(filled).toHaveLength(1);
    expect(filled[0].status).toBe("EXECUTED");
    expect(filled[0].executedPricePaise).toBe(toPaise(540));

    user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(8920));
    expect(user.reservedFundsPaise).toBe(0);

    const cancelExec = await request(app)
      .delete(`/api/dashboard/orders/${openLimitRes.body.order._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelExec.status).toBe(409);

    const open2 = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "SBIN", qty: 1, price: 500, mode: "BUY", orderType: "LIMIT", product: "CNC" });
    expect(open2.status).toBe(201);

    const cancelOk = await request(app)
      .delete(`/api/dashboard/orders/${open2.body.order._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelOk.status).toBe(200);
    expect(cancelOk.body.order.status).toBe("CANCELLED");

    const cancelAgain = await request(app)
      .delete(`/api/dashboard/orders/${open2.body.order._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelAgain.status).toBe(409);

    const recon = await reconcileUserAccount(userId);
    expect(recon.matches).toBe(true);
  });

  it("prevents SELL LIMIT execution and rolls back portfolio if account is deactivated before or during matching", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 20000 });

    marketEngine.setPricePaise("INFY", toPaise(1500));
    await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 3, mode: "BUY", orderType: "MARKET", product: "CNC" });

    // Place OPEN SELL LIMIT @ ₹1700 for 2 shares
    const sellLimit = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 2, price: 1700, mode: "SELL", orderType: "LIMIT", product: "CNC" });
    expect(sellLimit.status).toBe(201);
    expect(sellLimit.body.order.status).toBe("OPEN");

    // Case 1: Account deactivated BEFORE SELL LIMIT matching
    await User.findByIdAndUpdate(userId, { isActive: false });
    const execWhenInactive = await matchOpenLimitOrdersForSymbol("INFY", toPaise(1750));
    expect(execWhenInactive).toHaveLength(0);

    let holding = await Holding.findOne({ user: userId, name: "INFY" });
    expect(holding.qty).toBe(3);
    expect(holding.reservedQty).toBe(2);
    let user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(15500));

    // Reactivate user and simulate concurrent deactivation DURING SELL LIMIT matching (right after applySellPortfolio)
    await User.findByIdAndUpdate(userId, { isActive: true });
    const execDuringDeact = await matchOpenLimitOrdersForSymbol("INFY", toPaise(1750), {
      _beforeUserCreditHook: async () => {
        // External concurrent deactivation outside the matching transaction
        await User.updateOne({ _id: userId }, { $set: { isActive: false } });
      },
    });
    expect(execDuringDeact).toHaveLength(0);

    // Must have rolled back applySellPortfolio completely — 3 shares still held, 2 reserved, no funds credited!
    holding = await Holding.findOne({ user: userId, name: "INFY" });
    expect(holding.qty).toBe(3);
    expect(holding.reservedQty).toBe(2);
    user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(15500));
    const orderDoc = await Order.findById(sellLimit.body.order._id);
    expect(orderDoc.status).toBe("OPEN");
    expect((await reconcileUserAccount(userId)).matches).toBe(true);
  });

  it("serialized order matcher never drops a crossing tick during a delayed match and respects order creation seq", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 10000 });

    marketEngine.reset(20260412); // seq = 1
    marketEngine.setPricePaise("SBIN", toPaise(600)); // seq = 2

    const openBuy = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "SBIN", qty: 2, price: 550, mode: "BUY", orderType: "LIMIT", product: "CNC" });
    expect(openBuy.body.order.createdAtSeq).toBe(2);

    // Pre-order / same-seq tick (seq = 2) must NOT execute the order
    const preSeqRes = await matchOpenLimitOrdersForSymbol("SBIN", toPaise(540), { seq: 2 });
    expect(preSeqRes).toHaveLength(0);

    // Simulate a slow in-flight matching call while a tick crosses 550 -> 540 (seq=3) and bounces back to 590 (seq=4)
    let releaseFirst;
    const firstGate = new Promise((r) => { releaseFirst = r; });
    let callCount = 0;

    const matcher = new SerializedOrderMatcher({
      matchFn: async (updates, meta) => {
        callCount += 1;
        if (callCount === 1) {
          await firstGate;
          throw new Error("Simulated transient DB failure on tick 1");
        }
        return matchAllOpenLimitOrders(updates, meta);
      },
    });

    const p1 = matcher.enqueueTick({ TCS: { pricePaise: toPaise(3800) } }, { seq: 1 });
    // Enqueue crossing tick (seq = 3, price = 540) and rebound tick (seq = 4, price = 590) while call 1 is blocked
    matcher.enqueueTick({ SBIN: { pricePaise: toPaise(540) } }, { seq: 3, timestamp: new Date(Date.now() + 100) });
    matcher.enqueueTick({ SBIN: { pricePaise: toPaise(590) } }, { seq: 4, timestamp: new Date(Date.now() + 200) });

    releaseFirst();
    await p1;
    await matcher.flush();

    // Order MUST have executed on tick seq=3 even though seq=1 failed and seq=4 rebounded!
    const updatedOrder = await Order.findById(openBuy.body.order._id);
    expect(updatedOrder.status).toBe("EXECUTED");
    expect(updatedOrder.executedPricePaise).toBe(toPaise(540));
    expect((await reconcileUserAccount(userId)).matches).toBe(true);
  });
});
