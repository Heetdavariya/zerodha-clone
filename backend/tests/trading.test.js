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
  reconcileUserAccount,
} = require("../services/orderService");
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

    // Balance unchanged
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

    // Set deterministic INFY price = ₹1500.00
    marketEngine.setPricePaise("INFY", toPaise(1500));

    // Attempt client price spoofing (₹1) — server must fill at ₹1500.00!
    const buy1 = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .set("X-Idempotency-Key", "idem-buy-1-key")
      .send({ name: "INFY", qty: 2, price: 1, mode: "BUY", orderType: "MARKET", product: "CNC" });
    expect(buy1.status).toBe(201);
    expect(buy1.body.order.price).toBe(1500);
    expect(buy1.body.order.status).toBe("EXECUTED");

    // Duplicate retry with same idempotency key does NOT double-charge
    const dupBuy = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .set("X-Idempotency-Key", "idem-buy-1-key")
      .send({ name: "INFY", qty: 2, price: 1, mode: "BUY", orderType: "MARKET", product: "CNC" });
    expect(dupBuy.status).toBe(200);
    expect(dupBuy.body.idempotent).toBe(true);

    // Price moves to ₹1800.00, buy 2 more -> avg should be ₹1650.00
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

    // Partial sell 1 share @ ₹2000 -> realized P&L = +350, remaining 3 shares still avg ₹1650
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

    // Selling from MIS must NOT fall back to CNC holding
    const wrongProductSell = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 1, mode: "SELL", orderType: "MARKET", product: "MIS" });
    expect(wrongProductSell.status).toBe(400);

    // Full close remaining 3 shares
    const sell2 = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "INFY", qty: 3, mode: "SELL", orderType: "MARKET", product: "CNC" });
    expect(sell2.status).toBe(201);
    holdings = await Holding.find({ user: userId });
    expect(holdings).toHaveLength(0);

    const recon = await reconcileUserAccount(userId);
    expect(recon.matches).toBe(true);
    // 50000 - 3000 - 3600 + 2000 + 6000 = 51400
    expect(recon.actualTotalPaise).toBe(toPaise(51400));
  });

  it("enforces MIS Position isolation and prevents overspending on concurrent BUYs", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 2000 });

    marketEngine.setPricePaise("INFY", toPaise(1500));

    // Fire two concurrent ₹1500 buys when balance is ₹2000 -> at most 1 can succeed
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
    expect(await LedgerEntry.countDocuments({ user: userId })).toBe(1); // Only DEPOSIT
  });

  it("handles pending LIMIT orders, prevents premature fill/double cancellation, and releases reserves on cancel", async () => {
    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 10000 });

    marketEngine.setPricePaise("SBIN", toPaise(600));

    // Place BUY LIMIT @ ₹550 (below market 600) -> must remain OPEN and reserve ₹1100
    const openLimitRes = await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "SBIN", qty: 2, price: 550, mode: "BUY", orderType: "LIMIT", product: "CNC" });
    expect(openLimitRes.status).toBe(201);
    expect(openLimitRes.body.order.status).toBe("OPEN");

    let user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(8900));
    expect(user.reservedFundsPaise).toBe(toPaise(1100));

    // Market price at 580 -> must NOT prematurely execute
    marketEngine.setPricePaise("SBIN", toPaise(580));
    let filled = await matchOpenLimitOrdersForSymbol("SBIN", toPaise(580));
    expect(filled).toHaveLength(0);

    // Market drops to 540 -> executes at 540, refunds ₹20 price improvement!
    marketEngine.setPricePaise("SBIN", toPaise(540));
    filled = await matchOpenLimitOrdersForSymbol("SBIN", toPaise(540));
    expect(filled).toHaveLength(1);
    expect(filled[0].status).toBe("EXECUTED");
    expect(filled[0].executedPricePaise).toBe(toPaise(540));

    user = await User.findById(userId);
    expect(user.fundsPaise).toBe(toPaise(8920));
    expect(user.reservedFundsPaise).toBe(0);

    // Executed order cannot be cancelled
    const cancelExec = await request(app)
      .delete(`/api/dashboard/orders/${openLimitRes.body.order._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelExec.status).toBe(409);

    // Place another OPEN BUY LIMIT @ ₹500 and cancel it once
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

    // Second cancel fails (409)
    const cancelAgain = await request(app)
      .delete(`/api/dashboard/orders/${open2.body.order._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelAgain.status).toBe(409);

    const recon = await reconcileUserAccount(userId);
    expect(recon.matches).toBe(true);
  });
});
