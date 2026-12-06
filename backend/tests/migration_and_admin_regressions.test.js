const request = require("supertest");
const mongoose = require("mongoose");
const User = require("../models/User");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Order = require("../models/Order");
const Watchlist = require("../models/Watchlist");
const LedgerEntry = require("../models/LedgerEntry");
const { marketEngine } = require("../services/marketEngine");
const { reconcileUserAccount } = require("../services/orderService");
const { runMigration } = require("../scripts/migrate");
const { toPaise } = require("../utils/money");
const {
  connectTestDb,
  resetTestState,
  disconnectTestDb,
  buildTestApp,
} = require("./setup");

describe("Admin Concurrency, Normalized IDs, Deactivation Release & Legacy Migration", () => {
  let app;

  beforeAll(async () => {
    await connectTestDb();
    app = buildTestApp();
  });

  beforeEach(async () => {
    await resetTestState();
    process.env.ADMIN_SETUP_KEY = "test_admin_setup_key_at_least_24_chars";
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("allows only one initial admin under concurrent /api/admin/bootstrap requests", async () => {
    const requests = Array.from({ length: 5 }, (_, i) =>
      request(app).post("/api/admin/bootstrap").send({
        name: `Admin ${i}`,
        email: `admin${i}@example.com`,
        password: "Password1",
        setupKey: process.env.ADMIN_SETUP_KEY,
      })
    );

    const results = await Promise.all(requests);
    const created = results.filter((r) => r.status === 201);
    const rejected = results.filter((r) => r.status === 403);

    expect(created).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    expect(await User.countDocuments({ role: "admin" })).toBe(1);
  });

  it("prevents last-admin deactivation/deletion under concurrent requests and enforces case-insensitive self-protection", async () => {
    // Bootstrap Admin 1
    await request(app).post("/api/admin/bootstrap").send({
      name: "Admin One",
      email: "a1@example.com",
      password: "Password1",
      setupKey: process.env.ADMIN_SETUP_KEY,
    });
    const login1 = await request(app).post("/api/auth/login").send({
      email: "a1@example.com",
      password: "Password1",
    });
    const token1 = login1.body.token;
    const id1 = login1.body.user.id;

    // Create Admin 2 directly in DB
    const bcrypt = require("bcryptjs");
    const admin2 = await User.create({
      name: "Admin Two",
      email: "a2@example.com",
      password: await bcrypt.hash("Password1", 10),
      role: "admin",
      isActive: true,
      kycStatus: "verified",
      fundsPaise: 0,
      reservedFundsPaise: 0,
    });
    const login2 = await request(app).post("/api/auth/login").send({
      email: "a2@example.com",
      password: "Password1",
    });
    const token2 = login2.body.token;
    const id2 = String(admin2._id);

    // Self-protection with lowercase, UPPERCASE, and MiXeD-CaSe ObjectId
    const mixedId1 = id1
      .split("")
      .map((c, idx) => (idx % 2 === 0 ? c.toUpperCase() : c.toLowerCase()))
      .join("");

    for (const variant of [id1.toLowerCase(), id1.toUpperCase(), mixedId1]) {
      const selfDeact = await request(app)
        .put(`/api/admin/users/${variant}`)
        .set("Authorization", `Bearer ${token1}`)
        .send({ isActive: false });
      expect(selfDeact.status).toBe(400);

      const selfDel = await request(app)
        .delete(`/api/admin/users/${variant}`)
        .set("Authorization", `Bearer ${token1}`);
      expect(selfDel.status).toBe(400);
    }

    // Concurrent deactivation of Admin 2 (by Admin 1) and Admin 1 (by Admin 2): at most 1 may succeed!
    const [r1, r2] = await Promise.all([
      request(app)
        .put(`/api/admin/users/${id2.toUpperCase()}`)
        .set("Authorization", `Bearer ${token1}`)
        .send({ isActive: false }),
      request(app)
        .put(`/api/admin/users/${id1.toUpperCase()}`)
        .set("Authorization", `Bearer ${token2}`)
        .send({ isActive: false }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 400]);
    expect(await User.countDocuments({ role: "admin", isActive: true })).toBe(1);
  });

  it("cancels OPEN pending orders and releases reserved funds/shares atomically when admin deactivates a trader", async () => {
    await request(app).post("/api/admin/bootstrap").send({
      name: "Admin Main",
      email: "admin@example.com",
      password: "Password1",
      setupKey: process.env.ADMIN_SETUP_KEY,
    });
    const adminLogin = await request(app).post("/api/auth/login").send({
      email: "admin@example.com",
      password: "Password1",
    });
    const adminToken = adminLogin.body.token;

    const trader = await request(app).post("/api/auth/signup").send({
      name: "Trader Pending",
      email: "pending@example.com",
      password: "Password1",
    });
    const traderId = trader.body.user.id;
    const traderToken = trader.body.token;

    await request(app)
      .post("/api/dashboard/funds/add")
      .set("Authorization", `Bearer ${traderToken}`)
      .send({ amount: 10000 });

    marketEngine.setPricePaise("INFY", toPaise(1500));
    await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${traderToken}`)
      .send({ name: "INFY", qty: 2, mode: "BUY", orderType: "MARKET", product: "CNC" });

    // Place pending BUY LIMIT & pending SELL LIMIT
    await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${traderToken}`)
      .send({ name: "INFY", qty: 1, price: 1200, mode: "BUY", orderType: "LIMIT", product: "CNC" });
    await request(app)
      .post("/api/dashboard/orders")
      .set("Authorization", `Bearer ${traderToken}`)
      .send({ name: "INFY", qty: 1, price: 1800, mode: "SELL", orderType: "LIMIT", product: "CNC" });

    // Admin deactivates trader (using uppercase ObjectId)
    const deact = await request(app)
      .put(`/api/admin/users/${traderId.toUpperCase()}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(deact.status).toBe(200);
    expect(deact.body.user.reservedFunds).toBe(0);
    expect(deact.body.user.funds).toBe(7000);

    const openCount = await Order.countDocuments({ user: traderId, status: "OPEN" });
    expect(openCount).toBe(0);
    const holding = await Holding.findOne({ user: traderId, name: "INFY" });
    expect(holding.reservedQty).toBe(0);
    expect((await reconcileUserAccount(traderId)).matches).toBe(true);
  });

  it("migrates genuinely legacy raw BSON documents safely (dry-run, balances, aliases, orders, reconciliation)", async () => {
    const userObjId = new mongoose.Types.ObjectId();

    // Insert raw legacy User WITHOUT fundsPaise, reservedFundsPaise, or tokenVersion
    await User.collection.insertOne({
      _id: userObjId,
      name: "Legacy User",
      email: "legacy@example.com",
      password: "hashed_pw_placeholder",
      role: "user",
      isActive: true,
      kycStatus: "verified",
      funds: 12345.67,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Insert BOTH legacy alias M_M and canonical M&M holdings without costBasisPaise/avgPaise/pricePaise/reservedQty
    await Holding.collection.insertMany([
      {
        user: userObjId,
        name: "M_M",
        qty: 2,
        avg: 1500,
        price: 1650,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        user: userObjId,
        name: "M&M",
        qty: 3,
        avg: 1600,
        price: 1650,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    await Position.collection.insertOne({
      user: userObjId,
      product: "MIS",
      name: "BAJAJ_AUTO",
      qty: 1,
      avg: 7500,
      price: 7650,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await Watchlist.collection.insertMany([
      { user: userObjId, name: "M_M", exchange: "NSE", createdAt: new Date(), updatedAt: new Date() },
      { user: userObjId, name: "M&M", exchange: "NSE", createdAt: new Date(), updatedAt: new Date() },
    ]);

    // Legacy orders: executed NRML/SL, and an unsupported OPEN SL-M order
    await Order.collection.insertMany([
      {
        user: userObjId,
        name: "M_M",
        qty: 2,
        price: 1500,
        mode: "BUY",
        status: "EXECUTED",
        orderType: "SL",
        product: "NRML",
        exchange: "NSE",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        user: userObjId,
        name: "INFY",
        qty: 1,
        price: 1400,
        mode: "BUY",
        status: "OPEN",
        orderType: "SL-M",
        product: "CNC",
        exchange: "NSE",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    // Dry run makes zero writes
    const drySummary = await runMigration({ dryRun: true });
    expect(drySummary.usersUpdated).toBe(1);
    expect(drySummary.mergedSymbols).toBe(1);
    expect(drySummary.cancelledUnsupportedOrders).toBe(1);
    const rawUserBefore = await User.collection.findOne({ _id: userObjId });
    expect(rawUserBefore.fundsPaise).toBeUndefined();

    // Real migration
    const summary = await runMigration({ dryRun: false });
    expect(summary.usersUpdated).toBe(1);
    expect(summary.openingLedgerEntriesCreated).toBe(1);
    expect(summary.mergedSymbols).toBe(1);
    expect(summary.cancelledUnsupportedOrders).toBe(1);

    const migratedUser = await User.findById(userObjId);
    expect(migratedUser.fundsPaise).toBe(1234567);
    expect(migratedUser.funds).toBe(12345.67);
    expect((await reconcileUserAccount(userObjId)).matches).toBe(true);

    // Merged M&M holding: qty 2 + 3 = 5, costBasis = 3000 + 4800 = 7800 -> avg = 1560
    const mergedHoldings = await Holding.find({ user: userObjId });
    expect(mergedHoldings).toHaveLength(1);
    expect(mergedHoldings[0].name).toBe("M&M");
    expect(mergedHoldings[0].qty).toBe(5);
    expect(mergedHoldings[0].costBasisPaise).toBe(toPaise(7800));
    expect(mergedHoldings[0].avg).toBe(1560);

    const pos = await Position.findOne({ user: userObjId });
    expect(pos.name).toBe("BAJAJ-AUTO");
    expect(pos.costBasisPaise).toBe(toPaise(7500));

    expect(await Watchlist.countDocuments({ user: userObjId })).toBe(1);

    const orders = await Order.find({ user: userObjId }).sort({ qty: -1 });
    const execOrder = orders.find((o) => o.qty === 2);
    const openSlmOrder = orders.find((o) => o.qty === 1);
    expect(execOrder.name).toBe("M&M");
    expect(execOrder.product).toBe("CNC");
    expect(execOrder.orderType).toBe("LIMIT");
    expect(execOrder.limitPricePaise).toBe(toPaise(1500));
    expect(openSlmOrder.status).toBe("CANCELLED");

    // Re-running migration is idempotent (0 further changes)
    const secondRun = await runMigration({ dryRun: false });
    expect(secondRun.usersUpdated).toBe(0);
    expect(secondRun.openingLedgerEntriesCreated).toBe(0);
    expect(secondRun.mergedSymbols).toBe(0);
    expect(secondRun.cancelledUnsupportedOrders).toBe(0);
  });
});
