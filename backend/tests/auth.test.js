const request = require("supertest");
const http = require("http");
const { io: ioClient } = require("socket.io-client");
const { validateEnv } = require("../config/env");
const { setupSocket } = require("../socket");
const User = require("../models/User");
const {
  connectTestDb,
  resetTestState,
  disconnectTestDb,
  buildTestApp,
} = require("./setup");

describe("Environment, Auth & Authorization", () => {
  let app;

  beforeAll(async () => {
    await connectTestDb();
    app = buildTestApp();
  });

  beforeEach(async () => {
    await resetTestState();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("rejects missing or weak environment configuration", () => {
    expect(() => validateEnv({ NODE_ENV: "production" })).toThrow();
    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        MONGO_URI: "mongodb://localhost:27017/test",
        JWT_SECRET: "your_super_secret_jwt_key_change_this_in_production",
        FRONTEND_URL: "https://example.com",
      })
    ).toThrow();
    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        MONGO_URI: "mongodb://localhost:27017/test",
        JWT_SECRET: "a_very_strong_secret_key_with_more_than_32_chars",
      })
    ).toThrow();
  });

  it("handles signup validation, duplicate email, and returns full safe user profile", async () => {
    const badRes = await request(app).post("/api/auth/signup").send({
      name: "A",
      email: "not-an-email",
      password: "weak",
    });
    expect(badRes.status).toBe(400);
    expect(badRes.body.errors.name).toBeTruthy();
    expect(badRes.body.errors.email).toBeTruthy();
    expect(badRes.body.errors.password).toBeTruthy();

    const okRes = await request(app).post("/api/auth/signup").send({
      name: "Trader One",
      email: "trader1@example.com",
      phone: "+91 9876543210",
      password: "Password1",
    });
    expect(okRes.status).toBe(201);
    expect(okRes.body.token).toBeTruthy();
    expect(okRes.body.user.phone).toBe("+91 9876543210");
    expect(okRes.body.user.kycStatus).toBe("pending");
    expect(okRes.body.user.isActive).toBe(true);
    expect(okRes.body.user.password).toBeUndefined();

    const dupRes = await request(app).post("/api/auth/signup").send({
      name: "Trader One Again",
      email: "TRADER1@example.com",
      password: "Password1",
    });
    expect(dupRes.status).toBe(409);
  });

  it("handles login errors, password change token invalidation, logout revocation, and deactivated users", async () => {
    const signup = await request(app).post("/api/auth/signup").send({
      name: "Trader Two",
      email: "trader2@example.com",
      password: "Password1",
    });
    const initialToken = signup.body.token;
    const userId = signup.body.user.id;

    const wrongPw = await request(app).post("/api/auth/login").send({
      email: "trader2@example.com",
      password: "WrongPassword1",
    });
    expect(wrongPw.status).toBe(401);

    // Incorrect current password on change-password returns 400 (does not mimic 401 expired session)
    const badCurrPw = await request(app)
      .put("/api/auth/change-password")
      .set("Authorization", `Bearer ${initialToken}`)
      .send({ currentPassword: "WrongPassword1", newPassword: "Password2" });
    expect(badCurrPw.status).toBe(400);

    // Change password invalidates old token
    const pwRes = await request(app)
      .put("/api/auth/change-password")
      .set("Authorization", `Bearer ${initialToken}`)
      .send({ currentPassword: "Password1", newPassword: "Password2" });
    expect(pwRes.status).toBe(200);
    const rotatedToken = pwRes.body.token;
    expect(rotatedToken).toBeTruthy();

    const staleMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${initialToken}`);
    expect(staleMe.status).toBe(401);

    const freshMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${rotatedToken}`);
    expect(freshMe.status).toBe(200);

    // Deactivate user -> existing token rejected
    await User.findByIdAndUpdate(userId, { isActive: false });
    const deactMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${rotatedToken}`);
    expect(deactMe.status).toBe(403);

    const deactLogin = await request(app).post("/api/auth/login").send({
      email: "trader2@example.com",
      password: "Password2",
    });
    expect(deactLogin.status).toBe(403);
  });

  it("enforces cross-user isolation and admin route authorization", async () => {
    const u1 = await request(app).post("/api/auth/signup").send({
      name: "User A",
      email: "usera@example.com",
      password: "Password1",
    });
    const u2 = await request(app).post("/api/auth/signup").send({
      name: "User B",
      email: "userb@example.com",
      password: "Password1",
    });

    const addWl = await request(app)
      .post("/api/dashboard/watchlist")
      .set("Authorization", `Bearer ${u1.body.token}`)
      .send({ symbol: "INFY" });
    expect(addWl.status).toBe(201);

    // User B cannot delete User A's watchlist item
    const delOther = await request(app)
      .delete(`/api/dashboard/watchlist/${addWl.body._id}`)
      .set("Authorization", `Bearer ${u2.body.token}`);
    expect(delOther.status).toBe(404);

    // Normal user blocked from all admin endpoints
    for (const path of ["/api/admin/stats", "/api/admin/users", "/api/admin/orders"]) {
      const res = await request(app)
        .get(path)
        .set("Authorization", `Bearer ${u1.body.token}`);
      expect(res.status).toBe(403);
    }
  });

  it("rejects unauthenticated and deactivated socket connections", async () => {
    const signup = await request(app).post("/api/auth/signup").send({
      name: "Socket User",
      email: "sock@example.com",
      password: "Password1",
    });
    const token = signup.body.token;
    const server = http.createServer(app);
    const { closeSocket } = setupSocket(server, { allowedOrigins: ["http://localhost:5173"] });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}`;

    try {
      // No token -> rejected
      await expect(
        new Promise((resolve, reject) => {
          const c = ioClient(url, { transports: ["websocket"], reconnection: false });
          c.on("connect", () => {
            c.close();
            resolve("connected");
          });
          c.on("connect_error", (err) => {
            c.close();
            reject(err);
          });
        })
      ).rejects.toThrow();

      // Valid token -> receives price_snapshot
      const snapshot = await new Promise((resolve, reject) => {
        const c = ioClient(url, {
          transports: ["websocket"],
          auth: { token },
          reconnection: false,
        });
        c.on("price_snapshot", (data) => {
          c.close();
          resolve(data);
        });
        c.on("connect_error", (err) => {
          c.close();
          reject(err);
        });
      });
      expect(snapshot.isSimulated).toBe(true);
      expect(snapshot.prices.RELIANCE.price).toBeGreaterThan(0);

      // Deactivated user -> rejected
      await User.findByIdAndUpdate(signup.body.user.id, { isActive: false });
      await expect(
        new Promise((resolve, reject) => {
          const c = ioClient(url, {
            transports: ["websocket"],
            auth: { token },
            reconnection: false,
          });
          c.on("connect", () => {
            c.close();
            resolve("connected");
          });
          c.on("connect_error", (err) => {
            c.close();
            reject(err);
          });
        })
      ).rejects.toThrow();
    } finally {
      closeSocket();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
