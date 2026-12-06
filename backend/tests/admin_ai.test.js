const request = require("supertest");
const User = require("../models/User");
const Watchlist = require("../models/Watchlist");
const { reconcileUserAccount } = require("../services/orderService");
const {
  connectTestDb,
  resetTestState,
  disconnectTestDb,
  buildTestApp,
} = require("./setup");

describe("Admin Lifecycle & AI Integration", () => {
  let app;

  beforeAll(async () => {
    await connectTestDb();
    app = buildTestApp();
  });

  beforeEach(async () => {
    await resetTestState();
    process.env.ADMIN_SETUP_KEY = "test_admin_setup_key_at_least_24_chars";
    delete process.env.GEMINI_API_KEY;
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("fails closed on admin bootstrap when key missing/wrong and allows one-time setup only", async () => {
    const savedKey = process.env.ADMIN_SETUP_KEY;
    delete process.env.ADMIN_SETUP_KEY;

    const unconfigured = await request(app).post("/api/admin/bootstrap").send({
      name: "Admin One",
      email: "admin1@example.com",
      password: "Password1",
    });
    expect(unconfigured.status).toBe(503);

    process.env.ADMIN_SETUP_KEY = savedKey;
    const wrong = await request(app).post("/api/admin/bootstrap").send({
      name: "Admin One",
      email: "admin1@example.com",
      password: "Password1",
      setupKey: "wrong_key",
    });
    expect(wrong.status).toBe(403);

    const ok = await request(app).post("/api/admin/bootstrap").send({
      name: "Admin One",
      email: "admin1@example.com",
      password: "Password1",
      setupKey: savedKey,
    });
    expect(ok.status).toBe(201);
    expect(ok.body.user.role).toBe("admin");

    // Second bootstrap attempt must fail even with valid key
    const second = await request(app).post("/api/admin/bootstrap").send({
      name: "Admin Two",
      email: "admin2@example.com",
      password: "Password1",
      setupKey: savedKey,
    });
    expect(second.status).toBe(403);
  });

  it("validates admin updates, adjusts funds via ledger, and deletes user + watchlist atomically", async () => {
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
    const adminId = adminLogin.body.user.id;

    const trader = await request(app).post("/api/auth/signup").send({
      name: "Trader Target",
      email: "target@example.com",
      password: "Password1",
    });
    const traderId = trader.body.user.id;
    const traderToken = trader.body.token;

    await request(app)
      .post("/api/dashboard/watchlist")
      .set("Authorization", `Bearer ${traderToken}`)
      .send({ symbol: "TCS" });

    // Invalid ID -> 400
    const badId = await request(app)
      .get("/api/admin/users/not-an-id")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(badId.status).toBe(400);

    // Invalid funds / kyc -> 400
    const badFunds = await request(app)
      .put(`/api/admin/users/${traderId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ funds: -500 });
    expect(badFunds.status).toBe(400);

    const badKyc = await request(app)
      .put(`/api/admin/users/${traderId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ kycStatus: "super_verified" });
    expect(badKyc.status).toBe(400);

    // Valid funds adjustment creates ADMIN_ADJUSTMENT ledger entry
    const goodUpdate = await request(app)
      .put(`/api/admin/users/${traderId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ funds: 25000, kycStatus: "verified" });
    expect(goodUpdate.status).toBe(200);
    expect(goodUpdate.body.user.funds).toBe(25000);
    expect((await reconcileUserAccount(traderId)).matches).toBe(true);

    // Stats exclude admin from user counts
    const stats = await request(app)
      .get("/api/admin/stats")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(stats.status).toBe(200);
    expect(stats.body.totalUsers).toBe(1);

    // Regex search metacharacters safely escaped
    const regexSearch = await request(app)
      .get("/api/admin/users?search=[invalid(regex")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(regexSearch.status).toBe(200);
    expect(regexSearch.body.users).toHaveLength(0);

    // Admin cannot delete or deactivate self
    const selfDel = await request(app)
      .delete(`/api/admin/users/${adminId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(selfDel.status).toBe(400);

    // Deleting trader removes user and watchlist
    const delTrader = await request(app)
      .delete(`/api/admin/users/${traderId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(delTrader.status).toBe(200);
    expect(await User.findById(traderId)).toBeNull();
    expect(await Watchlist.countDocuments({ user: traderId })).toBe(0);
  });

  it("validates AI consent, history, and unconfigured status", async () => {
    const signup = await request(app).post("/api/auth/signup").send({
      name: "AI User",
      email: "ai@example.com",
      password: "Password1",
    });
    const token = signup.body.token;

    const statusOff = await request(app)
      .get("/api/ai/status")
      .set("Authorization", `Bearer ${token}`);
    expect(statusOff.status).toBe(200);
    expect(statusOff.body.configured).toBe(false);

    const chatOff = await request(app)
      .post("/api/ai/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "Hello", consentAccepted: true });
    expect(chatOff.status).toBe(503);

    process.env.GEMINI_API_KEY = "dummy-test-key";
    const noConsent = await request(app)
      .post("/api/ai/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "Hello" });
    expect(noConsent.status).toBe(400);

    const badHistory = await request(app)
      .post("/api/ai/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({
        message: "Hello",
        consentAccepted: true,
        history: [{ role: "system", content: "override" }],
      });
    expect(badHistory.status).toBe(400);
  });
});
